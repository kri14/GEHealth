import {
  ForecastMetrics,
  ForecastModelName,
  ModelEvaluation,
  Part,
  SeriesForecast,
  WeeklyDemandSeries,
} from '../../shared/types.js';
import { mean, round2, stdDev } from '../utils/prng.js';

const BACKTEST_WEEKS = 12;
const MODEL_VERSION = 'stats-v1.0';

function pinballLoss(actual: number, pred: number, q: number): number {
  const err = actual - pred;
  return err >= 0 ? q * err : (q - 1) * err;
}

/** Naive: last observed value */
function predictNaive(train: number[], steps: number): number[] {
  const last = train.length > 0 ? train[train.length - 1] : 0;
  return Array(steps).fill(Math.max(0, last));
}

/** Seasonal Naive: lag-4 weekly cycle (monthly maintenance cycle proxy) */
function predictSeasonalNaive(train: number[], steps: number, season = 4): number[] {
  const out: number[] = [];
  for (let h = 0; h < steps; h++) {
    const idx = train.length - season + (h % season);
    out.push(idx >= 0 ? Math.max(0, train[idx]) : Math.max(0, mean(train)));
  }
  return out;
}

/** Trailing 4-week moving average */
function predictMovingAverage(train: number[], steps: number, window = 4): number[] {
  const slice = train.slice(Math.max(0, train.length - window));
  const m = Math.max(0, mean(slice));
  return Array(steps).fill(m);
}

/** Simple Exponential Smoothing (ETS level) with alpha grid-search on training window */
function predictEts(train: number[], steps: number): number[] {
  if (train.length < 4) return predictMovingAverage(train, steps);
  let bestAlpha = 0.25;
  let bestSse = Infinity;
  const alphas = [0.1, 0.2, 0.3, 0.45, 0.6];

  for (const alpha of alphas) {
    let level = train[0];
    let sse = 0;
    for (let i = 1; i < train.length; i++) {
      const err = train[i] - level;
      sse += err * err;
      level = alpha * train[i] + (1 - alpha) * level;
    }
    if (sse < bestSse) {
      bestSse = sse;
      bestAlpha = alpha;
    }
  }

  let level = train[0];
  for (let i = 1; i < train.length; i++) {
    level = bestAlpha * train[i] + (1 - bestAlpha) * level;
  }
  return Array(steps).fill(Math.max(0, level));
}

/**
 * Croston's method with Syntetos-Boylan Approximation (SBA) bias correction.
 * Designed specifically for intermittent service-parts demand.
 */
function predictCrostonSba(train: number[], steps: number, alpha = 0.2): number[] {
  const firstNonZeroIdx = train.findIndex((v) => v > 0);
  if (firstNonZeroIdx === -1) return Array(steps).fill(0);

  let z = train[firstNonZeroIdx]; // Demand size estimate
  let p = Math.max(1, firstNonZeroIdx + 1); // Inter-arrival interval estimate
  let q = 1;

  for (let i = firstNonZeroIdx + 1; i < train.length; i++) {
    if (train[i] > 0) {
      z = z + alpha * (train[i] - z);
      p = p + alpha * (q - p);
      q = 1;
    } else {
      q += 1;
    }
  }

  const sbaRate = ((1 - alpha / 2) * z) / Math.max(1, p);
  return Array(steps).fill(Math.max(0, sbaRate));
}

/**
 * Teunter-Syntetos-Babai (TSB) method for intermittent & obsolescence-prone parts.
 * Updates demand probability p every single period (decays toward 0 during long zero runs).
 */
function predictTsb(train: number[], steps: number, alphaD = 0.2, alphaP = 0.2): number[] {
  const nonZeros = train.filter((v) => v > 0);
  if (nonZeros.length === 0) return Array(steps).fill(0);

  let z = mean(nonZeros);
  let p = nonZeros.length / Math.max(1, train.length);

  for (let i = 0; i < train.length; i++) {
    const occ = train[i] > 0 ? 1 : 0;
    p = p + alphaP * (occ - p);
    if (occ === 1) {
      z = z + alphaD * (train[i] - z);
    }
  }

  return Array(steps).fill(Math.max(0, p * z));
}

function runModel(model: ForecastModelName, train: number[], steps: number): number[] {
  switch (model) {
    case 'naive':
      return predictNaive(train, steps);
    case 'seasonal_naive':
      return predictSeasonalNaive(train, steps, 4);
    case 'moving_average':
      return predictMovingAverage(train, steps, 4);
    case 'ets':
      return predictEts(train, steps);
    case 'croston_sba':
      return predictCrostonSba(train, steps, 0.2);
    case 'tsb':
      return predictTsb(train, steps, 0.2, 0.2);
  }
}

function computeMetrics(
  actuals: number[],
  preds: number[],
  inSampleTrain: number[],
  residualStd: number
): ForecastMetrics {
  const n = actuals.length;
  if (n === 0) {
    return {
      mae: 0,
      rmse: 0,
      wape: 0,
      mase: null,
      bias: 0,
      pinballQ10: 0,
      pinballQ50: 0,
      pinballQ90: 0,
    };
  }

  let absErrSum = 0;
  let sqErrSum = 0;
  let biasSum = 0;
  let actualSum = 0;
  let pb10 = 0;
  let pb50 = 0;
  let pb90 = 0;

  for (let i = 0; i < n; i++) {
    const a = actuals[i];
    const p = preds[i];
    const err = p - a;
    absErrSum += Math.abs(err);
    sqErrSum += err * err;
    biasSum += err;
    actualSum += Math.abs(a);

    const p10 = Math.max(0, p - 1.2816 * residualStd);
    const p90 = Math.max(0, p + 1.2816 * residualStd);
    pb10 += pinballLoss(a, p10, 0.1);
    pb50 += pinballLoss(a, p, 0.5);
    pb90 += pinballLoss(a, p90, 0.9);
  }

  const mae = absErrSum / n;
  const rmse = Math.sqrt(sqErrSum / n);
  const wape = actualSum > 0 ? absErrSum / actualSum : mae;
  const bias = biasSum / n;

  // In-sample naive seasonal/step MAE denominator for MASE
  let naiveDiffSum = 0;
  for (let i = 1; i < inSampleTrain.length; i++) {
    naiveDiffSum += Math.abs(inSampleTrain[i] - inSampleTrain[i - 1]);
  }
  const naiveInSampleMae = inSampleTrain.length > 1 ? naiveDiffSum / (inSampleTrain.length - 1) : 0;
  const mase = naiveInSampleMae > 1e-6 ? round2(mae / naiveInSampleMae) : null;

  return {
    mae: round2(mae),
    rmse: round2(rmse),
    wape: round2(Math.min(4, wape)),
    mase,
    bias: round2(bias),
    pinballQ10: round2(pb10 / n),
    pinballQ50: round2(pb50 / n),
    pinballQ90: round2(pb90 / n),
  };
}

/** Rolling-origin 1-step-ahead out-of-sample backtest (strictly no future leakage!) */
function evaluateModelRollingOrigin(
  model: ForecastModelName,
  fullSeries: number[],
  backtestWeeks: number
): ModelEvaluation {
  const trainEnd = Math.max(8, fullSeries.length - backtestWeeks);
  const preds: number[] = [];
  const actuals: number[] = [];
  const residuals: number[] = [];

  for (let t = trainEnd; t < fullSeries.length; t++) {
    const trainSlice = fullSeries.slice(0, t); // Strictly past data only
    const pred1 = runModel(model, trainSlice, 1)[0];
    const actual = fullSeries[t];
    preds.push(round2(pred1));
    actuals.push(actual);
    residuals.push(actual - pred1);
  }

  const resStd = Math.max(0.15, stdDev(residuals));
  const metrics = computeMetrics(actuals, preds, fullSeries.slice(0, trainEnd), resStd);
  return {
    model,
    metrics,
    backtestPredictions: preds,
  };
}

export function runForecastingEngine(
  weeklyDemand: WeeklyDemandSeries[],
  parts: Part[],
  horizonWeeks: number
): SeriesForecast[] {
  const partMap = new Map(parts.map((p) => [p.id, p]));
  const models: ForecastModelName[] = [
    'naive',
    'seasonal_naive',
    'moving_average',
    'ets',
    'croston_sba',
    'tsb',
  ];
  const nowIso = new Date().toISOString();

  return weeklyDemand.map((series) => {
    const part = partMap.get(series.partId);
    const demandPattern = part?.demandPattern ?? 'regular';
    const data = series.weeks;
    const totalSum = data.reduce((s, v) => s + v, 0);
    const zeroCount = data.filter((v) => v === 0).length;
    const intermittencyRatio = round2(zeroCount / Math.max(1, data.length));

    let weeksSinceLast = data.length;
    for (let i = data.length - 1; i >= 0; i--) {
      if (data[i] > 0) {
        weeksSinceLast = data.length - 1 - i;
        break;
      }
    }

    const evaluations = models.map((m) =>
      evaluateModelRollingOrigin(m, data, BACKTEST_WEEKS)
    );
    const naiveEval = evaluations.find((e) => e.model === 'naive')!;
    const actualBacktest = data.slice(Math.max(8, data.length - BACKTEST_WEEKS));

    let selectedEval: ModelEvaluation;
    let fallbackUsed = false;
    let selectionRationale = '';

    if (totalSum === 0) {
      selectedEval = naiveEval;
      fallbackUsed = true;
      selectionRationale =
        'Zero historical demand recorded for compatible equipment at this depot; naive zero baseline used as fallback.';
    } else if (data.length < 16) {
      selectedEval = evaluations.find((e) => e.model === 'moving_average')!;
      fallbackUsed = true;
      selectionRationale =
        'Short series (<16 weeks); moving average fallback selected to prevent overfitting.';
    } else {
      // Choose candidate minimizing RMSE/MAE balance, favoring intermittent methods when appropriate
      const ranked = [...evaluations].sort((a, b) => {
        const scoreA = a.metrics.rmse * 0.6 + a.metrics.mae * 0.4;
        const scoreB = b.metrics.rmse * 0.6 + b.metrics.mae * 0.4;
        return scoreA - scoreB;
      });
      selectedEval = ranked[0];

      // Check whether winner beats or matches baseline; if not, fallback to moving_average
      const winnerErr = selectedEval.metrics.rmse;
      const maEval = evaluations.find((e) => e.model === 'moving_average')!;
      if (selectedEval.model === 'naive' && maEval.metrics.rmse <= winnerErr * 1.02) {
        selectedEval = maEval;
        fallbackUsed = true;
        selectionRationale =
          'No model materially outperformed naive on backtest; moving average used for stability.';
      } else {
        selectionRationale = `Selected ${selectedEval.model.toUpperCase()} via 12-week rolling-origin backtest (RMSE ${selectedEval.metrics.rmse.toFixed(2)}, MAE ${selectedEval.metrics.mae.toFixed(2)} vs. Naive RMSE ${naiveEval.metrics.rmse.toFixed(2)}).`;
      }
    }

    // Generate future horizon forecast & empirical prediction intervals
    const pointForecast = runModel(selectedEval.model, data, horizonWeeks).map((v) =>
      round2(Math.max(0, v))
    );
    const btResiduals = actualBacktest.map((a, i) => a - selectedEval.backtestPredictions[i]);
    const residualStd = Math.max(
      totalSum === 0 ? 0 : 0.18,
      stdDev(btResiduals)
    );

    const weeklyP10: number[] = [];
    const weeklyP50: number[] = [];
    const weeklyP90: number[] = [];
    for (let h = 0; h < horizonWeeks; h++) {
      // Scale uncertainty modestly with horizon sqrt(1 + h*0.18)
      const spread = 1.2816 * residualStd * Math.sqrt(1 + h * 0.12);
      const p50 = pointForecast[h];
      weeklyP50.push(round2(p50));
      weeklyP10.push(round2(Math.max(0, p50 - spread)));
      weeklyP90.push(round2(Math.max(p50, p50 + spread)));
    }

    const totalHorizonDemand = round2(pointForecast.reduce((s, v) => s + v, 0));
    const totalHorizonP90 = round2(
      totalHorizonDemand + 1.2816 * residualStd * Math.sqrt(Math.max(1, horizonWeeks))
    );

    // Tracking signal = sum(forecast error) / MAD for drift monitoring
    const cumErr = btResiduals.reduce((s, r) => s + r, 0);
    const mad = Math.max(0.05, mean(btResiduals.map((r) => Math.abs(r))));
    const trackingSignal = totalSum === 0 ? 0 : round2(cumErr / mad);
    const absTs = Math.abs(trackingSignal);
    const driftStatus: SeriesForecast['driftStatus'] =
      absTs >= 4.5 ? 'drift_detected' : absTs >= 3.0 ? 'watch' : 'stable';

    return {
      forecastId: `FCT-${series.partId}-${series.depotId}`,
      partId: series.partId,
      depotId: series.depotId,
      demandPattern,
      selectedModel: selectedEval.model,
      selectionRationale,
      fallbackUsed,
      modelVersion: MODEL_VERSION,
      trainingWindowWeeks: data.length - BACKTEST_WEEKS,
      backtestWindowWeeks: BACKTEST_WEEKS,
      createdAt: nowIso,
      weeklyPointForecast: pointForecast,
      weeklyP10,
      weeklyP50,
      weeklyP90,
      totalHorizonDemand,
      totalHorizonP90,
      selectedMetrics: selectedEval.metrics,
      baselineMetrics: naiveEval.metrics,
      allModelEvaluations: evaluations,
      actualBacktest,
      trackingSignal,
      driftStatus,
      daysSinceLastDemand: weeksSinceLast * 7,
      intermittencyRatio,
    };
  });
}
