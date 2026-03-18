import type { Route, Trade } from "neroflash-shared";
import { insertTrade } from "neroflash-shared";

export interface TradeLogInput {
  chain: string;
  route: Route;
  expectedPnl: number;
  actualPnl: number;
  gasCost: number;
  flashFee: number;
  txHash: string;
  status: Trade["status"];
  detectionMs: number;
  executionMs: number;
  blockNumber: number;
}

export function logTrade(input: TradeLogInput): number {
  return insertTrade({
    chain: input.chain,
    timestamp: Math.floor(Date.now() / 1000),
    pairId: input.route.pairId ?? 0,
    routeType: input.route.type,
    flashAmount: input.route.inputAmount.toString(),
    expectedPnl: input.expectedPnl,
    actualPnl: input.actualPnl,
    gasCost: input.gasCost,
    flashFee: input.flashFee,
    txHash: input.txHash,
    status: input.status,
    detectionMs: input.detectionMs,
    executionMs: input.executionMs,
    blockNumber: input.blockNumber
  });
}
