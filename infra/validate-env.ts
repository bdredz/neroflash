import * as dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.join(__dirname, '.env') });

let errors = 0;
let warnings = 0;

function requireVar(name: string, description: string) {
  if (!process.env[name]) {
    console.error(`ERROR: ${name} is not set — ${description}`);
    errors++;
  }
}

function warnVar(name: string, description: string) {
  if (!process.env[name]) {
    console.warn(`WARN: ${name} is not set — ${description}`);
    warnings++;
  }
}

// Critical for Base scanning
requireVar('ALCHEMY_BASE_WS', 'WebSocket RPC for Base pool monitoring');
requireVar('ALCHEMY_BASE_HTTP', 'HTTP RPC for Base transactions');

// Critical for execution
warnVar('DEPLOYER_PRIVATE_KEY', 'Wallet key for tx submission (not needed for paper mode)');
warnVar('CONTRACT_BASE', 'Deployed contract address on Base');
warnVar('CHAINLINK_ETH_USD_FEED_BASE', 'Base ETH/USD feed address for live pricing');
warnVar('CHAINLINK_ETH_USD_FEED_ARBITRUM', 'Arbitrum ETH/USD feed address for live pricing');
warnVar('CHAINLINK_ETH_USD_FEED_ZKSYNC', 'ZKsync ETH/USD feed address for live pricing');

// Telegram
warnVar('TELEGRAM_BOT_TOKEN', 'Telegram bot token for alerts');
warnVar('TELEGRAM_CHAT_ID', 'Telegram chat ID for notifications');

// Defaults
if (!process.env.DB_PATH) console.log('INFO: DB_PATH not set, defaulting to ./data/neroflash.db');
if (!process.env.MIN_PROFIT_USD) console.log('INFO: MIN_PROFIT_USD not set, defaulting to 0.50');

console.log(`\nValidation complete: ${errors} error(s), ${warnings} warning(s)`);
process.exit(errors > 0 ? 1 : 0);
