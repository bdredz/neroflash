import { decodeErrorResult, type Hex } from 'viem';
import { FlashArbExecutorABI } from 'neroflash-shared';

export interface DecodedRevertReason {
  code: string;           // Error name like 'InsufficientProfit', 'SwapStepFailed'
  selector: string;       // 4-byte hex selector like '0x12345678'
  text: string;           // Human-readable decoded args
  stepIndex?: number;     // Populated for SwapStepFailed
}

/**
 * Attempts to decode a revert reason from raw error data or error message string.
 *
 * Priority:
 * 1. If raw hex revert data is available, decode via ABI
 * 2. If error message contains hex data, extract and decode
 * 3. Fall back to string pattern matching
 */
export function decodeRevertReason(error: unknown): DecodedRevertReason {
  // Try to extract raw revert data from various error shapes
  const rawData = extractRawData(error);

  if (rawData) {
    try {
      const decoded = decodeErrorResult({
        abi: FlashArbExecutorABI as any,
        data: rawData,
      });

      const selector = rawData.slice(0, 10).toLowerCase();
      const text = formatDecodedArgs(decoded.errorName, decoded.args);
      const stepIndex = decoded.errorName === 'SwapStepFailed' && decoded.args
        ? Number(decoded.args[0])
        : undefined;

      return {
        code: decoded.errorName,
        selector,
        text,
        stepIndex,
      };
    } catch {
      // ABI decode failed — selector not in our ABI (e.g. from an inner contract)
      const selector = rawData.length >= 10 ? rawData.slice(0, 10).toLowerCase() : undefined;
      return {
        code: 'UnknownSelector',
        selector: selector ?? 'none',
        text: `Unrecognized selector: ${selector ?? rawData.slice(0, 20)}`,
      };
    }
  }

  // No raw data available — fall back to string parsing
  const message = error instanceof Error ? error.message : String(error);
  return decodeFromString(message);
}

function extractRawData(error: unknown): Hex | undefined {
  if (!error || typeof error !== 'object') return undefined;

  const err = error as Record<string, any>;

  // viem ContractFunctionRevertedError — has data.data or data
  if (err.data && typeof err.data === 'string' && err.data.startsWith('0x')) {
    return err.data as Hex;
  }
  if (err.data?.data && typeof err.data.data === 'string' && err.data.data.startsWith('0x')) {
    return err.data.data as Hex;
  }

  // Some providers put it in error.cause
  if (err.cause) {
    const fromCause = extractRawData(err.cause);
    if (fromCause) return fromCause;
  }

  // Try to extract hex data from error message — but NOT from "Raw Call Arguments" section
  const message = err.message || '';

  // Strip "Raw Call Arguments" blocks to avoid misinterpreting call data as revert data.
  // viem includes these in error messages, and the call data's function selector (e.g. execute())
  // must not be confused with a revert reason selector.
  const cleanedMessage = message.replace(/Raw Call Arguments:[\s\S]*?(?=\n\n|Details:|Version:|$)/gi, '');

  // Match revert data pattern: 0x followed by at least 8 hex chars (selector + args)
  const hexMatch = cleanedMessage.match(/(?:data|revert|execution reverted)[:\s]*["']?(0x[0-9a-fA-F]{8,})["']?/i);
  if (hexMatch) {
    return hexMatch[1] as Hex;
  }

  return undefined;
}

function formatDecodedArgs(errorName: string, args: readonly unknown[] | undefined): string {
  if (!args || args.length === 0) return errorName;

  // Format based on known error signatures
  switch (errorName) {
    case 'InsufficientProfit':
      return `InsufficientProfit(actual=${args[0]}, required=${args[1]})`;
    case 'SwapStepFailed':
      return `SwapStepFailed(step=${args[0]}, reason="${args[1]}")`;
    case 'TradeAmountExceeded':
      return `TradeAmountExceeded(requested=${args[0]}, max=${args[1]})`;
    case 'DailyLossExceeded':
      return `DailyLossExceeded(current=${args[0]}, max=${args[1]})`;
    case 'RouterNotWhitelisted':
      return `RouterNotWhitelisted(router=${args[0]})`;
    case 'InvalidParams':
      return `InvalidParams(reason="${args[0]}")`;
    case 'TradeCooldownActive':
      return `TradeCooldownActive(nextAllowed=${args[0]})`;
    case 'ETHTransferFailed':
      return `ETHTransferFailed(to=${args[0]}, amount=${args[1]})`;
    case 'TransferFailed':
      return `TransferFailed(token=${args[0]}, to=${args[1]}, amount=${args[2]})`;
    case 'ApproveFailed':
      return `ApproveFailed(token=${args[0]}, spender=${args[1]})`;
    case 'UnknownDexType':
      return `UnknownDexType(dexType=${args[0]})`;
    case 'WithdrawalTimelocked':
      return `WithdrawalTimelocked(executeAfter=${args[0]})`;
    default:
      return `${errorName}(${args.map(a => String(a)).join(', ')})`;
  }
}

function decodeFromString(message: string): DecodedRevertReason {
  // Try to match known error names in the message
  const knownErrors = [
    'InsufficientProfit', 'SwapStepFailed', 'TradeAmountExceeded',
    'DeadlineExpired', 'RouterNotWhitelisted', 'ContractPaused',
    'DailyLossExceeded', 'TradeCooldownActive', 'InvalidApiKey',
    'InvalidInitiator', 'InvalidParams', 'NotAavePool', 'NotOwner',
    'OnlyWETH', 'ReentrancyDetected', 'SelfCallForbidden',
    'UnknownDexType', 'ApproveFailed', 'ETHTransferFailed',
    'TransferFailed', 'NoPendingWithdrawal', 'WithdrawalTimelocked',
  ];

  for (const name of knownErrors) {
    if (message.includes(name)) {
      return {
        code: name,
        selector: 'string_match',
        text: message.slice(0, 500),
      };
    }
  }

  // Generic classification
  if (message.includes('out of gas') || message.includes('OutOfGas')) {
    return { code: 'OutOfGas', selector: 'none', text: message.slice(0, 500) };
  }
  if (message.includes('insufficient funds')) {
    return { code: 'InsufficientFunds', selector: 'none', text: message.slice(0, 500) };
  }
  if (message.includes('execution reverted')) {
    return { code: 'ExecutionReverted', selector: 'none', text: message.slice(0, 500) };
  }

  return { code: 'Unknown', selector: 'none', text: message.slice(0, 500) };
}
