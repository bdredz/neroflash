import { MAX_FLASH_AMOUNT, type ChainConfig, type PriceQuote } from 'neroflash-shared';
import { parseEther } from 'viem';
import { getEffectiveMaxFlashAmount } from '../execution/contract-limits';

const EXPERIMENT_FLASH_AMOUNT_ENV = 'A5_PAPER_EXPERIMENT_FLASH_AMOUNT_USD';

export interface FlashAmountUsdCohort {
  label: 'baseline' | 'a5_paper_experiment';
  flashAmountUsd: number;
  isExperiment: boolean;
}

export interface FlashAmountCohort extends FlashAmountUsdCohort {
  flashAmountWei: bigint;
  flashAmountCapSource: 'config' | 'contract';
}

function parsePositiveUsd(value: string | undefined, fallback?: number): number {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  if (fallback !== undefined) {
    return fallback;
  }
  throw new Error(`Invalid flash amount USD value: ${value ?? 'undefined'}`);
}

export function buildFlashAmountUsdCohorts(input: {
  isPaper: boolean;
  baselineUsd?: number;
  experimentUsdRaw?: string | undefined;
}): FlashAmountUsdCohort[] {
  const baselineUsd = input.baselineUsd ?? parsePositiveUsd(
    process.env.FLASH_AMOUNT_USD,
    MAX_FLASH_AMOUNT,
  );
  const cohorts: FlashAmountUsdCohort[] = [
    { label: 'baseline', flashAmountUsd: baselineUsd, isExperiment: false },
  ];

  if (!input.isPaper) {
    return cohorts;
  }

  const experimentRaw = input.experimentUsdRaw ?? process.env[EXPERIMENT_FLASH_AMOUNT_ENV];
  if (!experimentRaw) {
    return cohorts;
  }

  const experimentUsd = parsePositiveUsd(experimentRaw);
  if (experimentUsd === baselineUsd) {
    return cohorts;
  }

  cohorts.push({
    label: 'a5_paper_experiment',
    flashAmountUsd: experimentUsd,
    isExperiment: true,
  });
  return cohorts;
}

export async function resolveFlashAmountWei(
  priceQuote: PriceQuote,
  chain: ChainConfig,
  flashAmountUsd: number,
): Promise<{ flashAmountWei: bigint; flashAmountCapSource: 'config' | 'contract' }> {
  const configMaxWei = parseEther((flashAmountUsd / priceQuote.price).toFixed(6));
  const { effectiveMaxWei, source } = await getEffectiveMaxFlashAmount(chain, configMaxWei);
  return { flashAmountWei: effectiveMaxWei, flashAmountCapSource: source };
}

export async function getFlashAmountCohorts(
  priceQuote: PriceQuote,
  chain: ChainConfig,
  isPaper: boolean,
): Promise<FlashAmountCohort[]> {
  const configured = buildFlashAmountUsdCohorts({ isPaper });
  const cohorts: FlashAmountCohort[] = [];
  const seenWei = new Set<string>();

  for (const cohort of configured) {
    const { flashAmountWei, flashAmountCapSource } = await resolveFlashAmountWei(
      priceQuote,
      chain,
      cohort.flashAmountUsd,
    );
    const key = flashAmountWei.toString();
    if (seenWei.has(key)) {
      continue;
    }
    seenWei.add(key);
    cohorts.push({ ...cohort, flashAmountWei, flashAmountCapSource });
  }

  return cohorts;
}
