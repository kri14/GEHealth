/**
 * Canonical Data Model for PARTS+ | GE HealthCare
 * Shared contract across backend engines, REST API, and React UI.
 *
 * Evidence tags used throughout:
 * [F] Confirmed primary-source fact (GE_2bc4b29e.pdf Think Aloud 2026 case brief)
 * [E] External or secondary evidence
 * [C] Team calculation
 * [A] Assumption
 * [I] Inference
 * [H] Hypothesis requiring internal GE validation
 */

export type DataProvenance = 'synthetic' | 'public' | 'user_supplied' | 'derived';
export type EvidenceTag = 'F' | 'E' | 'C' | 'A' | 'I' | 'H';
export type CriticalityLevel = 'critical' | 'high' | 'standard';
export type ObsolescenceStatus = 'active' | 'phase_out' | 'legacy_constrained';
export type DemandPattern =
  | 'regular'
  | 'intermittent'
  | 'seasonal'
  | 'sporadic_high'
  | 'low_volume_critical'
  | 'obsolescence';

export type ForecastModelName =
  | 'naive'
  | 'seasonal_naive'
  | 'moving_average'
  | 'ets'
  | 'croston_sba'
  | 'tsb';

export type RecommendedActionType =
  | 'retain'
  | 'transfer'
  | 'procure'
  | 'repair'
  | 'refurbish';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface EquipmentModel {
  id: string;
  family: string;
  modality: 'CT';
  modelName: string;
  tier: string;
  componentIds: string[];
  typicalAnnualScans: number;
  provenance: DataProvenance;
}

export interface HospitalSite {
  id: string;
  name: string;
  city: string;
  region: string;
  servingDepotId: string;
  slaResponseHours: number;
  provenance: DataProvenance;
}

export interface EquipmentUnit {
  id: string;
  modelId: string;
  hospitalId: string;
  installDate: string;
  ageYears: number;
  serviceStatus: 'operational' | 'watch_alert' | 'degraded';
  annualScans: number;
  alertComponentId?: string;
  alertSummary?: string;
  alertSeverity?: 'none' | 'advisory' | 'elevated' | 'urgent';
  provenance: DataProvenance;
}

export interface ComponentDef {
  id: string;
  name: string;
  subsystem: string;
  compatibleModelIds: string[];
  compatiblePartIds: string[];
  typicalFailureMode: string;
  provenance: DataProvenance;
}

export interface Part {
  id: string;
  sku: string;
  description: string;
  partFamily: string;
  componentId: string;
  compatibleModelIds: string[];
  criticality: CriticalityLevel;
  unitCostUsd: number;
  holdingCostAnnualRate: number;
  shortagePenaltyUsd: number; // Modelled internal service expedite/SLA cost proxy [A]
  hospitalDowntimeHoursPerStockout: number; // Estimated clinical scanner hours [A]
  demandPattern: DemandPattern;
  shelfLifeMonths: number | null;
  repairable: boolean;
  refurbishEligible: boolean;
  obsolescenceStatus: ObsolescenceStatus;
  supplierId: string;
  leadTimeDays: number;
  moq: number;
  weightKg: number;
  scenarioNote?: string;
  provenance: DataProvenance;
}

export interface Depot {
  id: string;
  code: string;
  name: string;
  city: string;
  region: string;
  territory: string;
  capacityUnits: number;
  isRepairCenter: boolean;
  mapX: number; // Normalized SVG coordinate 0-1000
  mapY: number; // Normalized SVG coordinate 0-460
  provenance: DataProvenance;
}

export interface InventoryRecord {
  partId: string;
  depotId: string;
  onHandQty: number;
  reservedQty: number;
  inTransitQty: number;
  inRepairQty: number;
  reorderPoint: number;
  safetyStock: number;
  avgAgeMonths: number;
  condition: 'new' | 'goldseal_refurb' | 'mixed';
  lastUpdated: string;
  provenance: DataProvenance;
}

export interface Supplier {
  id: string;
  name: string;
  region: string;
  defaultLeadTimeDays: number;
  reliabilityPct: number; // 0-100
  monthlyCapacityUnits: number;
  contractNote: string;
  provenance: DataProvenance;
}

export interface TransferRoute {
  id: string;
  fromDepotId: string;
  toDepotId: string;
  transitDays: number;
  unitTransferCostUsd: number;
  emergencyFreightMultiplier: number;
  weeklyCapacityUnits: number;
  provenance: DataProvenance;
}

export interface RepairOption {
  partId: string;
  eligible: boolean;
  program: 'repair' | 'goldseal_refurb' | 'none';
  turnaroundDays: number;
  unitCostUsd: number;
  yieldRate: number; // 0-1
  inspectionReleaseHours: number;
  availableCoresAtCenter: number;
  provenance: DataProvenance;
}

export interface ServiceEvent {
  id: string;
  equipmentId: string;
  partId: string;
  depotId: string;
  eventDate: string;
  type: 'corrective' | 'preventive' | 'onwatch_predicted';
  quantityConsumed: number;
  completedDate: string;
  repeatVisit: boolean;
  partAvailableImmediately: boolean;
  downtimeHours: number;
  provenance: DataProvenance;
}

export interface WeeklyDemandSeries {
  partId: string;
  depotId: string;
  weeks: number[]; // Length 52, index 0 = oldest, index 51 = latest
  provenance: DataProvenance;
}

export interface PlanningSettings {
  procurementBudgetUsd: number;
  planningHorizonWeeks: number;
  targetServiceLevelPct: number;
  emergencyFreightCostPerUnitUsd: number;
  repeatVisitCostUsd: number;
  lastModified: string;
}

export interface ForecastMetrics {
  mae: number;
  rmse: number;
  wape: number; // 0-N (e.g. 0.28 = 28%)
  mase: number | null;
  bias: number; // Positive = over-forecast
  pinballQ10: number;
  pinballQ50: number;
  pinballQ90: number;
}

export interface ModelEvaluation {
  model: ForecastModelName;
  metrics: ForecastMetrics;
  backtestPredictions: number[]; // Last 12 weeks
}

export interface SeriesForecast {
  forecastId: string;
  partId: string;
  depotId: string;
  demandPattern: DemandPattern;
  selectedModel: ForecastModelName;
  selectionRationale: string;
  fallbackUsed: boolean;
  modelVersion: string;
  trainingWindowWeeks: number;
  backtestWindowWeeks: number;
  createdAt: string;
  weeklyPointForecast: number[]; // Horizon weeks
  weeklyP10: number[];
  weeklyP50: number[];
  weeklyP90: number[];
  totalHorizonDemand: number;
  totalHorizonP90: number;
  selectedMetrics: ForecastMetrics;
  baselineMetrics: ForecastMetrics; // naive baseline
  allModelEvaluations: ModelEvaluation[];
  actualBacktest: number[]; // Last 12 actuals
  trackingSignal: number;
  driftStatus: 'stable' | 'watch' | 'drift_detected';
  daysSinceLastDemand: number;
  intermittencyRatio: number; // fraction of zero-demand weeks
}

export interface AlternativeEvaluated {
  action: RecommendedActionType;
  sourceDepotId?: string;
  unitCostUsd: number;
  leadTimeDays: number;
  feasible: boolean;
  rejectionReason?: string;
}

export interface Recommendation {
  id: string;
  runId: string;
  partId: string;
  depotId: string;
  sourceDepotId?: string;
  action: RecommendedActionType;
  quantity: number;
  currentOnHand: number;
  currentReserved: number;
  currentAvailable: number;
  projectedHorizonDemand: number;
  targetPosition: number;
  issueSummary: string;
  rationale: string;
  alternativesConsidered: AlternativeEvaluated[];
  constraintsApplied: string[];
  expectedCostUsd: number;
  baselineComparisonCostUsd: number;
  estimatedNetSavingsUsd: number;
  expectedServiceImpact: string;
  hospitalHoursProtected: number;
  uncertaintyRangeLabel: string;
  priorityScore: number; // Transparent deterministic formula
  priorityBreakdown: {
    criticalityWeight: number;
    stockoutExposureWeight: number;
    leadTimeRiskWeight: number;
    demandSignalWeight: number;
  };
  approvalStatus: ApprovalStatus;
  approvalNote?: string;
  approvedBy?: string;
  approvedAt?: string;
  createdAt: string;
}

export interface PartOptimizationSummary {
  partId: string;
  feasible: boolean;
  unmetUnits: number;
  totalCostBaselineUsd: number;
  totalCostOptimizedUsd: number;
  holdingCostUsd: number;
  procurementCostUsd: number;
  transferCostUsd: number;
  repairCostUsd: number;
  shortagePenaltyUsd: number;
  bindingConstraints: string[];
}

export interface OptimizationRun {
  runId: string;
  createdAt: string;
  status: 'optimal' | 'constrained_with_shortfall' | 'infeasible';
  budgetLimitUsd: number;
  budgetUsedUsd: number;
  planningHorizonWeeks: number;
  objectiveBaselineTotalUsd: number;
  objectiveOptimizedTotalUsd: number;
  projectedNetCostDeltaUsd: number; // Positive = savings
  baselineUnmetUnits: number;
  optimizedUnmetUnits: number;
  baselineHospitalHoursLost: number;
  optimizedHospitalHoursLost: number;
  hospitalHoursProtected: number;
  bindingConstraints: string[];
  infeasibilityReason?: string;
  partSummaries: PartOptimizationSummary[];
  recommendationsCount: number;
}

export type ScenarioPresetId =
  | 'normal_operations'
  | 'demand_surge'
  | 'supplier_delay'
  | 'depot_imbalance'
  | 'repair_disruption'
  | 'combined_disruption';

export interface SimulationConfig {
  scenarioId: ScenarioPresetId;
  scenarioName: string;
  description: string;
  horizonDays: number;
  replications: number;
  randomSeed: number;
  demandMultiplier: number;
  supplierLeadTimeMultiplier: number;
  repairTurnaroundMultiplier: number;
  transferTransitMultiplier: number;
  enableStockImbalanceShock: boolean;
  budgetLimitUsd: number;
}

export interface UncertaintyBand {
  p10: number;
  p50: number;
  p90: number;
  mean: number;
}

export interface PolicySimulationOutcome {
  policyName: 'Baseline (Local ROP)' | 'PARTS+ (Network Optimized)';
  fillRatePct: UncertaintyBand;
  stockoutEvents: UncertaintyBand;
  avgTimeToAvailabilityHours: UncertaintyBand;
  emergencyShipments: UncertaintyBand;
  hospitalDowntimeHours: UncertaintyBand;
  repeatVisits: UncertaintyBand;
  inventoryValueUsd: number;
  holdingCostUsd: UncertaintyBand;
  procurementCostUsd: UncertaintyBand;
  transferCostUsd: UncertaintyBand;
  repairCostUsd: UncertaintyBand;
  emergencyFreightCostUsd: UncertaintyBand;
  totalModelledCostUsd: UncertaintyBand;
}

export interface PartSimulationDelta {
  partId: string;
  partSku: string;
  description: string;
  baselineFillRatePct: number;
  optimizedFillRatePct: number;
  baselineCostUsd: number;
  optimizedCostUsd: number;
  costDeltaUsd: number; // Positive = savings
  limitationNote?: string;
}

export interface SimulationResult {
  simulationId: string;
  createdAt: string;
  config: SimulationConfig;
  baseline: PolicySimulationOutcome;
  optimized: PolicySimulationOutcome;
  deltas: {
    fillRatePts: number;
    stockoutEventsDelta: number;
    downtimeHoursSaved: number;
    emergencyShipmentsDelta: number;
    totalCostSavingsUsd: number;
    costSavingsPct: number;
  };
  partBreakdown: PartSimulationDelta[];
  honestLimitations: string[];
  driverExplanation: string;
  methodologyNote: string;
}

export type FinancialScenarioCase = 'low' | 'base' | 'high';

export interface FinancialAssumptions {
  scenarioCase: FinancialScenarioCase;
  adoptionRatePct: number; // 0-100
  annualGrossBenefitBaseUsd: number; // At 100% adoption, full scale
  workingCapitalReleaseBaseUsd: number; // One-time cash release at full adoption
  implementationInvestmentUsd: number; // Years 0-1 capex/setup
  annualOperatingCostUsd: number; // Ongoing platform/support OpEx
  discountRatePct: number; // WACC %
  forecastImprovementFactor: number; // 0.5-1.5 multiplier
  emergencyFreightReductionPct: number; // 0-60
  inventoryReductionPct: number; // 0-35
  hospitalScannerHoursPerYear: number; // Non-GE clinical benefit
  provenanceLabel: string;
}

export interface FinancialYearCashFlow {
  year: number;
  label: string;
  recurringBenefitUsd: number;
  workingCapitalReleaseUsd: number;
  investmentOutflowUsd: number;
  operatingCostOutflowUsd: number;
  netCashFlowUsd: number;
  discountedCashFlowUsd: number;
  cumulativeCashFlowUsd: number;
  cumulativeDiscountedUsd: number;
}

export interface FormulaAuditEntry {
  metric: string;
  formula: string;
  inputsUsed: string;
  valueFormatted: string;
  classification: 'GE Recurring P&L' | 'GE One-Time Cash' | 'Hospital Benefit' | 'Model Input';
  evidenceTag: EvidenceTag;
}

export interface FinancialModelOutput {
  assumptions: FinancialAssumptions;
  geAnnualGrossRecurringBenefitUsd: number;
  geAnnualNetRecurringBenefitUsd: number;
  geOneTimeWorkingCapitalReleaseUsd: number;
  totalInvestmentUsd: number;
  fiveYearNpvUsd: number;
  simplePaybackYears: number | null;
  breakEvenAdoptionPct: number;
  hospitalScannerHoursReturnedAnnual: number;
  cashFlows: FinancialYearCashFlow[];
  waterfall: Array<{
    name: string;
    valueUsd: number;
    type: 'start' | 'positive' | 'negative' | 'subtotal';
  }>;
  sensitivityCurve: Array<{
    adoptionPct: number;
    fiveYearNpvUsd: number;
    annualGrossBenefitUsd: number;
  }>;
  formulaLedger: FormulaAuditEntry[];
  missingSpreadsheetNotice: string;
}

export interface AuditRecord {
  id: string;
  timestamp: string;
  actor: string;
  category:
    | 'inventory_edit'
    | 'supplier_edit'
    | 'part_edit'
    | 'route_edit'
    | 'repair_edit'
    | 'settings_edit'
    | 'optimization_run'
    | 'simulation_run'
    | 'recommendation_decision'
    | 'signal_update'
    | 'dataset_reset';
  entityRef: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
  rationale?: string;
}

export interface CanonicalStore {
  version: string;
  seededAt: string;
  dataProvenance: string;
  equipmentModels: EquipmentModel[];
  hospitals: HospitalSite[];
  equipmentUnits: EquipmentUnit[];
  components: ComponentDef[];
  parts: Part[];
  depots: Depot[];
  inventory: InventoryRecord[];
  suppliers: Supplier[];
  transferRoutes: TransferRoute[];
  repairOptions: RepairOption[];
  serviceEvents: ServiceEvent[];
  weeklyDemand: WeeklyDemandSeries[];
  settings: PlanningSettings;
  forecasts: SeriesForecast[];
  latestOptimization: OptimizationRun;
  recommendations: Recommendation[];
  latestSimulation: SimulationResult;
  simulationHistory: SimulationResult[];
  auditLog: AuditRecord[];
}

export interface BootstrapPayload {
  store: CanonicalStore;
  financialDefault: FinancialModelOutput;
}

export interface DataUpdateResponse {
  store: CanonicalStore;
  recalculated: {
    forecastsUpdated: boolean;
    optimizationStatus: OptimizationRun['status'];
    recommendationsCount: number;
  };
}
