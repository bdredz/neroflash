import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFlashAmountUsdCohorts } from './flash-amount-cohorts.js';

test('buildFlashAmountUsdCohorts returns baseline only outside paper mode', () => {
  const cohorts = buildFlashAmountUsdCohorts({
    isPaper: false,
    baselineUsd: 25_000,
    experimentUsdRaw: '30000',
  });

  assert.deepEqual(cohorts, [
    { label: 'baseline', flashAmountUsd: 25_000, isExperiment: false },
  ]);
});

test('buildFlashAmountUsdCohorts adds one paper-only experiment cohort', () => {
  const cohorts = buildFlashAmountUsdCohorts({
    isPaper: true,
    baselineUsd: 25_000,
    experimentUsdRaw: '30000',
  });

  assert.deepEqual(cohorts, [
    { label: 'baseline', flashAmountUsd: 25_000, isExperiment: false },
    { label: 'a5_paper_experiment', flashAmountUsd: 30_000, isExperiment: true },
  ]);
});

test('buildFlashAmountUsdCohorts ignores experiment matching baseline', () => {
  const cohorts = buildFlashAmountUsdCohorts({
    isPaper: true,
    baselineUsd: 25_000,
    experimentUsdRaw: '25000',
  });

  assert.deepEqual(cohorts, [
    { label: 'baseline', flashAmountUsd: 25_000, isExperiment: false },
  ]);
});
