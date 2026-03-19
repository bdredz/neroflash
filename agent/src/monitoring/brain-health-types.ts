import type { BrainHealthSummary, BrainReviewSummary } from 'neroflash-shared';
import { getSystemState } from 'neroflash-shared';

export function parseBrainHealth(
  chain: string
): BrainHealthSummary | undefined {
  return parseStateValue<BrainHealthSummary>(`brain_health_${chain}`);
}

export function parseBrainReview(
  chain: string
): BrainReviewSummary | undefined {
  return parseStateValue<BrainReviewSummary>(`brain_review_${chain}`);
}

function parseStateValue<T>(key: string): T | undefined {
  const raw = getSystemState(key);
  if (!raw) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}
