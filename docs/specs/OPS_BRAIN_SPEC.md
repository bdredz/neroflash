# NeroFlash Ops Brain — Concept Spec

> Source: ChatGPT conversation (2026-03-19), reviewed by Claude (2026-03-21)
> Status: Concept — not yet implemented
> Updated: 2026-03-21

---

## Concept

A permanent control plane for autonomous trading operations. Not a dashboard — a **truth engine** with AI access and deterministic autonomy.

## Goal

Full operator visibility + autonomous self-healing + HITL only when irreversible. The system earns the right to trust itself through evidence, not confidence.

## Architecture (4 Layers)

```
1. Decision Journal     → Every system decision is a structured DB event
2. Dashboard Backend    → Query engine over canonical events (the truth layer)
3. MCP Server           → AI access layer over the backend
4. Policy Engine        → Tiered deterministic autonomy
```

Telegram is the **notification shell**, not the source of truth.

## Tiered Autonomy

| Tier | Scope | Examples |
|------|-------|---------|
| **1 — Fully autonomous** | Safe, reversible, deterministic | Restart stuck scanner, rotate unhealthy RPC, suppress duplicate alerts, mark price source unhealthy |
| **2 — Auto + notify** | System acts, then tells operator | Pause scanner after repeated tx_build failures, disable route class for 2h, quarantine noisy pool family |
| **3 — HITL required** | Irreversible, financial, strategy-changing | Promote pair to live, raise flash cap, enable new route family, override kill switch, change daily loss cap |

**Rule:** If observability is degraded, autonomy contracts — never expands.

## MCP Tool Surface

Core queries the MCP should answer:

- `get_health_summary` — Is the system down, blind, degraded, or healthy-but-unprofitable?
- `get_route_rejections` — Why were routes rejected in the last 1h/6h/24h?
- `get_live_blockers` — What blocks Base WETH/USDC from going live today?
- `explain_no_trades` — Why no paper trades in the last N hours?
- `get_pair_readiness` — Which pairs meet live-promotion thresholds?
- `get_pending_hitl` — Any decisions waiting for operator approval?

## What Already Exists (2026-03-21)

~80% of the data layer is built. See `2026-03-21-chatgpt-ops-brain-analysis.md` for full evidence.

| Component | Status |
|-----------|--------|
| Decision journal (route_decisions, 14,875 rows) | ✅ Exists |
| 19 rejection reason enums, indexed | ✅ Exists |
| Health monitoring (7 alert categories, 13 audit checks) | ✅ Exists |
| Pair lifecycle automation | ✅ Exists |
| KPI engine (pair, chain, system) | ✅ Exists |
| Telegram bot (14 commands) | ✅ Exists |
| Policy engine (regime-aware, quarantine, exploration) | ✅ Exists |
| Persistent alert history table | ❌ Missing |
| Telegram message logging | ❌ Missing |
| MCP server | ❌ Missing |
| Tier 2/3 autonomy enforcement | ❌ Missing |

## Merged Imperatives (Refined)

1. **Highest-quality data, 24/7** — Paper must mirror live, differing only at final broadcast
2. **Speed, but not fake speed** — Fast garbage is failure
3. **Elite reliability and performance** — 99.9% uptime-oriented, no silent failures
4. **Guardrails first** — Fail closed on stale/low-confidence inputs
5. **Evidence over optimism** — Nothing is done because code exists
6. **Paper-faithful before live aggression** — Truthful paper trading before live rollout
7. **Narrow live before broad live** — Tightly scoped first slice with hard caps and rollback
8. **Preserve paper-safe defaults** — Paper mode until live is justified by evidence
9. **Fix distortions before trusting automation** — Resolve realism gaps before scaling
10. **Build for autonomous scaling** — Self-improving system, not occasional wins
11. **Production state matters** — Running, observable, validated behavior is the standard
12. **No issue gets a pass** — Track, assign severity, close with evidence
13. **Use whatever infrastructure is required** — No free-tier or cheap-shortcut bottlenecks

## Implementation Sequence

Per Claude's evidence-based analysis, the right order is:

1. Deploy smart contracts (THE blocker)
2. Fix Telegram HTML + `pairs.live_reps` (restore visibility)
3. Paper trade with real execution (24-48h validation)
4. Add 2 missing tables (alerts, telegram_messages)
5. Build MCP server (thin wrapper over existing data)
6. Implement Tier 2/3 autonomy in policy engine
