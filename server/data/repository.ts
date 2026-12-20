import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  AuditRecord,
  CanonicalStore,
  SimulationConfig,
} from '../../shared/types.js';
import { createSeedBaseData } from './seed.js';
import { runForecastingEngine } from '../engines/forecasting.js';
import { runOptimizationEngine } from '../engines/optimization.js';
import { runSimulationEngine, SCENARIO_PRESETS } from '../engines/simulation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_PATH = path.resolve(__dirname, 'store.json');

let memoryStore: CanonicalStore | null = null;

function appendAudit(store: CanonicalStore, entry: Omit<AuditRecord, 'id' | 'timestamp'>): void {
  const rec: AuditRecord = {
    id: `AUD-${(store.auditLog.length + 1).toString().padStart(4, '0')}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  store.auditLog.unshift(rec);
  if (store.auditLog.length > 250) {
    store.auditLog = store.auditLog.slice(0, 250);
  }
}

export function buildFreshStore(): CanonicalStore {
  const base = createSeedBaseData();
  const forecasts = runForecastingEngine(
    base.weeklyDemand,
    base.parts,
    base.settings.planningHorizonWeeks
  );
  const { run: latestOptimization, recommendations } = runOptimizationEngine({
    ...base,
    forecasts,
    recommendations: [],
  });
  const defaultSimConfig: SimulationConfig = {
    ...SCENARIO_PRESETS.normal_operations,
    budgetLimitUsd: base.settings.procurementBudgetUsd,
  };
  const latestSimulation = runSimulationEngine(
    {
      ...base,
      forecasts,
      recommendations,
    },
    defaultSimConfig
  );

  const store: CanonicalStore = {
    ...base,
    forecasts,
    latestOptimization,
    recommendations,
    latestSimulation,
    simulationHistory: [latestSimulation],
  };

  persistStore(store);
  return store;
}

export function persistStore(store: CanonicalStore): void {
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist store.json:', err);
  }
  memoryStore = store;
}

export function getStore(): CanonicalStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as CanonicalStore;
      if (parsed && parsed.version === '1.0.0' && Array.isArray(parsed.parts)) {
        memoryStore = parsed;
        return memoryStore;
      }
    }
  } catch (err) {
    console.warn('Could not read existing store.json; regenerating seed:', err);
  }
  return buildFreshStore();
}

export function recalculateNetwork(
  store: CanonicalStore,
  rerunForecasts: boolean,
  auditReason?: string
): void {
  if (rerunForecasts) {
    store.forecasts = runForecastingEngine(
      store.weeklyDemand,
      store.parts,
      store.settings.planningHorizonWeeks
    );
  }
  const { run, recommendations } = runOptimizationEngine(store);
  store.latestOptimization = run;
  store.recommendations = recommendations;

  if (auditReason) {
    appendAudit(store, {
      actor: 'PARTS+ Engine',
      category: 'optimization_run',
      entityRef: run.runId,
      summary: `${auditReason} — Solver status: ${run.status}, ${run.recommendationsCount} recommendation(s), budget used $${Math.round(run.budgetUsedUsd).toLocaleString()} / $${Math.round(run.budgetLimitUsd).toLocaleString()}.`,
      rationale: run.infeasibilityReason ?? 'All binding constraints respected.',
    });
  }
  persistStore(store);
}

export { appendAudit };
