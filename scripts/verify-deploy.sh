#!/bin/bash
# =============================================================================
# NeroFlash Post-Deploy Verification
#
# Proves elite performance after every deployment. Three layers:
#   Layer 1 — Pipeline Integrity  (all must pass; exit 1 on any failure)
#   Layer 2 — Performance Baseline (warn if below threshold)
#   Layer 3 — Safety Nets          (warn if missing)
#
# Run on the VPS at /home/ubuntu after: git pull + npm run build + pm2 restart
#
# Exit codes:
#   0 = all pipeline checks pass (warnings are advisory only)
#   1 = any Layer 1 failure (deploy is broken)
# =============================================================================

set -uo pipefail

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
DB="/home/ubuntu/data/neroflash.db"
LOG_BASE="/home/ubuntu/logs/base-scanner-out.log"
LOG_ARB="/home/ubuntu/logs/arb-scanner-out.log"
BACKUP_DIR="/home/ubuntu/backups"

# Active chains (zksync is disabled)
ACTIVE_CHAINS=("base" "arbitrum")

# Thresholds
HEALTH_MAX_AGE_S=120        # scanner_health JSON must be fresher than this
HEARTBEAT_MAX_AGE_S=90      # scanner_heartbeats row must be within this
OPS_HEARTBEAT_MAX_AGE_S=60  # ops_agent heartbeat in system_state
BACKUP_MAX_AGE_S=90000      # 25 hours
MEMORY_LIMIT_MB=400         # warn above this
ROUTE_EVAL_MIN=5            # route_scan_summary lines per 60s per chain

# ---------------------------------------------------------------------------
# State tracking
# ---------------------------------------------------------------------------
PIPELINE_PASS=0
PIPELINE_TOTAL=7
PERF_PASS=0
PERF_TOTAL=4
SAFETY_PASS=0
SAFETY_TOTAL=4

PIPELINE_FAILURES=()
WARNINGS=()

# Capture full output for DB persistence
FULL_OUTPUT=""

NOW=$(date +%s)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# Prefer jq; fall back to python3
_jq() {
  if command -v jq &>/dev/null; then
    echo "$1" | jq -r "$2" 2>/dev/null
  else
    echo "$1" | python3 -c "import json,sys; d=json.load(sys.stdin); print($3)" 2>/dev/null
  fi
}

# Extract a key from a JSON string via jq or python3
json_get() {
  local json="$1"
  local jq_expr="$2"
  local py_expr="$3"
  if command -v jq &>/dev/null; then
    echo "$json" | jq -r "$jq_expr" 2>/dev/null
  else
    echo "$json" | python3 -c "import json,sys; d=json.load(sys.stdin); print($py_expr)" 2>/dev/null
  fi
}

# Query SQLite, return single value
sql() {
  sqlite3 "$DB" "$1" 2>/dev/null
}

pipeline_pass() { (( PIPELINE_PASS++ )); }
pipeline_fail() { PIPELINE_FAILURES+=("$1"); }
perf_pass()     { (( PERF_PASS++ )); }
perf_warn()     { WARNINGS+=("$1"); }
safety_pass()   { (( SAFETY_PASS++ )); }
safety_warn()   { WARNINGS+=("$1"); }

# ---------------------------------------------------------------------------
# Render a filled/empty block bar
#   bar <pass> <total>
# ---------------------------------------------------------------------------
bar() {
  local pass=$1 total=$2
  local filled=$(( pass * 12 / total ))
  local empty=$(( 12 - filled ))
  local b=""
  for (( i=0; i<filled; i++ )); do b+="█"; done
  for (( i=0; i<empty; i++ )); do  b+="░"; done
  echo "$b"
}

# ---------------------------------------------------------------------------
# LAYER 1: Pipeline Integrity
# ---------------------------------------------------------------------------

# --- 1.1 PM2 processes online ---
check_pm2_processes() {
  local jlist
  jlist=$(pm2 jlist 2>/dev/null) || { pipeline_fail "pm2 jlist failed — PM2 not running?"; return; }

  local required_names=("base-scanner" "arbitrum-scanner" "ops-agent")
  local all_ok=1

  for name in "${required_names[@]}"; do
    local status uptime restarts
    if command -v jq &>/dev/null; then
      status=$(echo "$jlist"   | jq -r --arg n "$name" '.[] | select(.name==$n) | .pm2_env.status' 2>/dev/null)
      uptime=$(echo "$jlist"   | jq -r --arg n "$name" '.[] | select(.name==$n) | .pm2_env.pm_uptime' 2>/dev/null)
      restarts=$(echo "$jlist" | jq -r --arg n "$name" '.[] | select(.name==$n) | .pm2_env.restart_time' 2>/dev/null)
    else
      # python3 fallback
      status=$(echo "$jlist"   | python3 -c "import json,sys; ps=json.load(sys.stdin); p=next((x for x in ps if x['name']=='$name'),None); print(p['pm2_env']['status'] if p else 'missing')" 2>/dev/null)
      uptime=$(echo "$jlist"   | python3 -c "import json,sys; ps=json.load(sys.stdin); p=next((x for x in ps if x['name']=='$name'),None); print(p['pm2_env']['pm_uptime'] if p else 0)" 2>/dev/null)
      restarts=$(echo "$jlist" | python3 -c "import json,sys; ps=json.load(sys.stdin); p=next((x for x in ps if x['name']=='$name'),None); print(p['pm2_env']['restart_time'] if p else -1)" 2>/dev/null)
    fi

    if [[ "$status" != "online" ]]; then
      pipeline_fail "PM2 $name: status=$status (expected online)"
      all_ok=0
      continue
    fi

    # uptime is epoch-ms of when the process started; uptime_s = now_ms - pm_uptime (in ms)
    local uptime_s=$(( ( NOW * 1000 - ${uptime:-0} ) / 1000 ))
    if (( uptime_s < 10 )); then
      pipeline_fail "PM2 $name: uptime ${uptime_s}s < 10s — likely still starting up"
      all_ok=0
    fi
  done

  [[ $all_ok -eq 1 ]] && pipeline_pass
}

# --- 1.2 System not paused ---
check_system_not_paused() {
  local paused kill_sw
  paused=$(sql "SELECT value FROM system_state WHERE key='system_paused' LIMIT 1;")
  kill_sw=$(sql "SELECT value FROM system_state WHERE key='kill_switch' LIMIT 1;")

  if [[ "$paused" == "true" ]]; then
    pipeline_fail "system_paused=true — system is paused"
    return
  fi
  if [[ "$kill_sw" == "true" ]]; then
    pipeline_fail "kill_switch=true — kill switch engaged"
    return
  fi

  # Check per-chain pause keys (pause_base, pause_arbitrum, etc.)
  local chain_paused
  chain_paused=$(sql "SELECT key FROM system_state WHERE key LIKE 'pause_%' AND value='true' LIMIT 1;")
  if [[ -n "$chain_paused" ]]; then
    pipeline_fail "Per-chain pause active: $chain_paused=true"
    return
  fi

  pipeline_pass
}

# --- 1.3 Events flowing (lastPoolUpdateAt fresh) ---
check_events_flowing() {
  local all_ok=1

  for chain in "${ACTIVE_CHAINS[@]}"; do
    local health_json
    health_json=$(sql "SELECT value FROM system_state WHERE key='scanner_health_${chain}' LIMIT 1;")

    if [[ -z "$health_json" ]]; then
      pipeline_fail "Events[$chain]: no scanner_health_${chain} in system_state"
      all_ok=0
      continue
    fi

    # First sample
    local ts1
    ts1=$(json_get "$health_json" '.websocket.lastPoolUpdateAt' "d['websocket']['lastPoolUpdateAt']")
    if [[ -z "$ts1" || "$ts1" == "null" ]]; then
      pipeline_fail "Events[$chain]: lastPoolUpdateAt is null in health JSON"
      all_ok=0
      continue
    fi

    # lastPoolUpdateAt is epoch-ms from Date.now()
    local age_s=$(( NOW - ts1 / 1000 ))
    if (( age_s > HEALTH_MAX_AGE_S )); then
      pipeline_fail "Events[$chain]: lastPoolUpdateAt is ${age_s}s old (max ${HEALTH_MAX_AGE_S}s)"
      all_ok=0
      continue
    fi

    # Freshness check is sufficient — the health snapshot only writes to DB
    # every 60s, so a 10s advance check would always see the same cached value.
    # If lastPoolUpdateAt is fresh (<120s), events are flowing.
  done

  [[ $all_ok -eq 1 ]] && pipeline_pass
}

# --- 1.4 Price feeds healthy ---
check_price_feeds() {
  local all_ok=1

  for chain in "${ACTIVE_CHAINS[@]}"; do
    local health_json
    health_json=$(sql "SELECT value FROM system_state WHERE key='scanner_health_${chain}' LIMIT 1;")

    if [[ -z "$health_json" ]]; then
      pipeline_fail "PriceFeed[$chain]: no health JSON"
      all_ok=0
      continue
    fi

    local price_obj healthy_val
    # .price is the health object (not a number) — check it exists and is non-null
    price_obj=$(json_get "$health_json" '.price' "d['price']" 2>/dev/null)
    healthy_val=$(json_get "$health_json" '.price.healthy' "str(d['price']['healthy']).lower()" 2>/dev/null)

    if [[ -z "$price_obj" || "$price_obj" == "null" ]]; then
      pipeline_fail "PriceFeed[$chain]: price health object is null"
      all_ok=0
      continue
    fi
    if [[ "$healthy_val" != "true" ]]; then
      pipeline_fail "PriceFeed[$chain]: healthy=$healthy_val (expected true)"
      all_ok=0
    fi
  done

  [[ $all_ok -eq 1 ]] && pipeline_pass
}

# --- 1.5 Routes evaluating (route_scan_summary in logs last 60s) ---
check_routes_evaluating() {
  local all_ok=1
  local cutoff=$(( NOW - 60 ))

  # Log files keyed by chain
  declare -A log_files
  log_files["base"]="$LOG_BASE"
  log_files["arbitrum"]="$LOG_ARB"

  for chain in "${ACTIVE_CHAINS[@]}"; do
    local logfile="${log_files[$chain]}"
    if [[ ! -f "$logfile" ]]; then
      pipeline_fail "Routes[$chain]: log file not found: $logfile"
      all_ok=0
      continue
    fi

    # Grab last 200 lines — route_scan_summary fires every pool update cycle
    local count
    count=$(tail -n 200 "$logfile" 2>/dev/null | grep -c '"route_scan_summary"' || true)

    if (( count == 0 )); then
      pipeline_fail "Routes[$chain]: no route_scan_summary in last 200 log lines"
      all_ok=0
    fi
  done

  [[ $all_ok -eq 1 ]] && pipeline_pass
}

# --- 1.6 Pairs seeded ---
check_pairs_seeded() {
  local all_ok=1
  # chain name in DB matches ChainConfig.name
  declare -A db_chains
  db_chains["base"]="base"
  db_chains["arbitrum"]="arbitrum"

  for chain in "${ACTIVE_CHAINS[@]}"; do
    local db_chain="${db_chains[$chain]}"
    local count
    count=$(sql "SELECT COUNT(*) FROM pairs WHERE chain='${db_chain}' AND status IN ('paper','live','optimized');")
    if [[ -z "$count" || "$count" -eq 0 ]]; then
      pipeline_fail "Pairs[$chain]: 0 active pairs in DB (expected >0)"
      all_ok=0
    fi
  done

  [[ $all_ok -eq 1 ]] && pipeline_pass
}

# --- 1.7 Contract env vars for deployed chains ---
# Base is deployed; arbitrum is not yet. Check what is set.
check_contract_env() {
  # Read env from PM2's env block for base-scanner
  local jlist
  jlist=$(pm2 jlist 2>/dev/null)

  local contract_base
  if command -v jq &>/dev/null; then
    contract_base=$(echo "$jlist" | jq -r '.[] | select(.name=="base-scanner") | .pm2_env.CONTRACT_BASE // empty' 2>/dev/null)
  else
    contract_base=$(echo "$jlist" | python3 -c "
import json,sys
ps=json.load(sys.stdin)
p=next((x for x in ps if x['name']=='base-scanner'),None)
print(p['pm2_env'].get('CONTRACT_BASE','') if p else '')" 2>/dev/null)
  fi

  # Also check process environment directly (pm2 inherits from shell env at start time)
  if [[ -z "$contract_base" ]]; then
    contract_base=$(grep -r 'CONTRACT_BASE' /home/ubuntu/.env /home/ubuntu/infra/.env 2>/dev/null | grep -v '^#' | head -1 | cut -d= -f2 | tr -d ' "' || true)
  fi

  if [[ -z "$contract_base" ]]; then
    pipeline_fail "CONTRACT_BASE is not set — Base contract env var missing"
    return
  fi

  pipeline_pass
}

# ---------------------------------------------------------------------------
# LAYER 2: Performance Baseline
# ---------------------------------------------------------------------------

check_route_throughput() {
  # Composite check: all active chains must meet threshold.
  # Counts as a single PERF point; any chain below threshold = warn + no pass.
  declare -A log_files
  log_files["base"]="$LOG_BASE"
  log_files["arbitrum"]="$LOG_ARB"

  local all_ok=1
  for chain in "${ACTIVE_CHAINS[@]}"; do
    local logfile="${log_files[$chain]}"
    if [[ ! -f "$logfile" ]]; then
      perf_warn "$chain route evals: log file missing"
      all_ok=0
      continue
    fi

    # Count route_scan_summary lines in last 200 lines as a throughput proxy.
    # At healthy scan rates (pool events every few seconds), 200 lines ~ last 60s.
    local count
    count=$(tail -n 200 "$logfile" 2>/dev/null | grep -c '"route_scan_summary"' || true)

    if (( count < ROUTE_EVAL_MIN )); then
      perf_warn "$chain route evals: ${count}/min (threshold: ${ROUTE_EVAL_MIN})"
      all_ok=0
    fi
  done

  [[ $all_ok -eq 1 ]] && perf_pass
}

check_price_freshness() {
  local all_fresh=1
  for chain in "${ACTIVE_CHAINS[@]}"; do
    local health_json
    health_json=$(sql "SELECT value FROM system_state WHERE key='scanner_health_${chain}' LIMIT 1;")
    [[ -z "$health_json" ]] && { perf_warn "PriceFreshness[$chain]: no health JSON"; all_fresh=0; continue; }

    local freshness
    freshness=$(json_get "$health_json" '.price.freshnessMs' "d['price']['freshnessMs']" 2>/dev/null)

    if [[ -n "$freshness" && "$freshness" != "null" ]]; then
      if (( freshness > 120000 )); then
        perf_warn "PriceFreshness[$chain]: ${freshness}ms (threshold: 120000ms)"
        all_fresh=0
      fi
    fi
  done
  [[ $all_fresh -eq 1 ]] && perf_pass
}

check_heartbeat_freshness() {
  local all_ok=1
  for chain in "${ACTIVE_CHAINS[@]}"; do
    local ts
    ts=$(sql "SELECT timestamp FROM scanner_heartbeats WHERE chain='${chain}' LIMIT 1;")
    if [[ -z "$ts" ]]; then
      perf_warn "Heartbeat[$chain]: no row in scanner_heartbeats"
      all_ok=0
      continue
    fi
    local age=$(( NOW - ts ))
    if (( age > HEARTBEAT_MAX_AGE_S )); then
      perf_warn "Heartbeat[$chain]: ${age}s old (threshold: ${HEARTBEAT_MAX_AGE_S}s)"
      all_ok=0
    fi
  done
  [[ $all_ok -eq 1 ]] && perf_pass
}

check_memory_usage() {
  local jlist
  jlist=$(pm2 jlist 2>/dev/null) || { perf_warn "Memory: pm2 jlist failed"; return; }

  local all_ok=1
  local names=("base-scanner" "arbitrum-scanner" "ops-agent")

  for name in "${names[@]}"; do
    local mem_b
    if command -v jq &>/dev/null; then
      mem_b=$(echo "$jlist" | jq -r --arg n "$name" '.[] | select(.name==$n) | .monit.memory' 2>/dev/null)
    else
      mem_b=$(echo "$jlist" | python3 -c "
import json,sys
ps=json.load(sys.stdin)
p=next((x for x in ps if x['name']=='$name'),None)
print(p['monit']['memory'] if p else 0)" 2>/dev/null)
    fi

    if [[ -n "$mem_b" && "$mem_b" != "null" ]]; then
      local mem_mb=$(( mem_b / 1024 / 1024 ))
      if (( mem_mb > MEMORY_LIMIT_MB )); then
        perf_warn "Memory[$name]: ${mem_mb}MB (warn threshold: ${MEMORY_LIMIT_MB}MB)"
        all_ok=0
      fi
    fi
  done

  [[ $all_ok -eq 1 ]] && perf_pass
}

# ---------------------------------------------------------------------------
# LAYER 3: Safety Nets
# ---------------------------------------------------------------------------

check_dead_mans_switch() {
  local ts
  ts=$(sql "SELECT value FROM system_state WHERE key='ops_agent_heartbeat' LIMIT 1;")

  if [[ -z "$ts" ]]; then
    safety_warn "Dead man's switch: ops_agent_heartbeat missing from system_state"
    return
  fi

  local age=$(( NOW - ts ))
  if (( age > OPS_HEARTBEAT_MAX_AGE_S )); then
    safety_warn "Dead man's switch: ops_agent_heartbeat ${age}s old (threshold: ${OPS_HEARTBEAT_MAX_AGE_S}s)"
    return
  fi

  safety_pass
}

check_log_rotation() {
  local jlist
  jlist=$(pm2 jlist 2>/dev/null) || { safety_warn "Log rotation: pm2 jlist failed"; return; }

  local status
  if command -v jq &>/dev/null; then
    status=$(echo "$jlist" | jq -r '.[] | select(.name=="pm2-logrotate") | .pm2_env.status' 2>/dev/null)
  else
    status=$(echo "$jlist" | python3 -c "
import json,sys
ps=json.load(sys.stdin)
p=next((x for x in ps if x['name']=='pm2-logrotate'),None)
print(p['pm2_env']['status'] if p else 'missing')" 2>/dev/null)
  fi

  if [[ "$status" == "online" ]]; then
    safety_pass
  else
    safety_warn "Log rotation: pm2-logrotate status=${status:-missing}"
  fi
}

check_db_backup() {
  if [[ ! -d "$BACKUP_DIR" ]]; then
    safety_warn "DB backup: $BACKUP_DIR does not exist"
    return
  fi

  # Find most recent .db file in backup dir
  local latest
  latest=$(ls -t "$BACKUP_DIR"/*.db 2>/dev/null | head -1)

  if [[ -z "$latest" ]]; then
    safety_warn "DB backup: no .db files found in $BACKUP_DIR"
    return
  fi

  local mtime
  mtime=$(stat -c %Y "$latest" 2>/dev/null || stat -f %m "$latest" 2>/dev/null)
  local age=$(( NOW - mtime ))

  if (( age > BACKUP_MAX_AGE_S )); then
    safety_warn "DB backup: newest backup is ${age}s old (threshold: ${BACKUP_MAX_AGE_S}s / 25h)"
    return
  fi

  safety_pass
}

check_no_critical_incidents() {
  local count
  count=$(sql "SELECT COUNT(*) FROM incidents WHERE status='open' AND severity='CRITICAL';")
  if [[ "$count" -gt 0 ]]; then
    safety_warn "CRITICAL incidents: ${count} open (run /diag in Telegram for details)"
    return
  fi
  safety_pass
}

# ---------------------------------------------------------------------------
# Run all checks
# ---------------------------------------------------------------------------

check_pm2_processes
check_system_not_paused
check_events_flowing
check_price_feeds
check_routes_evaluating
check_pairs_seeded
check_contract_env

check_route_throughput    # 1 composite PERF check (all chains must pass)
check_price_freshness
check_heartbeat_freshness
check_memory_usage

check_dead_mans_switch
check_log_rotation
check_db_backup
check_no_critical_incidents

# ---------------------------------------------------------------------------
# Render output
# ---------------------------------------------------------------------------

DATE_UTC=$(date -u '+%Y-%m-%d %H:%M:%S')

# Compute counts
PIPELINE_FAIL_COUNT=$(( PIPELINE_TOTAL - PIPELINE_PASS ))
PERF_WARN_COUNT=$(( PERF_TOTAL - PERF_PASS ))
SAFETY_WARN_COUNT=$(( SAFETY_TOTAL - SAFETY_PASS ))
TOTAL_WARN=$(( ${#WARNINGS[@]} ))

PIPELINE_BAR=$(bar "$PIPELINE_PASS" "$PIPELINE_TOTAL")
PERF_BAR=$(bar "$PERF_PASS" "$PERF_TOTAL")
SAFETY_BAR=$(bar "$SAFETY_PASS" "$SAFETY_TOTAL")

echo ""
echo "══════════════════════════════════════════"
printf " DEPLOY VERIFICATION — %s UTC\n" "$DATE_UTC"
echo "══════════════════════════════════════════"
printf " PIPELINE    [%s] %d/%d" "$PIPELINE_BAR" "$PIPELINE_PASS" "$PIPELINE_TOTAL"
if (( PIPELINE_FAIL_COUNT > 0 )); then
  printf " FAIL (%d)\n" "$PIPELINE_FAIL_COUNT"
else
  printf " PASS\n"
fi

printf " PERFORMANCE [%s] %d/%d" "$PERF_BAR" "$PERF_PASS" "$PERF_TOTAL"
if (( PERF_WARN_COUNT > 0 )); then
  printf " PASS (%d WARN)\n" "$PERF_WARN_COUNT"
else
  printf " PASS\n"
fi

printf " SAFETY NETS [%s] %d/%d" "$SAFETY_BAR" "$SAFETY_PASS" "$SAFETY_TOTAL"
if (( SAFETY_WARN_COUNT > 0 )); then
  printf " PASS (%d WARN)\n" "$SAFETY_WARN_COUNT"
else
  printf " PASS\n"
fi

echo "──────────────────────────────────────────"

# Overall result
if (( ${#PIPELINE_FAILURES[@]} > 0 )); then
  printf " RESULT: FAIL — pipeline broken (%d failure(s))\n" "${#PIPELINE_FAILURES[@]}"
elif (( TOTAL_WARN > 0 )); then
  printf " RESULT: PASS (%d advisory)\n" "$TOTAL_WARN"
else
  printf " RESULT: PASS\n"
fi

# Print pipeline failures
for msg in "${PIPELINE_FAILURES[@]}"; do
  printf " ✗ %s\n" "$msg"
done

# Print warnings
for msg in "${WARNINGS[@]}"; do
  printf " ⚠ %s\n" "$msg"
done

echo "══════════════════════════════════════════"
echo ""

# ---------------------------------------------------------------------------
# Persist results to DB (agent-readable)
# ---------------------------------------------------------------------------
COMMIT_HASH=$(git -C /home/ubuntu rev-parse --short HEAD 2>/dev/null || echo "unknown")
TIMESTAMP=$(date +%s)

# Determine final result string
if (( ${#PIPELINE_FAILURES[@]} > 0 )); then
  FINAL_RESULT="FAIL"
elif (( TOTAL_WARN > 0 )); then
  FINAL_RESULT="WARN"
else
  FINAL_RESULT="PASS"
fi

# Build JSON arrays from failure/warning messages
FAIL_JSON=$(printf '%s\n' "${PIPELINE_FAILURES[@]}" 2>/dev/null | python3 -c "
import sys, json
lines = [l.strip() for l in sys.stdin if l.strip()]
print(json.dumps(lines))
" 2>/dev/null || echo '[]')

WARN_JSON=$(printf '%s\n' "${WARNINGS[@]}" 2>/dev/null | python3 -c "
import sys, json
lines = [l.strip() for l in sys.stdin if l.strip()]
print(json.dumps(lines))
" 2>/dev/null || echo '[]')

# Escape single quotes in output for SQL
ESCAPED_OUTPUT=$(echo "$FULL_OUTPUT" | sed "s/'/''/g" 2>/dev/null || echo '')
ESCAPED_FAIL=$(echo "$FAIL_JSON" | sed "s/'/''/g")
ESCAPED_WARN=$(echo "$WARN_JSON" | sed "s/'/''/g")

sqlite3 "$DB" "INSERT INTO deploy_verifications (timestamp, commit_hash, result, pipeline_pass, pipeline_total, perf_pass, perf_total, safety_pass, safety_total, failures_json, warnings_json, full_output) VALUES ($TIMESTAMP, '$COMMIT_HASH', '$FINAL_RESULT', $PIPELINE_PASS, $PIPELINE_TOTAL, $PERF_PASS, $PERF_TOTAL, $SAFETY_PASS, $SAFETY_TOTAL, '$ESCAPED_FAIL', '$ESCAPED_WARN', '$ESCAPED_OUTPUT');" 2>/dev/null

# ---------------------------------------------------------------------------
# Exit
# ---------------------------------------------------------------------------
if (( ${#PIPELINE_FAILURES[@]} > 0 )); then
  exit 1
fi

exit 0
