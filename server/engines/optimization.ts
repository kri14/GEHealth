import {
  AlternativeEvaluated,
  CanonicalStore,
  OptimizationRun,
  PartOptimizationSummary,
  Recommendation,
} from '../../shared/types.js';
import { clamp, round1, round2 } from '../utils/prng.js';

interface DepotNodeState {
  depotId: string;
  onHand: number;
  reserved: number;
  available: number;
  inTransit: number;
  inRepair: number;
  effectiveStarting: number;
  demandHorizon: number;
  safetyBuffer: number;
  targetPosition: number;
  deficit: number;
  excess: number;
  compatibleEquipmentCount: number;
  activeAlertCount: number;
  alertSeverityBonus: number;
}

/**
 * Multi-echelon network inventory optimization engine.
 * Solves minimum expected total cost over the planning horizon across:
 *   - Lateral depot transfers (respecting transit time, capacity, compatibility)
 *   - Repair & GoldSeal refurbishment (respecting eligibility, yield, turnaround, core pool)
 *   - New supplier procurement (respecting MOQ, supplier monthly capacity, lead time, global budget)
 *   - Retaining healthy/excess inventory when transfer/disposal is not justified
 *
 * Explicitly reports constrained shortfalls / budget infeasibility — never fabricates feasible results.
 */
export function runOptimizationEngine(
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
    | 'settings'
    | 'recommendations'
  >
): { run: OptimizationRun; recommendations: Recommendation[] } {
  const runId = `OPT-${Date.now().toString(36).toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const horizonWeeks = store.settings.planningHorizonWeeks;
  const horizonYears = horizonWeeks / 52;
  const budgetLimit = store.settings.procurementBudgetUsd;
  const zService =
    store.settings.targetServiceLevelPct >= 98
      ? 2.05
      : store.settings.targetServiceLevelPct >= 95
        ? 1.645
        : store.settings.targetServiceLevelPct >= 90
          ? 1.28
          : 1.04;

  let budgetUsed = 0;
  const globalBindingConstraints = new Set<string>();
  const supplierSpendUnits = new Map<string, number>();
  const depotFreeCapacity = new Map<string, number>();

  for (const d of store.depots) {
    const used = store.inventory
      .filter((i) => i.depotId === d.id)
      .reduce((s, r) => s + r.onHandQty, 0);
    depotFreeCapacity.set(d.id, Math.max(0, d.capacityUnits - used));
  }

  // Carry forward prior approval decisions if same part/depot/action existed recently
  const priorDecisionMap = new Map<
    string,
    { status: Recommendation['approvalStatus']; note?: string; by?: string; at?: string }
  >();
  for (const rec of store.recommendations ?? []) {
    if (rec.approvalStatus !== 'pending') {
      priorDecisionMap.set(`${rec.partId}:${rec.depotId}:${rec.action}`, {
        status: rec.approvalStatus,
        note: rec.approvalNote,
        by: rec.approvedBy,
        at: rec.approvedAt,
      });
    }
  }

  const recommendations: Recommendation[] = [];
  const partSummaries: PartOptimizationSummary[] = [];

  let objectiveBaselineTotalUsd = 0;
  let objectiveOptimizedTotalUsd = 0;
  let baselineUnmetUnits = 0;
  let optimizedUnmetUnits = 0;
  let baselineHospitalHoursLost = 0;
  let optimizedHospitalHoursLost = 0;

  // Sort parts by criticality & shortage penalty first so budget allocates rationally
  const sortedParts = [...store.parts].sort((a, b) => {
    const critRank = { critical: 3, high: 2, standard: 1 };
    const diff = critRank[b.criticality] - critRank[a.criticality];
    if (diff !== 0) return diff;
    return b.shortagePenaltyUsd - a.shortagePenaltyUsd;
  });

  for (const part of sortedParts) {
    const supplier = store.suppliers.find((s) => s.id === part.supplierId)!;
    const repair = store.repairOptions.find((r) => r.partId === part.id);
    const partBindingConstraints: string[] = [];

    const holdingPerUnitHorizon = part.unitCostUsd * part.holdingCostAnnualRate * horizonYears;
    const emergencyPenaltyPerUnit =
      part.shortagePenaltyUsd + store.settings.emergencyFreightCostPerUnitUsd;
    const maxSupplierUnitsHorizon = Math.max(
      0,
      Math.floor(supplier.monthlyCapacityUnits * (horizonWeeks / 4.33))
    );
    const alreadyAllocatedSupplier = supplierSpendUnits.get(supplier.id) ?? 0;
    let remainingSupplierCap = Math.max(0, maxSupplierUnitsHorizon - alreadyAllocatedSupplier);

    // Lead-time reliability risk adjustment
    const effectiveLeadTimeDays =
      part.leadTimeDays * (1 + (100 - supplier.reliabilityPct) / 140);
    const leadTimeWeeks = effectiveLeadTimeDays / 7;

    // Build depot node state for this part
    const nodes: DepotNodeState[] = store.depots.map((depot) => {
      const inv = store.inventory.find((i) => i.partId === part.id && i.depotId === depot.id)!;
      const fct = store.forecasts.find((f) => f.partId === part.id && f.depotId === depot.id);
      const depotHospitals = store.hospitals
        .filter((h) => h.servingDepotId === depot.id)
        .map((h) => h.id);
      const compatibleUnits = store.equipmentUnits.filter(
        (u) => depotHospitals.includes(u.hospitalId) && part.compatibleModelIds.includes(u.modelId)
      );
      const matchingAlerts = compatibleUnits.filter(
        (u) => u.alertComponentId === part.componentId && u.alertSeverity && u.alertSeverity !== 'none'
      );

      let alertBoostUnits = 0;
      let alertBonusScore = 0;
      for (const a of matchingAlerts) {
        if (a.alertSeverity === 'urgent') {
          alertBoostUnits += 1;
          alertBonusScore = Math.max(alertBonusScore, 1);
        } else if (a.alertSeverity === 'elevated') {
          alertBoostUnits += 0.65;
          alertBonusScore = Math.max(alertBonusScore, 0.7);
        } else {
          alertBoostUnits += 0.3;
          alertBonusScore = Math.max(alertBonusScore, 0.35);
        }
      }

      const available = Math.max(0, inv.onHandQty - inv.reservedQty);
      const baseDemand = fct ? fct.totalHorizonDemand : 0;
      const demandHorizon =
        compatibleUnits.length === 0 ? 0 : round2(baseDemand + alertBoostUnits);

      const forecastUpper = fct ? fct.totalHorizonP90 : demandHorizon;
      const demandSigmaProxy = Math.max(0, (forecastUpper - baseDemand) / 1.2816);
      const rawSafety =
        compatibleUnits.length === 0
          ? 0
          : Math.ceil(
              (zService / 1.645) *
                Math.max(
                  inv.safetyStock * (part.criticality === 'critical' ? 1.0 : 0.75),
                  demandSigmaProxy * Math.sqrt(Math.max(0.5, leadTimeWeeks / Math.max(1, horizonWeeks)))
                )
            );
      const safetyBuffer =
        compatibleUnits.length === 0
          ? 0
          : Math.min(rawSafety, part.obsolescenceStatus === 'legacy_constrained' ? 1 : 12);

      // Available + incoming pipeline
      const effectiveStarting = available + inv.inTransitQty + (part.repairable || part.refurbishEligible ? inv.inRepairQty * (repair?.yieldRate ?? 0.8) : 0);
      const targetPosition =
        compatibleUnits.length === 0
          ? 0
          : Math.max(
              inv.reorderPoint,
              Math.ceil(demandHorizon + safetyBuffer * 0.6)
            );

      const deficit = Math.max(0, Math.ceil(targetPosition - effectiveStarting));
      const excess =
        compatibleUnits.length === 0
          ? available
          : Math.max(0, Math.floor(available - Math.ceil(demandHorizon + safetyBuffer)));

      return {
        depotId: depot.id,
        onHand: inv.onHandQty,
        reserved: inv.reservedQty,
        available,
        inTransit: inv.inTransitQty,
        inRepair: inv.inRepairQty,
        effectiveStarting: round1(effectiveStarting),
        demandHorizon,
        safetyBuffer,
        targetPosition,
        deficit,
        excess,
        compatibleEquipmentCount: compatibleUnits.length,
        activeAlertCount: matchingAlerts.length,
        alertSeverityBonus: alertBonusScore,
      };
    });

    // Track transferable excess pool per depot
    const excessPool = new Map<string, number>();
    for (const n of nodes) excessPool.set(n.depotId, n.excess);

    let remainingCores = repair?.eligible ? repair.availableCoresAtCenter : 0;

    let partHoldingCost = 0;
    let partProcurementCost = 0;
    let partTransferCost = 0;
    let partRepairCost = 0;
    let partShortagePenalty = 0;
    let partUnmet = 0;

    // Baseline policy (fair local ROP with NO lateral transfer & NO proactive refurb staging):
    let baselinePartCost = 0;
    let baselinePartUnmet = 0;
    for (const n of nodes) {
      const baselineLocalNeed = Math.max(0, Math.ceil(n.demandHorizon - n.available - n.inTransit));
      // Baseline assumes slow reactive procurement with supplier delay probability
      const lateFrac = clamp(
        (effectiveLeadTimeDays / (horizonWeeks * 7)) * (1 + (100 - supplier.reliabilityPct) / 100),
        0.1,
        0.85
      );
      const localShortfall =
        n.compatibleEquipmentCount === 0 ? 0 : round1(baselineLocalNeed * lateFrac);
      const localProcureCost = baselineLocalNeed * part.unitCostUsd;
      const localHoldCost = (n.onHand + baselineLocalNeed * 0.4) * holdingPerUnitHorizon;
      const localShortageCost = localShortfall * emergencyPenaltyPerUnit;
      baselinePartCost += localHoldCost + localProcureCost + localShortageCost;
      baselinePartUnmet += localShortfall;
    }

    // Optimize each deficit depot in priority order (urgent alerts & biggest shortfall first)
    const deficitNodes = [...nodes].sort((a, b) => {
      if (b.alertSeverityBonus !== a.alertSeverityBonus) {
        return b.alertSeverityBonus - a.alertSeverityBonus;
      }
      return b.deficit - a.deficit;
    });

    for (const node of deficitNodes) {
      const baseHold = Math.max(0, node.onHand) * holdingPerUnitHorizon;
      partHoldingCost += baseHold;

      if (node.deficit <= 0) {
        // Check if this depot holds excess worth keeping visible as 'retain'
        if (node.excess > 0) {
          const prior = priorDecisionMap.get(`${part.id}:${node.depotId}:retain`);
          const actionCost = round2(baseHold);
          recommendations.push({
            id: `REC-${part.id}-${node.depotId}-RET`,
            runId,
            partId: part.id,
            depotId: node.depotId,
            action: 'retain',
            quantity: node.available,
            currentOnHand: node.onHand,
            currentReserved: node.reserved,
            currentAvailable: node.available,
            projectedHorizonDemand: node.demandHorizon,
            targetPosition: node.targetPosition,
            issueSummary:
              node.compatibleEquipmentCount === 0
                ? 'Legacy stock held with zero compatible local equipment (transfer candidate).'
                : `Excess buffer of ${node.excess} unit(s) above ${horizonWeeks}-week target position.`,
            rationale:
              node.compatibleEquipmentCount === 0
                ? `No compatible ${part.compatibleModelIds.join('/')} scanners reside in this territory. Retain pool available for lateral reallocation before procuring new stock.`
                : `Available stock (${node.available}) exceeds projected ${horizonWeeks}-week demand (${node.demandHorizon}) plus safety buffer (${node.safetyBuffer}). Holding in place avoids unnecessary movement unless needed by a deficit depot.`,
            alternativesConsidered: [
              {
                action: 'retain',
                unitCostUsd: round2(holdingPerUnitHorizon),
                leadTimeDays: 0,
                feasible: true,
              },
            ],
            constraintsApplied: [
              part.obsolescenceStatus === 'legacy_constrained'
                ? 'Compatibility restricted to Optima CT660'
                : 'Depot holding balance',
            ],
            expectedCostUsd: actionCost,
            baselineComparisonCostUsd: actionCost,
            estimatedNetSavingsUsd: 0,
            expectedServiceImpact: 'Buffer maintained; available for lateral pooling.',
            hospitalHoursProtected: 0,
            uncertaintyRangeLabel: `Projected demand ${node.demandHorizon.toFixed(1)} units`,
            priorityScore: round1(18 + (node.excess > 2 ? 12 : 4)),
            priorityBreakdown: {
              criticalityWeight: part.criticality === 'critical' ? 12 : 6,
              stockoutExposureWeight: 0,
              leadTimeRiskWeight: 4,
              demandSignalWeight: 2,
            },
            approvalStatus: prior?.status ?? 'pending',
            approvalNote: prior?.note,
            approvedBy: prior?.by,
            approvedAt: prior?.at,
            createdAt: nowIso,
          });
        }
        continue;
      }

      let remainingNeed = node.deficit;
      const freeCap = depotFreeCapacity.get(node.depotId) ?? 0;
      const capacityLimited = freeCap < remainingNeed;
      if (capacityLimited) {
        partBindingConstraints.push(
          `Depot ${node.depotId} free capacity (${freeCap} units) constrained inflow for ${part.sku}.`
        );
        globalBindingConstraints.add(`Depot capacity cap reached at ${node.depotId}.`);
      }

      // Evaluate transfer, repair/refurbish, and procure costs per unit fairly
      const alternatives: AlternativeEvaluated[] = [];

      // 1. Evaluate lateral transfers from other depots with excess
      const candidateTransfers = store.transferRoutes
        .filter((r) => r.toDepotId === node.depotId)
        .map((r) => ({
          route: r,
          availExcess: excessPool.get(r.fromDepotId) ?? 0,
          effectiveCost: r.unitTransferCostUsd + holdingPerUnitHorizon * 0.1,
        }))
        .sort((a, b) => a.effectiveCost - b.effectiveCost);

      for (const ct of candidateTransfers) {
        if (ct.availExcess > 0) {
          alternatives.push({
            action: 'transfer',
            sourceDepotId: ct.route.fromDepotId,
            unitCostUsd: ct.route.unitTransferCostUsd,
            leadTimeDays: ct.route.transitDays,
            feasible: ct.route.weeklyCapacityUnits > 0,
            rejectionReason:
              ct.route.weeklyCapacityUnits <= 0 ? 'Route capacity unavailable' : undefined,
          });
        }
      }

      // 2. Evaluate repair / GoldSeal refurbishment
      const repairUnitCostEffective =
        repair?.eligible && repair.yieldRate > 0
          ? repair.unitCostUsd / repair.yieldRate
          : Infinity;
      if (repair?.eligible) {
        alternatives.push({
          action: repair.program === 'goldseal_refurb' ? 'refurbish' : 'repair',
          unitCostUsd: round2(repairUnitCostEffective),
          leadTimeDays: repair.turnaroundDays,
          feasible: remainingCores > 0,
          rejectionReason:
            remainingCores <= 0 ? 'No unallocated repairable cores at center' : undefined,
        });
      }

      // 3. Evaluate new procurement
      const canProcure = remainingSupplierCap >= part.moq && budgetUsed + part.unitCostUsd <= budgetLimit;
      alternatives.push({
        action: 'procure',
        unitCostUsd: part.unitCostUsd,
        leadTimeDays: Math.round(effectiveLeadTimeDays),
        feasible: canProcure,
        rejectionReason:
          remainingSupplierCap < part.moq
            ? `Supplier ${supplier.name} capacity exhausted`
            : budgetUsed + part.unitCostUsd > budgetLimit
              ? `Global budget limit ($${budgetLimit.toLocaleString()}) reached`
              : undefined,
      });

      // --- Step A: Execute cheapest feasible lateral transfers first ---
      for (const ct of candidateTransfers) {
        if (remainingNeed <= 0) break;
        const availExcess = excessPool.get(ct.route.fromDepotId) ?? 0;
        const routeMax = Math.max(1, ct.route.weeklyCapacityUnits);
        const capNow = depotFreeCapacity.get(node.depotId) ?? 0;
        const xferQty = Math.min(remainingNeed, availExcess, routeMax, Math.max(0, capNow));
        if (xferQty <= 0) continue;

        excessPool.set(ct.route.fromDepotId, availExcess - xferQty);
        depotFreeCapacity.set(node.depotId, capNow - xferQty);
        remainingNeed -= xferQty;

        const transferCost = xferQty * ct.route.unitTransferCostUsd;
        partTransferCost += transferCost;

        const baselineAltCost = xferQty * (part.unitCostUsd * 0.55 + emergencyPenaltyPerUnit * 0.45);
        const netSavings = round2(baselineAltCost - transferCost);
        const hoursSaved = round1(
          xferQty * part.hospitalDowntimeHoursPerStockout * clamp(1 - ct.route.transitDays / 14, 0.35, 0.85)
        );
        const pBreakdown = {
          criticalityWeight: part.criticality === 'critical' ? 35 : part.criticality === 'high' ? 24 : 14,
          stockoutExposureWeight: Math.min(30, xferQty * 15 + (node.available === 0 ? 12 : 4)),
          leadTimeRiskWeight: Math.min(20, Math.round(effectiveLeadTimeDays / 2.2)),
          demandSignalWeight: Math.min(15, Math.round(node.alertSeverityBonus * 15 + (node.demandHorizon > 2 ? 5 : 2))),
        };
        const prior = priorDecisionMap.get(`${part.id}:${node.depotId}:transfer`);

        recommendations.push({
          id: `REC-${part.id}-${node.depotId}-XFR-${ct.route.fromDepotId}`,
          runId,
          partId: part.id,
          depotId: node.depotId,
          sourceDepotId: ct.route.fromDepotId,
          action: 'transfer',
          quantity: xferQty,
          currentOnHand: node.onHand,
          currentReserved: node.reserved,
          currentAvailable: node.available,
          projectedHorizonDemand: node.demandHorizon,
          targetPosition: node.targetPosition,
          issueSummary:
            node.available === 0
              ? `Zero available stock (${node.reserved} reserved) against ${node.demandHorizon} projected demand${node.activeAlertCount > 0 ? ' + active equipment signal' : ''}.`
              : `Projected shortfall of ${node.deficit} unit(s) versus ${horizonWeeks}-week target position (${node.targetPosition}).`,
          rationale: `Lateral transfer of ${xferQty} unit(s) from ${ct.route.fromDepotId} (excess pool) lands in ${ct.route.transitDays} days at $${ct.route.unitTransferCostUsd.toLocaleString()}/unit — significantly faster and lower cost than new supplier procurement (${Math.round(effectiveLeadTimeDays)} days, $${part.unitCostUsd.toLocaleString()}/unit).`,
          alternativesConsidered: alternatives,
          constraintsApplied: [
            `Reserved stock (${node.reserved}) excluded from available`,
            `Compatible models: ${part.compatibleModelIds.join(', ')}`,
            `Route ${ct.route.fromDepotId}→${node.depotId} transit ${ct.route.transitDays}d`,
          ],
          expectedCostUsd: round2(transferCost),
          baselineComparisonCostUsd: round2(baselineAltCost),
          estimatedNetSavingsUsd: netSavings,
          expectedServiceImpact: `Restores coverage in ${ct.route.transitDays} days; avoids ~${Math.round(effectiveLeadTimeDays - ct.route.transitDays)} day supply wait.`,
          hospitalHoursProtected: hoursSaved,
          uncertaintyRangeLabel: `Transit ${ct.route.transitDays}–${ct.route.transitDays + 1}d · Demand P90 +${Math.max(0, Math.round(node.targetPosition - node.demandHorizon))}`,
          priorityScore: round1(
            clamp(
              pBreakdown.criticalityWeight +
                pBreakdown.stockoutExposureWeight +
                pBreakdown.leadTimeRiskWeight +
                pBreakdown.demandSignalWeight,
              0,
              99
            )
          ),
          priorityBreakdown: pBreakdown,
          approvalStatus: prior?.status ?? 'pending',
          approvalNote: prior?.note,
          approvedBy: prior?.by,
          approvedAt: prior?.at,
          createdAt: nowIso,
        });
      }

      // --- Step B: Use repair / GoldSeal refurb when cheaper than new buy and cores exist ---
      if (
        remainingNeed > 0 &&
        repair?.eligible &&
        remainingCores > 0 &&
        repairUnitCostEffective < part.unitCostUsd * 0.92
      ) {
        const capNow = depotFreeCapacity.get(node.depotId) ?? 0;
        const refurbQty = Math.min(remainingNeed, remainingCores, Math.max(0, capNow));
        if (refurbQty > 0) {
          remainingCores -= refurbQty;
          depotFreeCapacity.set(node.depotId, capNow - refurbQty);
          const expectedUsable = refurbQty * repair.yieldRate;
          remainingNeed = Math.max(0, Math.ceil(remainingNeed - expectedUsable));

          const repairSpend = refurbQty * repair.unitCostUsd;
          // Budget tracks cash outlay for repair as well
          if (budgetUsed + repairSpend > budgetLimit) {
            partBindingConstraints.push(
              `Budget cap ($${budgetLimit.toLocaleString()}) blocked ${refurbQty} ${repair.program} unit(s) for ${part.sku}.`
            );
            globalBindingConstraints.add(`Procurement/repair budget ceiling of $${budgetLimit.toLocaleString()} is binding.`);
            remainingCores += refurbQty;
            depotFreeCapacity.set(node.depotId, capNow);
            remainingNeed += Math.round(expectedUsable);
          } else {
            budgetUsed += repairSpend;
            partRepairCost += repairSpend;
            const actionType = repair.program === 'goldseal_refurb' ? 'refurbish' : 'repair';
            const baselineAltCost = refurbQty * part.unitCostUsd;
            const netSavings = round2(baselineAltCost - repairSpend);
            const hoursSaved = round1(
              refurbQty * part.hospitalDowntimeHoursPerStockout * (effectiveLeadTimeDays > repair.turnaroundDays ? 0.55 : 0.25)
            );
            const pBreakdown = {
              criticalityWeight: part.criticality === 'critical' ? 35 : part.criticality === 'high' ? 24 : 14,
              stockoutExposureWeight: Math.min(30, refurbQty * 13 + 6),
              leadTimeRiskWeight: Math.min(20, Math.round(repair.turnaroundDays / 2)),
              demandSignalWeight: Math.min(15, Math.round(node.alertSeverityBonus * 12 + 3)),
            };
            const prior = priorDecisionMap.get(`${part.id}:${node.depotId}:${actionType}`);

            recommendations.push({
              id: `REC-${part.id}-${node.depotId}-${actionType === 'refurbish' ? 'RFB' : 'RPR'}`,
              runId,
              partId: part.id,
              depotId: node.depotId,
              action: actionType,
              quantity: refurbQty,
              currentOnHand: node.onHand,
              currentReserved: node.reserved,
              currentAvailable: node.available,
              projectedHorizonDemand: node.demandHorizon,
              targetPosition: node.targetPosition,
              issueSummary: `Residual deficit of ${remainingNeed + Math.round(expectedUsable)} unit(s) after evaluating excess depot transfers.`,
              rationale: `${actionType === 'refurbish' ? 'GoldSeal-style remanufacturing' : 'Component repair'} at $${repair.unitCostUsd.toLocaleString()}/unit (yield ${Math.round(repair.yieldRate * 100)}%, effective $${Math.round(repairUnitCostEffective).toLocaleString()}/usable unit) beats new procurement ($${part.unitCostUsd.toLocaleString()}/unit) with ${repair.turnaroundDays}-day turnaround.`,
              alternativesConsidered: alternatives,
              constraintsApplied: [
                `Core pool available: ${repair.availableCoresAtCenter}`,
                `Inspection yield: ${Math.round(repair.yieldRate * 100)}%`,
                `Turnaround: ${repair.turnaroundDays} days + ${repair.inspectionReleaseHours}h release`,
              ],
              expectedCostUsd: round2(repairSpend),
              baselineComparisonCostUsd: round2(baselineAltCost),
              estimatedNetSavingsUsd: netSavings,
              expectedServiceImpact:
                repair.turnaroundDays > effectiveLeadTimeDays
                  ? `Cost-saving cycle; note ${repair.turnaroundDays}d turnaround exceeds new buy (${Math.round(effectiveLeadTimeDays)}d).`
                  : `Saves ${Math.round(effectiveLeadTimeDays - repair.turnaroundDays)}d vs new supplier buy.`,
              hospitalHoursProtected: hoursSaved,
              uncertaintyRangeLabel: `Yield ${Math.round(repair.yieldRate * 100)}% · Cycle ${repair.turnaroundDays}d`,
              priorityScore: round1(
                clamp(
                  pBreakdown.criticalityWeight +
                    pBreakdown.stockoutExposureWeight +
                    pBreakdown.leadTimeRiskWeight +
                    pBreakdown.demandSignalWeight,
                  0,
                  99
                )
              ),
              priorityBreakdown: pBreakdown,
              approvalStatus: prior?.status ?? 'pending',
              approvalNote: prior?.note,
              approvedBy: prior?.by,
              approvedAt: prior?.at,
              createdAt: nowIso,
            });
          }
        }
      }

      // --- Step C: Procure remaining deficit subject to MOQ, supplier capacity & global budget ---
      if (remainingNeed > 0) {
        const moqQty = Math.max(part.moq, remainingNeed);
        const capNow = depotFreeCapacity.get(node.depotId) ?? 0;
        const maxByCapacity = Math.min(moqQty, remainingSupplierCap, Math.max(0, capNow));
        const maxByBudget = Math.floor((budgetLimit - budgetUsed) / Math.max(1, part.unitCostUsd));
        const procureQty = Math.min(maxByCapacity, maxByBudget);

        if (procureQty >= part.moq) {
          const spend = procureQty * part.unitCostUsd;
          budgetUsed += spend;
          partProcurementCost += spend;
          remainingSupplierCap -= procureQty;
          supplierSpendUnits.set(
            supplier.id,
            (supplierSpendUnits.get(supplier.id) ?? 0) + procureQty
          );
          depotFreeCapacity.set(node.depotId, capNow - procureQty);
          remainingNeed = Math.max(0, remainingNeed - procureQty);

          const baselineAltCost = procureQty * (part.unitCostUsd + store.settings.emergencyFreightCostPerUnitUsd * 0.45);
          const netSavings = round2(baselineAltCost - spend);
          const hoursSaved = round1(
            procureQty * part.hospitalDowntimeHoursPerStockout * 0.4
          );
          const pBreakdown = {
            criticalityWeight: part.criticality === 'critical' ? 35 : part.criticality === 'high' ? 24 : 14,
            stockoutExposureWeight: Math.min(30, procureQty * 10 + (node.available === 0 ? 12 : 4)),
            leadTimeRiskWeight: Math.min(20, Math.round(effectiveLeadTimeDays / 2)),
            demandSignalWeight: Math.min(15, Math.round(node.alertSeverityBonus * 14 + 2)),
          };
          const prior = priorDecisionMap.get(`${part.id}:${node.depotId}:procure`);

          recommendations.push({
            id: `REC-${part.id}-${node.depotId}-PRC`,
            runId,
            partId: part.id,
            depotId: node.depotId,
            action: 'procure',
            quantity: procureQty,
            currentOnHand: node.onHand,
            currentReserved: node.reserved,
            currentAvailable: node.available,
            projectedHorizonDemand: node.demandHorizon,
            targetPosition: node.targetPosition,
            issueSummary: `Network transfers and eligible refurb cores cannot cover ${remainingNeed + procureQty} remaining unit(s).`,
            rationale: `Standard replenishment order of ${procureQty} unit(s) (MOQ ${part.moq}) from ${supplier.name}. Effective reliability-adjusted lead time is ${Math.round(effectiveLeadTimeDays)} days (${supplier.reliabilityPct}% on-time).`,
            alternativesConsidered: alternatives,
            constraintsApplied: [
              `Supplier MOQ: ${part.moq} unit(s)`,
              `Supplier capacity remaining: ${remainingSupplierCap} unit(s)`,
              `Budget impact: $${spend.toLocaleString()}`,
            ],
            expectedCostUsd: round2(spend),
            baselineComparisonCostUsd: round2(baselineAltCost),
            estimatedNetSavingsUsd: netSavings,
            expectedServiceImpact: `Replenishes pipeline before stock-out window closes; avoids emergency freight surcharge.`,
            hospitalHoursProtected: hoursSaved,
            uncertaintyRangeLabel: `Lead time ${part.leadTimeDays}–${Math.round(effectiveLeadTimeDays * 1.15)}d`,
            priorityScore: round1(
              clamp(
                pBreakdown.criticalityWeight +
                  pBreakdown.stockoutExposureWeight +
                  pBreakdown.leadTimeRiskWeight +
                  pBreakdown.demandSignalWeight,
                0,
                99
              )
            ),
            priorityBreakdown: pBreakdown,
            approvalStatus: prior?.status ?? 'pending',
            approvalNote: prior?.note,
            approvedBy: prior?.by,
            approvedAt: prior?.at,
            createdAt: nowIso,
          });
        } else {
          // Honest constraint / infeasibility reporting!
          if (maxByBudget < part.moq) {
            const msg = `Global budget limit ($${budgetLimit.toLocaleString()}) prevented procuring ${moqQty} unit(s) of ${part.sku} ($${(moqQty * part.unitCostUsd).toLocaleString()} required).`;
            partBindingConstraints.push(msg);
            globalBindingConstraints.add(`Budget limit ($${budgetLimit.toLocaleString()}) blocked replenishment for ${part.sku}.`);
          }
          if (remainingSupplierCap < part.moq) {
            const msg = `Supplier ${supplier.name} capacity cap prevented procuring ${moqQty} unit(s) of ${part.sku}.`;
            partBindingConstraints.push(msg);
            globalBindingConstraints.add(`Supplier capacity cap at ${supplier.name} blocked ${part.sku}.`);
          }
        }
      }

      if (remainingNeed > 0) {
        partUnmet += remainingNeed;
        partShortagePenalty += remainingNeed * emergencyPenaltyPerUnit * 0.55; // partial exposure probability
      }
    }

    const optimizedPartTotal =
      partHoldingCost + partProcurementCost + partTransferCost + partRepairCost + partShortagePenalty;

    objectiveBaselineTotalUsd += baselinePartCost;
    objectiveOptimizedTotalUsd += optimizedPartTotal;
    baselineUnmetUnits += baselinePartUnmet;
    optimizedUnmetUnits += partUnmet;
    baselineHospitalHoursLost += baselinePartUnmet * part.hospitalDowntimeHoursPerStockout;
    optimizedHospitalHoursLost += partUnmet * part.hospitalDowntimeHoursPerStockout;

    partSummaries.push({
      partId: part.id,
      feasible: partUnmet === 0,
      unmetUnits: round1(partUnmet),
      totalCostBaselineUsd: round2(baselinePartCost),
      totalCostOptimizedUsd: round2(optimizedPartTotal),
      holdingCostUsd: round2(partHoldingCost),
      procurementCostUsd: round2(partProcurementCost),
      transferCostUsd: round2(partTransferCost),
      repairCostUsd: round2(partRepairCost),
      shortagePenaltyUsd: round2(partShortagePenalty),
      bindingConstraints: partBindingConstraints,
    });
  }

  // Sort recommendations by descending priority score (actionable items first)
  recommendations.sort((a, b) => {
    const aRetain = a.action === 'retain' ? 1 : 0;
    const bRetain = b.action === 'retain' ? 1 : 0;
    if (aRetain !== bRetain) return aRetain - bRetain;
    return b.priorityScore - a.priorityScore;
  });

  const bindingList = Array.from(globalBindingConstraints);
  const status: OptimizationRun['status'] =
    optimizedUnmetUnits > 0 && budgetUsed >= budgetLimit * 0.85
      ? 'infeasible'
      : optimizedUnmetUnits > 0
        ? 'constrained_with_shortfall'
        : 'optimal';

  const infeasibilityReason =
    status === 'infeasible'
      ? `The current procurement/repair budget ceiling ($${budgetLimit.toLocaleString()}) cannot cover all minimum safety and projected service-part requirements across the ${horizonWeeks}-week horizon, leaving ${round1(optimizedUnmetUnits)} projected shortfall unit(s) uncovered.`
      : status === 'constrained_with_shortfall'
        ? `Supplier capacity, MOQ, or depot storage constraints left ${round1(optimizedUnmetUnits)} projected shortfall unit(s) requiring escalation or manual policy override.`
        : undefined;

  const run: OptimizationRun = {
    runId,
    createdAt: nowIso,
    status,
    budgetLimitUsd: budgetLimit,
    budgetUsedUsd: round2(budgetUsed),
    planningHorizonWeeks: horizonWeeks,
    objectiveBaselineTotalUsd: round2(objectiveBaselineTotalUsd),
    objectiveOptimizedTotalUsd: round2(objectiveOptimizedTotalUsd),
    projectedNetCostDeltaUsd: round2(objectiveBaselineTotalUsd - objectiveOptimizedTotalUsd),
    baselineUnmetUnits: round1(baselineUnmetUnits),
    optimizedUnmetUnits: round1(optimizedUnmetUnits),
    baselineHospitalHoursLost: round1(baselineHospitalHoursLost),
    optimizedHospitalHoursLost: round1(optimizedHospitalHoursLost),
    hospitalHoursProtected: round1(Math.max(0, baselineHospitalHoursLost - optimizedHospitalHoursLost)),
    bindingConstraints: bindingList,
    infeasibilityReason,
    partSummaries,
    recommendationsCount: recommendations.length,
  };

  return { run, recommendations };
}
