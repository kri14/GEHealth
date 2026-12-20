import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  appendAudit,
  buildFreshStore,
  getStore,
  persistStore,
  recalculateNetwork,
} from './server/data/repository.js';
import {
  calculateFinancialModel,
  FINANCIAL_PRESETS,
} from './server/engines/financial.js';
import { runSimulationEngine, SCENARIO_PRESETS } from './server/engines/simulation.js';
import { FinancialAssumptions, ScenarioPresetId } from './shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

// Simple safe error wrapper
function handleRoute(
  fn: (req: Request, res: Response) => Promise<void> | void
) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = fn(req, res);
      if (result instanceof Promise) {
        result.catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

// Validation schemas
const inventoryUpdateSchema = z.object({
  partId: z.string().min(1).max(32),
  depotId: z.string().min(1).max(32),
  onHandQty: z.number().int().min(0).max(1000).optional(),
  reservedQty: z.number().int().min(0).max(1000).optional(),
  reorderPoint: z.number().int().min(0).max(500).optional(),
  safetyStock: z.number().int().min(0).max(500).optional(),
  actor: z.string().max(80).optional(),
  rationale: z.string().max(300).optional(),
});

const partUpdateSchema = z.object({
  partId: z.string().min(1).max(32),
  leadTimeDays: z.number().int().min(1).max(180).optional(),
  criticality: z.enum(['critical', 'high', 'standard']).optional(),
  unitCostUsd: z.number().min(50).max(500000).optional(),
  moq: z.number().int().min(1).max(50).optional(),
  rationale: z.string().max(300).optional(),
});

const supplierUpdateSchema = z.object({
  supplierId: z.string().min(1).max(32),
  reliabilityPct: z.number().min(20).max(100).optional(),
  defaultLeadTimeDays: z.number().int().min(1).max(180).optional(),
  monthlyCapacityUnits: z.number().int().min(1).max(500).optional(),
  rationale: z.string().max(300).optional(),
});

const repairUpdateSchema = z.object({
  partId: z.string().min(1).max(32),
  turnaroundDays: z.number().int().min(1).max(120).optional(),
  unitCostUsd: z.number().min(100).max(200000).optional(),
  yieldRate: z.number().min(0.2).max(1).optional(),
  availableCoresAtCenter: z.number().int().min(0).max(50).optional(),
});

const routeUpdateSchema = z.object({
  routeId: z.string().min(1).max(32),
  transitDays: z.number().int().min(1).max(30).optional(),
  unitTransferCostUsd: z.number().min(50).max(20000).optional(),
});

const settingsUpdateSchema = z.object({
  procurementBudgetUsd: z.number().min(0).max(5_000_000).optional(),
  planningHorizonWeeks: z.number().int().min(4).max(26).optional(),
  targetServiceLevelPct: z.number().min(80).max(99).optional(),
  emergencyFreightCostPerUnitUsd: z.number().min(100).max(25000).optional(),
});

const decisionSchema = z.object({
  recommendationId: z.string().min(1).max(80),
  decision: z.enum(['approved', 'rejected', 'pending']),
  approvedBy: z.string().min(1).max(80).default('Service Supply Planner'),
  note: z.string().max(400).optional(),
});

const signalUpdateSchema = z.object({
  equipmentId: z.string().min(1).max(32),
  alertSeverity: z.enum(['none', 'advisory', 'elevated', 'urgent']),
  alertComponentId: z.string().max(32).optional(),
  alertSummary: z.string().max(300).optional(),
});

const demandAppendSchema = z.object({
  partId: z.string().min(1).max(32),
  depotId: z.string().min(1).max(32),
  latestWeekQty: z.number().int().min(0).max(50),
});

const simulationRunSchema = z.object({
  scenarioId: z.enum([
    'normal_operations',
    'demand_surge',
    'supplier_delay',
    'depot_imbalance',
    'repair_disruption',
    'combined_disruption',
  ]),
  horizonDays: z.number().int().min(30).max(180).optional(),
  replications: z.number().int().min(10).max(100).optional(),
  randomSeed: z.number().int().min(1).max(999_999_999).optional(),
  demandMultiplier: z.number().min(0.4).max(3.0).optional(),
  supplierLeadTimeMultiplier: z.number().min(0.5).max(4.0).optional(),
  repairTurnaroundMultiplier: z.number().min(0.5).max(4.0).optional(),
  transferTransitMultiplier: z.number().min(0.5).max(3.5).optional(),
  enableStockImbalanceShock: z.boolean().optional(),
  budgetLimitUsd: z.number().min(0).max(5_000_000).optional(),
});

const financialCalcSchema = z.object({
  scenarioCase: z.enum(['low', 'base', 'high']),
  adoptionRatePct: z.number().min(0).max(100),
  annualGrossBenefitBaseUsd: z.number().min(0).max(50_000_000),
  workingCapitalReleaseBaseUsd: z.number().min(0).max(100_000_000),
  implementationInvestmentUsd: z.number().min(500_000).max(50_000_000),
  annualOperatingCostUsd: z.number().min(100_000).max(20_000_000),
  discountRatePct: z.number().min(1).max(25),
  forecastImprovementFactor: z.number().min(0.3).max(2.0),
  emergencyFreightReductionPct: z.number().min(0).max(70),
  inventoryReductionPct: z.number().min(0).max(40),
  hospitalScannerHoursPerYear: z.number().min(0).max(100_000),
  provenanceLabel: z.string().max(120).optional(),
});

// ==================== API ROUTES ====================

app.get(
  '/api/health',
  handleRoute((_req, res) => {
    res.json({ ok: true, service: 'PARTS+ Decision Intelligence API' });
  })
);

app.get(
  '/api/bootstrap',
  handleRoute((_req, res) => {
    const store = getStore();
    const financialDefault = calculateFinancialModel(FINANCIAL_PRESETS.base);
    res.json({ store, financialDefault });
  })
);

app.get(
  '/api/scenarios/presets',
  handleRoute((_req, res) => {
    res.json({ presets: SCENARIO_PRESETS });
  })
);

app.get(
  '/api/financial/presets',
  handleRoute((_req, res) => {
    res.json({ presets: FINANCIAL_PRESETS });
  })
);

app.post(
  '/api/financial/calculate',
  handleRoute((req, res) => {
    const parsed = financialCalcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid financial assumptions', details: parsed.error.flatten() });
      return;
    }
    const assumptions: FinancialAssumptions = {
      ...parsed.data,
      provenanceLabel: parsed.data.provenanceLabel ?? 'User-adjusted scenario [A]/[C]',
    };
    res.json(calculateFinancialModel(assumptions));
  })
);

app.patch(
  '/api/inventory',
  handleRoute((req, res) => {
    const parsed = inventoryUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid inventory update', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const { partId, depotId, onHandQty, reservedQty, reorderPoint, safetyStock, actor, rationale } = parsed.data;
    const partExists = store.parts.some((p) => p.id === partId);
    const depotExists = store.depots.some((d) => d.id === depotId);
    if (!partExists || !depotExists) {
      res.status(404).json({ error: 'Invalid part or depot reference.' });
      return;
    }
    const inv = store.inventory.find((i) => i.partId === partId && i.depotId === depotId);
    if (!inv) {
      res.status(404).json({ error: 'Inventory record not found.' });
      return;
    }

    const prev = `onHand=${inv.onHandQty}, reserved=${inv.reservedQty}, ROP=${inv.reorderPoint}, safety=${inv.safetyStock}`;
    if (onHandQty !== undefined) inv.onHandQty = onHandQty;
    if (reservedQty !== undefined) inv.reservedQty = Math.min(reservedQty, inv.onHandQty);
    if (reorderPoint !== undefined) inv.reorderPoint = reorderPoint;
    if (safetyStock !== undefined) inv.safetyStock = safetyStock;
    inv.lastUpdated = new Date().toISOString();
    inv.provenance = 'user_supplied';
    const next = `onHand=${inv.onHandQty}, reserved=${inv.reservedQty}, ROP=${inv.reorderPoint}, safety=${inv.safetyStock}`;

    appendAudit(store, {
      actor: actor ?? 'Service Supply Planner',
      category: 'inventory_edit',
      entityRef: `${partId} @ ${depotId}`,
      summary: `Updated depot inventory parameters for ${partId} at ${depotId}.`,
      previousValue: prev,
      newValue: next,
      rationale: rationale ?? 'Manual planner adjustment in Inventory Workbench.',
    });

    recalculateNetwork(store, false, `Recalculated after inventory edit on ${partId} @ ${depotId}`);
    res.json({
      store,
      recalculated: {
        forecastsUpdated: false,
        optimizationStatus: store.latestOptimization.status,
        recommendationsCount: store.recommendations.length,
      },
    });
  })
);

app.patch(
  '/api/parts',
  handleRoute((req, res) => {
    const parsed = partUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid part update', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const part = store.parts.find((p) => p.id === parsed.data.partId);
    if (!part) {
      res.status(404).json({ error: 'Invalid part reference.' });
      return;
    }
    const prev = `leadTime=${part.leadTimeDays}d, crit=${part.criticality}, cost=$${part.unitCostUsd}, MOQ=${part.moq}`;
    if (parsed.data.leadTimeDays !== undefined) part.leadTimeDays = parsed.data.leadTimeDays;
    if (parsed.data.criticality !== undefined) part.criticality = parsed.data.criticality;
    if (parsed.data.unitCostUsd !== undefined) part.unitCostUsd = parsed.data.unitCostUsd;
    if (parsed.data.moq !== undefined) part.moq = parsed.data.moq;
    part.provenance = 'user_supplied';
    const next = `leadTime=${part.leadTimeDays}d, crit=${part.criticality}, cost=$${part.unitCostUsd}, MOQ=${part.moq}`;

    appendAudit(store, {
      actor: 'Service Supply Planner',
      category: 'part_edit',
      entityRef: part.sku,
      summary: `Updated master parameters for ${part.sku}.`,
      previousValue: prev,
      newValue: next,
      rationale: parsed.data.rationale ?? 'Planner updated part lead-time or criticality assumption.',
    });

    recalculateNetwork(store, false, `Recalculated after part parameter update on ${part.sku}`);
    res.json({
      store,
      recalculated: {
        forecastsUpdated: false,
        optimizationStatus: store.latestOptimization.status,
        recommendationsCount: store.recommendations.length,
      },
    });
  })
);

app.patch(
  '/api/suppliers',
  handleRoute((req, res) => {
    const parsed = supplierUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid supplier update', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const supplier = store.suppliers.find((s) => s.id === parsed.data.supplierId);
    if (!supplier) {
      res.status(404).json({ error: 'Invalid supplier reference.' });
      return;
    }
    const prev = `reliability=${supplier.reliabilityPct}%, lead=${supplier.defaultLeadTimeDays}d, cap=${supplier.monthlyCapacityUnits}/mo`;
    if (parsed.data.reliabilityPct !== undefined) supplier.reliabilityPct = parsed.data.reliabilityPct;
    if (parsed.data.defaultLeadTimeDays !== undefined) {
      supplier.defaultLeadTimeDays = parsed.data.defaultLeadTimeDays;
    }
    if (parsed.data.monthlyCapacityUnits !== undefined) {
      supplier.monthlyCapacityUnits = parsed.data.monthlyCapacityUnits;
    }
    supplier.provenance = 'user_supplied';
    const next = `reliability=${supplier.reliabilityPct}%, lead=${supplier.defaultLeadTimeDays}d, cap=${supplier.monthlyCapacityUnits}/mo`;

    appendAudit(store, {
      actor: 'Service Supply Planner',
      category: 'supplier_edit',
      entityRef: supplier.id,
      summary: `Updated supplier constraints for ${supplier.name}.`,
      previousValue: prev,
      newValue: next,
      rationale: parsed.data.rationale ?? 'Supplier reliability/capacity update.',
    });

    recalculateNetwork(store, false, `Recalculated after supplier update on ${supplier.id}`);
    res.json({
      store,
      recalculated: {
        forecastsUpdated: false,
        optimizationStatus: store.latestOptimization.status,
        recommendationsCount: store.recommendations.length,
      },
    });
  })
);

app.patch(
  '/api/repair',
  handleRoute((req, res) => {
    const parsed = repairUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid repair option update', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const rep = store.repairOptions.find((r) => r.partId === parsed.data.partId);
    if (!rep || !rep.eligible) {
      res.status(404).json({ error: 'Part is not eligible for repair/refurbishment.' });
      return;
    }
    const prev = `turnaround=${rep.turnaroundDays}d, cost=$${rep.unitCostUsd}, yield=${Math.round(rep.yieldRate * 100)}%, cores=${rep.availableCoresAtCenter}`;
    if (parsed.data.turnaroundDays !== undefined) rep.turnaroundDays = parsed.data.turnaroundDays;
    if (parsed.data.unitCostUsd !== undefined) rep.unitCostUsd = parsed.data.unitCostUsd;
    if (parsed.data.yieldRate !== undefined) rep.yieldRate = parsed.data.yieldRate;
    if (parsed.data.availableCoresAtCenter !== undefined) {
      rep.availableCoresAtCenter = parsed.data.availableCoresAtCenter;
    }
    rep.provenance = 'user_supplied';
    const next = `turnaround=${rep.turnaroundDays}d, cost=$${rep.unitCostUsd}, yield=${Math.round(rep.yieldRate * 100)}%, cores=${rep.availableCoresAtCenter}`;

    appendAudit(store, {
      actor: 'Repair Center Lead',
      category: 'repair_edit',
      entityRef: rep.partId,
      summary: `Updated repair/refurb parameters for ${rep.partId}.`,
      previousValue: prev,
      newValue: next,
    });

    recalculateNetwork(store, false, `Recalculated after repair update on ${rep.partId}`);
    res.json({ store });
  })
);

app.patch(
  '/api/routes',
  handleRoute((req, res) => {
    const parsed = routeUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid transfer route update', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const route = store.transferRoutes.find((r) => r.id === parsed.data.routeId);
    if (!route) {
      res.status(404).json({ error: 'Transfer route not found.' });
      return;
    }
    const prev = `transit=${route.transitDays}d, cost=$${route.unitTransferCostUsd}`;
    if (parsed.data.transitDays !== undefined) route.transitDays = parsed.data.transitDays;
    if (parsed.data.unitTransferCostUsd !== undefined) {
      route.unitTransferCostUsd = parsed.data.unitTransferCostUsd;
    }
    route.provenance = 'user_supplied';

    appendAudit(store, {
      actor: 'Logistics Planner',
      category: 'route_edit',
      entityRef: route.id,
      summary: `Updated transfer route ${route.fromDepotId} -> ${route.toDepotId}.`,
      previousValue: prev,
      newValue: `transit=${route.transitDays}d, cost=$${route.unitTransferCostUsd}`,
    });

    recalculateNetwork(store, false, `Recalculated after transfer route update ${route.id}`);
    res.json({ store });
  })
);

app.patch(
  '/api/settings',
  handleRoute((req, res) => {
    const parsed = settingsUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid planning settings', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const prev = `budget=$${store.settings.procurementBudgetUsd}, horizon=${store.settings.planningHorizonWeeks}w, svc=${store.settings.targetServiceLevelPct}%`;
    const horizonChanged =
      parsed.data.planningHorizonWeeks !== undefined &&
      parsed.data.planningHorizonWeeks !== store.settings.planningHorizonWeeks;

    if (parsed.data.procurementBudgetUsd !== undefined) {
      store.settings.procurementBudgetUsd = parsed.data.procurementBudgetUsd;
    }
    if (parsed.data.planningHorizonWeeks !== undefined) {
      store.settings.planningHorizonWeeks = parsed.data.planningHorizonWeeks;
    }
    if (parsed.data.targetServiceLevelPct !== undefined) {
      store.settings.targetServiceLevelPct = parsed.data.targetServiceLevelPct;
    }
    if (parsed.data.emergencyFreightCostPerUnitUsd !== undefined) {
      store.settings.emergencyFreightCostPerUnitUsd = parsed.data.emergencyFreightCostPerUnitUsd;
    }
    store.settings.lastModified = new Date().toISOString();

    appendAudit(store, {
      actor: 'Service Supply Planner',
      category: 'settings_edit',
      entityRef: 'POLICY',
      summary: 'Updated network planning settings.',
      previousValue: prev,
      newValue: `budget=$${store.settings.procurementBudgetUsd}, horizon=${store.settings.planningHorizonWeeks}w, svc=${store.settings.targetServiceLevelPct}%`,
    });

    recalculateNetwork(
      store,
      horizonChanged,
      'Recalculated optimization after planning policy update'
    );
    res.json({ store });
  })
);

app.patch(
  '/api/equipment/signal',
  handleRoute((req, res) => {
    const parsed = signalUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid signal update', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const unit = store.equipmentUnits.find((u) => u.id === parsed.data.equipmentId);
    if (!unit) {
      res.status(404).json({ error: 'Equipment unit not found.' });
      return;
    }
    const prev = `status=${unit.serviceStatus}, severity=${unit.alertSeverity ?? 'none'}, comp=${unit.alertComponentId ?? 'none'}`;
    unit.alertSeverity = parsed.data.alertSeverity;
    unit.serviceStatus =
      parsed.data.alertSeverity === 'urgent'
        ? 'degraded'
        : parsed.data.alertSeverity === 'none'
          ? 'operational'
          : 'watch_alert';
    if (parsed.data.alertSeverity === 'none') {
      unit.alertComponentId = undefined;
      unit.alertSummary = undefined;
    } else {
      unit.alertComponentId = parsed.data.alertComponentId ?? unit.alertComponentId ?? 'CMP-TUBE';
      unit.alertSummary =
        parsed.data.alertSummary ??
        `Simulated OnWatch signal (${parsed.data.alertSeverity}) flagged for planner review.`;
    }
    unit.provenance = 'user_supplied';

    appendAudit(store, {
      actor: 'OnWatch Signal Feed (Simulated)',
      category: 'signal_update',
      entityRef: unit.id,
      summary: `Equipment signal updated to ${unit.alertSeverity} on ${unit.id}.`,
      previousValue: prev,
      newValue: `status=${unit.serviceStatus}, severity=${unit.alertSeverity}, comp=${unit.alertComponentId ?? 'none'}`,
    });

    recalculateNetwork(store, false, `Recalculated after simulated equipment signal on ${unit.id}`);
    res.json({ store });
  })
);

app.post(
  '/api/demand/append',
  handleRoute((req, res) => {
    const parsed = demandAppendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid demand observation', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const series = store.weeklyDemand.find(
      (w) => w.partId === parsed.data.partId && w.depotId === parsed.data.depotId
    );
    if (!series) {
      res.status(404).json({ error: 'Demand series not found for part/depot.' });
      return;
    }
    const prevLatest = series.weeks[series.weeks.length - 1];
    series.weeks[series.weeks.length - 1] = parsed.data.latestWeekQty;
    series.provenance = 'user_supplied';

    appendAudit(store, {
      actor: 'Service Supply Planner',
      category: 'inventory_edit',
      entityRef: `${parsed.data.partId} @ ${parsed.data.depotId}`,
      summary: `Updated latest weekly consumption observation to ${parsed.data.latestWeekQty} unit(s).`,
      previousValue: String(prevLatest),
      newValue: String(parsed.data.latestWeekQty),
      rationale: 'Triggers full forecasting backtest & optimization rerun.',
    });

    recalculateNetwork(store, true, `Forecasts & optimization rerun after demand observation update`);
    res.json({ store });
  })
);

app.post(
  '/api/optimize',
  handleRoute((_req, res) => {
    const store = getStore();
    recalculateNetwork(store, true, 'Manual full forecast & optimization rerun');
    res.json({ store });
  })
);

app.post(
  '/api/recommendations/decision',
  handleRoute((req, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid decision payload', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const rec = store.recommendations.find((r) => r.id === parsed.data.recommendationId);
    if (!rec) {
      res.status(404).json({ error: 'Recommendation not found.' });
      return;
    }
    const prev = rec.approvalStatus;
    rec.approvalStatus = parsed.data.decision;
    rec.approvedBy = parsed.data.approvedBy;
    rec.approvalNote = parsed.data.note;
    rec.approvedAt = new Date().toISOString();

    appendAudit(store, {
      actor: parsed.data.approvedBy,
      category: 'recommendation_decision',
      entityRef: `${rec.partId} @ ${rec.depotId} (${rec.action})`,
      summary: `Recommendation ${rec.id} marked ${parsed.data.decision.toUpperCase()} (planning review only — no external ERP order executed).`,
      previousValue: prev,
      newValue: parsed.data.decision,
      rationale: parsed.data.note,
    });

    persistStore(store);
    res.json({ store });
  })
);

app.post(
  '/api/simulations/run',
  handleRoute((req, res) => {
    const parsed = simulationRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid simulation parameters', details: parsed.error.flatten() });
      return;
    }
    const store = getStore();
    const preset = SCENARIO_PRESETS[parsed.data.scenarioId as ScenarioPresetId];
    const config = {
      ...preset,
      horizonDays: parsed.data.horizonDays ?? preset.horizonDays,
      replications: parsed.data.replications ?? preset.replications,
      randomSeed: parsed.data.randomSeed ?? preset.randomSeed,
      demandMultiplier: parsed.data.demandMultiplier ?? preset.demandMultiplier,
      supplierLeadTimeMultiplier:
        parsed.data.supplierLeadTimeMultiplier ?? preset.supplierLeadTimeMultiplier,
      repairTurnaroundMultiplier:
        parsed.data.repairTurnaroundMultiplier ?? preset.repairTurnaroundMultiplier,
      transferTransitMultiplier:
        parsed.data.transferTransitMultiplier ?? preset.transferTransitMultiplier,
      enableStockImbalanceShock:
        parsed.data.enableStockImbalanceShock ?? preset.enableStockImbalanceShock,
      budgetLimitUsd: parsed.data.budgetLimitUsd ?? store.settings.procurementBudgetUsd,
    };

    const result = runSimulationEngine(store, config);
    store.latestSimulation = result;
    store.simulationHistory.unshift(result);
    if (store.simulationHistory.length > 12) {
      store.simulationHistory = store.simulationHistory.slice(0, 12);
    }

    appendAudit(store, {
      actor: 'Service Supply Planner',
      category: 'simulation_run',
      entityRef: result.simulationId,
      summary: `Ran "${config.scenarioName}" (${config.replications} runs, ${config.horizonDays}d, seed ${config.randomSeed}). Mean cost delta: $${Math.round(result.deltas.totalCostSavingsUsd).toLocaleString()}.`,
      rationale: result.driverExplanation,
    });

    persistStore(store);
    res.json({ result, store });
  })
);

app.post(
  '/api/reset',
  handleRoute((_req, res) => {
    const fresh = buildFreshStore();
    const financialDefault = calculateFinancialModel(FINANCIAL_PRESETS.base);
    res.json({ store: fresh, financialDefault });
  })
);

// Global error handler (no stack traces leaked)
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('API Error:', err.message);
  res.status(500).json({ error: 'An unexpected server error occurred while processing the request.' });
});

async function startServer() {
  // Pre-seed store on boot
  getStore();

  const port = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`PARTS+ server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PARTS+ server:', err);
  process.exit(1);
});
