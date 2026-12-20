import {
  CanonicalStore,
  PartSimulationDelta,
  PolicySimulationOutcome,
  ScenarioPresetId,
  SimulationConfig,
  SimulationResult,
  UncertaintyBand,
} from '../../shared/types.js';
import {
  createRng,
  mean,
  quantile,
  round1,
  round2,
  samplePoisson,
  samplePositiveMultiplier,
} from '../utils/prng.js';

export const SCENARIO_PRESETS: Record<ScenarioPresetId, Omit<SimulationConfig, 'budgetLimitUsd'>> = {
  normal_operations: {
    scenarioId: 'normal_operations',
    scenarioName: 'Normal Operations',
    description: 'Baseline demand rates, nominal supplier lead times, and standard repair turnaround.',
    horizonDays: 90,
    replications: 30,
    randomSeed: 20261219,
    demandMultiplier: 1.0,
    supplierLeadTimeMultiplier: 1.0,
    repairTurnaroundMultiplier: 1.0,
    transferTransitMultiplier: 1.0,
    enableStockImbalanceShock: false,
  },
  demand_surge: {
    scenarioId: 'demand_surge',
    scenarioName: 'Demand Surge (+45%)',
    description: 'Elevated hospital CT utilization drives sudden component replacement spikes across all depots.',
    horizonDays: 90,
    replications: 30,
    randomSeed: 20261220,
    demandMultiplier: 1.45,
    supplierLeadTimeMultiplier: 1.15,
    repairTurnaroundMultiplier: 1.1,
    transferTransitMultiplier: 1.0,
    enableStockImbalanceShock: false,
  },
  supplier_delay: {
    scenarioId: 'supplier_delay',
    scenarioName: 'Supplier Delay (2.2× Lead Time)',
    description: 'Tier-1 customs and component allocation bottlenecks more than double replenishment lead times.',
    horizonDays: 90,
    replications: 30,
    randomSeed: 20261221,
    demandMultiplier: 1.0,
    supplierLeadTimeMultiplier: 2.2,
    repairTurnaroundMultiplier: 1.05,
    transferTransitMultiplier: 1.1,
    enableStockImbalanceShock: false,
  },
  depot_imbalance: {
    scenarioId: 'depot_imbalance',
    scenarioName: 'Depot Stock Imbalance',
    description: 'Simulates sudden concentration of demand in Northeast while inventory sits idle in Southwest/Europe.',
    horizonDays: 90,
    replications: 30,
    randomSeed: 20261222,
    demandMultiplier: 1.15,
    supplierLeadTimeMultiplier: 1.1,
    repairTurnaroundMultiplier: 1.0,
    transferTransitMultiplier: 1.0,
    enableStockImbalanceShock: true,
  },
  repair_disruption: {
    scenarioId: 'repair_disruption',
    scenarioName: 'Repair Turnaround Disruption (2.5×)',
    description: 'Repair center backlog extends GoldSeal refurbishment & board repair lead times 2.5×.',
    horizonDays: 90,
    replications: 30,
    randomSeed: 20261223,
    demandMultiplier: 1.05,
    supplierLeadTimeMultiplier: 1.0,
    repairTurnaroundMultiplier: 2.5,
    transferTransitMultiplier: 1.0,
    enableStockImbalanceShock: false,
  },
  combined_disruption: {
    scenarioId: 'combined_disruption',
    scenarioName: 'Combined Supply & Demand Disruption',
    description: 'Compound stress test: +35% demand, 1.8× supplier delay, 1.9× repair cycle, and 1.3× freight transit.',
    horizonDays: 90,
    replications: 30,
    randomSeed: 20261224,
    demandMultiplier: 1.35,
    supplierLeadTimeMultiplier: 1.8,
    repairTurnaroundMultiplier: 1.9,
    transferTransitMultiplier: 1.3,
    enableStockImbalanceShock: true,
  },
};

function makeBand(values: number[], decimals = 1): UncertaintyBand {
  const f = decimals === 2 ? round2 : round1;
  return {
    p10: f(quantile(values, 0.1)),
    p50: f(quantile(values, 0.5)),
    p90: f(quantile(values, 0.9)),
    mean: f(mean(values)),
  };
}

interface PendingReceipt {
  day: number;
  partId: string;
  depotId: string;
  qty: number;
}

interface ReplicationMetrics {
  totalDemands: number;
  fulfilledImmediately: number;
  stockouts: number;
  waitHoursSum: number;
  emergencyShipments: number;
  repeatVisits: number;
  downtimeHours: number;
  holdingCost: number;
  procurementCost: number;
  transferCost: number;
  repairCost: number;
  emergencyFreightCost: number;
  totalCost: number;
  partDemands: Record<string, number>;
  partImmediate: Record<string, number>;
  partCost: Record<string, number>;
}

/**
 * Reproducible Discrete-Event Monte Carlo Simulation.
 * Compares Baseline (local ROP only) vs PARTS+ (network-optimized lateral transfers + repair staging)
 * using IDENTICAL common random demand & lead-time shocks for fair apples-to-apples comparison.
 */
export function runSimulationEngine(
  store: Pick<
    CanonicalStore,
    | 'depots'
    | 'hospitals'
    | 'equipmentUnits'
    | 'parts'
    | 'inventory'
    | 'suppliers'
    | 'transferRoutes'
    | 'repairOptions'
    | 'forecasts'
    | 'recommendations'
    | 'settings'
  >,
  config: SimulationConfig
): SimulationResult {
  const horizonDays = Math.max(30, Math.min(180, Math.round(config.horizonDays)));
  const replications = Math.max(10, Math.min(100, Math.round(config.replications)));
  const horizonYears = horizonDays / 365;

  // Build static inventory valuation snapshot
  const inventoryValueUsd = round2(
    store.inventory.reduce((sum, inv) => {
      const part = store.parts.find((p) => p.id === inv.partId);
      return sum + (part ? inv.onHandQty * part.unitCostUsd : 0);
    }, 0)
  );

  // Build lookup of compatible equipment counts per (partId, depotId)
  const compatMap = new Map<string, number>();
  for (const part of store.parts) {
    for (const depot of store.depots) {
      const depotHospitals = store.hospitals
        .filter((h) => h.servingDepotId === depot.id)
        .map((h) => h.id);
      const count = store.equipmentUnits.filter(
        (u) => depotHospitals.includes(u.hospitalId) && part.compatibleModelIds.includes(u.modelId)
      ).length;
      compatMap.set(`${part.id}:${depot.id}`, count);
    }
  }

  // Build daily expected demand rates strictly from current forecast engine output
  const dailyRateMap = new Map<string, number>();
  for (const fct of store.forecasts) {
    const compat = compatMap.get(`${fct.partId}:${fct.depotId}`) ?? 0;
    if (compat === 0) {
      dailyRateMap.set(`${fct.partId}:${fct.depotId}`, 0);
      continue;
    }
    let rate = fct.totalHorizonDemand / Math.max(1, store.settings.planningHorizonWeeks * 7);
    if (config.enableStockImbalanceShock && fct.depotId === 'DEP-NE') {
      rate *= 1.55;
    }
    dailyRateMap.set(`${fct.partId}:${fct.depotId}`, Math.max(0, rate * config.demandMultiplier));
  }

  function simulatePolicy(isOptimized: boolean, seed: number): ReplicationMetrics {
    const rng = createRng(seed);
    const stock = new Map<string, number>();
    const rop = new Map<string, number>();
    const onOrder = new Map<string, number>();
    const receipts: PendingReceipt[] = [];

    for (const inv of store.inventory) {
      const avail = Math.max(0, inv.onHandQty - inv.reservedQty);
      const key = `${inv.partId}:${inv.depotId}`;
      stock.set(key, avail);
      rop.set(key, inv.reorderPoint);
      onOrder.set(key, inv.inTransitQty);
    }

    // Apply PARTS+ planned transfer/refurb pre-positioning at day 0..turnaround
    // only for approved or pending non-rejected recommendations
    if (isOptimized) {
      for (const rec of store.recommendations) {
        if (rec.approvalStatus === 'rejected') continue;
        if (rec.action === 'transfer' && rec.sourceDepotId) {
          const srcKey = `${rec.partId}:${rec.sourceDepotId}`;
          const srcAvail = stock.get(srcKey) ?? 0;
          const xfer = Math.min(srcAvail, rec.quantity);
          if (xfer > 0) {
            stock.set(srcKey, srcAvail - xfer);
            const route = store.transferRoutes.find(
              (r) => r.fromDepotId === rec.sourceDepotId && r.toDepotId === rec.depotId
            );
            const transit = Math.max(
              1,
              Math.round((route?.transitDays ?? 3) * config.transferTransitMultiplier)
            );
            receipts.push({ day: transit, partId: rec.partId, depotId: rec.depotId, qty: xfer });
          }
        } else if (rec.action === 'repair' || rec.action === 'refurbish') {
          const repair = store.repairOptions.find((r) => r.partId === rec.partId);
          if (repair?.eligible) {
            const usable = Math.max(1, Math.round(rec.quantity * repair.yieldRate));
            const eta = Math.max(
              2,
              Math.round(repair.turnaroundDays * config.repairTurnaroundMultiplier)
            );
            receipts.push({ day: eta, partId: rec.partId, depotId: rec.depotId, qty: usable });
          }
        }
      }
    }

    let totalDemands = 0;
    let fulfilledImmediately = 0;
    let stockouts = 0;
    let waitHoursSum = 0;
    let emergencyShipments = 0;
    let repeatVisits = 0;
    let downtimeHours = 0;
    let procurementCost = 0;
    let transferCost = 0;
    let repairCost = 0;
    let emergencyFreightCost = 0;
    let holdingAcc = 0;

    const partDemands: Record<string, number> = {};
    const partImmediate: Record<string, number> = {};
    const partCost: Record<string, number> = {};
    for (const p of store.parts) {
      partDemands[p.id] = 0;
      partImmediate[p.id] = 0;
      partCost[p.id] = 0;
    }

    for (let day = 1; day <= horizonDays; day++) {
      // 1. Process incoming receipts
      for (let i = receipts.length - 1; i >= 0; i--) {
        if (receipts[i].day <= day) {
          const r = receipts[i];
          const k = `${r.partId}:${r.depotId}`;
          stock.set(k, (stock.get(k) ?? 0) + r.qty);
          onOrder.set(k, Math.max(0, (onOrder.get(k) ?? 0) - r.qty));
          receipts.splice(i, 1);
        }
      }

      // 2. Process daily stochastic service-part demand events
      for (const part of store.parts) {
        const supplier = store.suppliers.find((s) => s.id === part.supplierId)!;
        const repair = store.repairOptions.find((r) => r.partId === part.id);
        const dailyHoldCost = (part.unitCostUsd * part.holdingCostAnnualRate * horizonYears) / horizonDays;

        for (const depot of store.depots) {
          const key = `${part.id}:${depot.id}`;
          const rate = dailyRateMap.get(key) ?? 0;
          const avail = stock.get(key) ?? 0;
          holdingAcc += avail * dailyHoldCost;
          partCost[part.id] += avail * dailyHoldCost;

          if (rate <= 0) continue;
          const demandQty = samplePoisson(rate, rng);
          if (demandQty <= 0) continue;

          totalDemands += demandQty;
          partDemands[part.id] += demandQty;

          const currentAvail = stock.get(key) ?? 0;
          if (currentAvail >= demandQty) {
            stock.set(key, currentAvail - demandQty);
            fulfilledImmediately += demandQty;
            partImmediate[part.id] += demandQty;
            waitHoursSum += demandQty * 3.5; // Normal local dispatch time
          } else {
            // Partial immediate fill
            const imm = currentAvail;
            stock.set(key, 0);
            fulfilledImmediately += imm;
            partImmediate[part.id] += imm;
            waitHoursSum += imm * 3.5;

            let shortfall = demandQty - imm;
            stockouts += shortfall;

            // Under PARTS+ policy: evaluate eligible lateral transfer from compatible excess depots first!
            if (isOptimized && shortfall > 0) {
              const routes = store.transferRoutes
                .filter((r) => r.toDepotId === depot.id)
                .sort((a, b) => a.transitDays - b.transitDays);
              for (const rt of routes) {
                if (shortfall <= 0) break;
                const altKey = `${part.id}:${rt.fromDepotId}`;
                const altStock = stock.get(altKey) ?? 0;
                const keepLocalMin = Math.max(0, (rop.get(altKey) ?? 0) - 1);
                const transferable = Math.max(0, altStock - keepLocalMin);
                if (transferable > 0) {
                  const take = Math.min(shortfall, transferable);
                  stock.set(altKey, altStock - take);
                  shortfall -= take;
                  const transitDays =
                    rt.transitDays *
                    config.transferTransitMultiplier *
                    samplePositiveMultiplier(1, 0.15, rng);
                  const waitH = transitDays * 18;
                  waitHoursSum += take * waitH;
                  downtimeHours += take * Math.min(part.hospitalDowntimeHoursPerStockout, waitH * 0.65);
                  const tCost = take * rt.unitTransferCostUsd * (shortfall > 0 ? rt.emergencyFreightMultiplier * 0.6 : 1);
                  transferCost += tCost;
                  partCost[part.id] += tCost;
                }
              }
            }

            // Any remaining shortfall triggers emergency shipment / repeat visit
            if (shortfall > 0) {
              emergencyShipments += shortfall;
              repeatVisits += shortfall;
              const ltMult = samplePositiveMultiplier(
                config.supplierLeadTimeMultiplier,
                0.28 + (100 - supplier.reliabilityPct) / 140,
                rng
              );
              const expediteWaitHours = Math.max(
                18,
                part.leadTimeDays * 0.35 * ltMult * 24
              );
              waitHoursSum += shortfall * expediteWaitHours;
              downtimeHours +=
                shortfall *
                Math.min(part.hospitalDowntimeHoursPerStockout * 1.35, expediteWaitHours * 0.72);
              const eFreight =
                shortfall *
                store.settings.emergencyFreightCostPerUnitUsd *
                (config.demandMultiplier > 1.2 ? 1.15 : 1.0);
              const rvCost = shortfall * store.settings.repeatVisitCostUsd;
              emergencyFreightCost += eFreight;
              procurementCost += rvCost; // Operational repeat-visit service cost
              partCost[part.id] += eFreight + rvCost;
            }
          }

          // 3. Replenishment check (Reorder Point)
          const postAvail = stock.get(key) ?? 0;
          const pending = onOrder.get(key) ?? 0;
          const targetRop = rop.get(key) ?? 1;
          if (postAvail + pending <= targetRop) {
            const orderQty = Math.max(part.moq, targetRop + 1 - (postAvail + pending));
            const useRepair =
              isOptimized &&
              repair?.eligible &&
              repair.unitCostUsd / Math.max(0.5, repair.yieldRate) < part.unitCostUsd * 0.9;

            if (useRepair && repair) {
              const rCost = orderQty * repair.unitCostUsd;
              repairCost += rCost;
              partCost[part.id] += rCost;
              const rDays = Math.max(
                3,
                Math.round(
                  repair.turnaroundDays *
                    config.repairTurnaroundMultiplier *
                    samplePositiveMultiplier(1, 0.22, rng)
                )
              );
              onOrder.set(key, pending + orderQty);
              receipts.push({
                day: day + rDays,
                partId: part.id,
                depotId: depot.id,
                qty: Math.max(1, Math.round(orderQty * repair.yieldRate)),
              });
            } else {
              const pCost = orderQty * part.unitCostUsd;
              procurementCost += pCost;
              partCost[part.id] += pCost;
              const sDays = Math.max(
                3,
                Math.round(
                  part.leadTimeDays *
                    config.supplierLeadTimeMultiplier *
                    samplePositiveMultiplier(1, 0.25 + (100 - supplier.reliabilityPct) / 160, rng)
                )
              );
              onOrder.set(key, pending + orderQty);
              receipts.push({
                day: day + sDays,
                partId: part.id,
                depotId: depot.id,
                qty: orderQty,
              });
            }
          }
        }
      }
    }

    const totalCost =
      holdingAcc + procurementCost + transferCost + repairCost + emergencyFreightCost;

    return {
      totalDemands,
      fulfilledImmediately,
      stockouts,
      waitHoursSum,
      emergencyShipments,
      repeatVisits,
      downtimeHours,
      holdingCost: holdingAcc,
      procurementCost,
      transferCost,
      repairCost,
      emergencyFreightCost,
      totalCost,
      partDemands,
      partImmediate,
      partCost,
    };
  }

  const baseRuns: ReplicationMetrics[] = [];
  const optRuns: ReplicationMetrics[] = [];

  for (let r = 0; r < replications; r++) {
    // Identical seed per replication guarantees paired common random numbers!
    const repSeed = config.randomSeed + r * 7919;
    baseRuns.push(simulatePolicy(false, repSeed));
    optRuns.push(simulatePolicy(true, repSeed));
  }

  const toOutcome = (
    policyName: PolicySimulationOutcome['policyName'],
    runs: ReplicationMetrics[]
  ): PolicySimulationOutcome => ({
    policyName,
    fillRatePct: makeBand(
      runs.map((r) => (r.totalDemands > 0 ? (r.fulfilledImmediately / r.totalDemands) * 100 : 100)),
      1
    ),
    stockoutEvents: makeBand(runs.map((r) => r.stockouts), 1),
    avgTimeToAvailabilityHours: makeBand(
      runs.map((r) => (r.totalDemands > 0 ? r.waitHoursSum / r.totalDemands : 0)),
      1
    ),
    emergencyShipments: makeBand(runs.map((r) => r.emergencyShipments), 1),
    hospitalDowntimeHours: makeBand(runs.map((r) => r.downtimeHours), 1),
    repeatVisits: makeBand(runs.map((r) => r.repeatVisits), 1),
    inventoryValueUsd,
    holdingCostUsd: makeBand(runs.map((r) => r.holdingCost), 0),
    procurementCostUsd: makeBand(runs.map((r) => r.procurementCost), 0),
    transferCostUsd: makeBand(runs.map((r) => r.transferCost), 0),
    repairCostUsd: makeBand(runs.map((r) => r.repairCost), 0),
    emergencyFreightCostUsd: makeBand(runs.map((r) => r.emergencyFreightCost), 0),
    totalModelledCostUsd: makeBand(runs.map((r) => r.totalCost), 0),
  });

  const baseline = toOutcome('Baseline (Local ROP)', baseRuns);
  const optimized = toOutcome('PARTS+ (Network Optimized)', optRuns);

  // Per-part breakdown & honest limitation detection
  const partBreakdown: PartSimulationDelta[] = store.parts.map((part) => {
    const bDem = mean(baseRuns.map((r) => r.partDemands[part.id]));
    const bImm = mean(baseRuns.map((r) => r.partImmediate[part.id]));
    const oDem = mean(optRuns.map((r) => r.partDemands[part.id]));
    const oImm = mean(optRuns.map((r) => r.partImmediate[part.id]));
    const bCost = mean(baseRuns.map((r) => r.partCost[part.id]));
    const oCost = mean(optRuns.map((r) => r.partCost[part.id]));
    const costDelta = round2(bCost - oCost);

    let limitationNote: string | undefined;
    if (part.demandPattern === 'obsolescence') {
      limitationNote = 'EOL part with restricted CT660 compatibility limits lateral pooling upside.';
    } else if (costDelta < 0) {
      limitationNote = 'Transfer or staging costs exceeded short-term shortage savings in this horizon.';
    } else if (bDem < 0.5) {
      limitationNote = 'Sparse demand volume yields modest statistical separation over 90 days.';
    } else if (config.repairTurnaroundMultiplier >= 2.0 && part.repairable) {
      limitationNote = 'Extended repair turnaround compresses refurb lead-time advantage.';
    }

    return {
      partId: part.id,
      partSku: part.sku,
      description: part.description,
      baselineFillRatePct: round1(bDem > 0 ? (bImm / bDem) * 100 : 100),
      optimizedFillRatePct: round1(oDem > 0 ? (oImm / oDem) * 100 : 100),
      baselineCostUsd: round2(bCost),
      optimizedCostUsd: round2(oCost),
      costDeltaUsd: costDelta,
      limitationNote,
    };
  });

  const fillRatePts = round1(optimized.fillRatePct.mean - baseline.fillRatePct.mean);
  const totalCostSavingsUsd = round2(
    baseline.totalModelledCostUsd.mean - optimized.totalModelledCostUsd.mean
  );
  const costSavingsPct = round1(
    baseline.totalModelledCostUsd.mean > 0
      ? (totalCostSavingsUsd / baseline.totalModelledCostUsd.mean) * 100
      : 0
  );

  // Honest limitations list dynamically derived from the actual run!
  const honestLimitations: string[] = [];
  if (totalCostSavingsUsd <= 0) {
    honestLimitations.push(
      'Under this configuration, PARTS+ pre-positioning & transfer costs equaled or exceeded avoided expedite penalties.'
    );
  }
  const negParts = partBreakdown.filter((p) => p.costDeltaUsd < 0);
  if (negParts.length > 0) {
    honestLimitations.push(
      `${negParts.length} part(s) (${negParts.map((p) => p.partSku).slice(0, 3).join(', ')}) showed higher modelled cost under network optimization due to transfer freight or slow replenishment.`
    );
  }
  if (config.repairTurnaroundMultiplier >= 1.8) {
    honestLimitations.push(
      `Elevated repair turnaround (${config.repairTurnaroundMultiplier}×) delayed refurbishment pipeline receipts, reducing GoldSeal cost advantage.`
    );
  }
  if (config.supplierLeadTimeMultiplier >= 1.8) {
    honestLimitations.push(
      'When supplier lead times dominate across all depots, lateral pooling buffers timing but cannot eliminate network-wide shortages.'
    );
  }
  honestLimitations.push(
    'Simulation uses synthetic Poisson demand and lognormal lead-time variance; real hospital failure telemetry may exhibit correlated fleet events.'
  );

  const driverExplanation =
    totalCostSavingsUsd > 0
      ? `Across ${replications} paired Monte Carlo replications (${horizonDays} days), lateral pooling and repair staging lifted mean fill rate by ${fillRatePts >= 0 ? '+' : ''}${fillRatePts} pts and reduced emergency freight & repeat visits by ${round1(baseline.emergencyShipments.mean - optimized.emergencyShipments.mean)} events, saving ~$${Math.round(totalCostSavingsUsd).toLocaleString()} vs. the local ROP baseline.`
      : `Across ${replications} paired replications, severe constraints or low demand separation limited net financial upside (${costSavingsPct}% delta). Compare individual part deltas below to isolate where lateral transfers helped versus added freight cost.`;

  return {
    simulationId: `SIM-${Date.now().toString(36).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    config: { ...config, horizonDays, replications },
    baseline,
    optimized,
    deltas: {
      fillRatePts,
      stockoutEventsDelta: round1(baseline.stockoutEvents.mean - optimized.stockoutEvents.mean),
      downtimeHoursSaved: round1(
        baseline.hospitalDowntimeHours.mean - optimized.hospitalDowntimeHours.mean
      ),
      emergencyShipmentsDelta: round1(
        baseline.emergencyShipments.mean - optimized.emergencyShipments.mean
      ),
      totalCostSavingsUsd,
      costSavingsPct,
    },
    partBreakdown,
    honestLimitations,
    driverExplanation,
    methodologyNote:
      'Discrete-event daily simulation using seeded Mulberry32 PRNG with paired common random numbers across both policies. Outputs are derived from the synthetic CT pilot dataset.',
  };
}
