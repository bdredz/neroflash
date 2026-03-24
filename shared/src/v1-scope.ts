/**
 * V1 Scope Lock — Zero-Trust Trade Execution Milestone
 *
 * Approved execution surface for V1:
 * - Base direct WETH/USDC only
 * - Arbitrum direct WETH/USDC only
 * - No triangular, no long-tail, no non-approved DEX family expansion
 */

import type { Route } from './types';
import { CHAINS } from './constants';

/** Chains approved for V1 execution */
export const V1_APPROVED_CHAINS = ['base', 'arbitrum'] as const;

/** Route types approved for V1 execution */
export const V1_APPROVED_ROUTE_TYPES = ['direct'] as const;

/**
 * Approved bridge tokens per chain (the non-WETH token in a direct WETH↔X route).
 * For V1: only USDC on each chain.
 */
export const V1_APPROVED_BRIDGE_TOKENS: Record<string, string[]> = {
  base: [CHAINS.base.usdc.toLowerCase()],
  arbitrum: [CHAINS.arbitrum.usdc.toLowerCase()],
};

/** Check if a chain is approved for V1 */
export function isV1ApprovedChain(chain: string): boolean {
  return (V1_APPROVED_CHAINS as readonly string[]).includes(chain);
}

/** Check if a route type is approved for V1 */
export function isV1ApprovedRouteType(routeType: string): boolean {
  return (V1_APPROVED_ROUTE_TYPES as readonly string[]).includes(routeType);
}

/**
 * Check if a bridge token is approved for V1 on the given chain.
 * Bridge token = the non-WETH token in a direct WETH↔X↔WETH route.
 */
export function isV1ApprovedBridgeToken(chain: string, bridgeToken: string): boolean {
  const approved = V1_APPROVED_BRIDGE_TOKENS[chain];
  if (!approved) return false;
  return approved.includes(bridgeToken.toLowerCase());
}

/** V1 size ladder bands in USD per chain */
export const V1_SIZE_LADDER_USD: Record<string, number[]> = {
  base: [500, 1000, 1500, 2500],
  arbitrum: [500, 1000, 2000, 3000],
};

/**
 * Full V1 route approval check.
 * Returns true only if chain, route type, and token path are all V1-approved.
 */
export function isV1ApprovedRoute(route: Route, chain: string): boolean {
  if (!isV1ApprovedChain(chain)) return false;
  if (!isV1ApprovedRouteType(route.type)) return false;

  // Direct routes: WETH → bridgeToken → WETH
  // tokenPath should be [weth, bridgeToken, weth]
  if (route.tokenPath.length !== 3) return false;
  const bridgeToken = route.tokenPath[1];
  return isV1ApprovedBridgeToken(chain, bridgeToken);
}
