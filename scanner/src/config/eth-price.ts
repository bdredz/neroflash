// Centralized ETH price — single source of truth for the scanner.
// TODO: Replace with live oracle feed (e.g., Chainlink) in production.
export const ETH_PRICE_USD = Number(process.env.ETH_PRICE_USD ?? 3_000);
