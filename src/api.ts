import {
  BootstrapPayload,
  CanonicalStore,
  FinancialAssumptions,
  FinancialModelOutput,
  ScenarioPresetId,
  SimulationConfig,
  SimulationResult,
} from '../shared/types';

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // ignore json parse error
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  bootstrap: () => requestJson<BootstrapPayload>('/api/bootstrap'),

  getScenarioPresets: () =>
    requestJson<{ presets: Record<ScenarioPresetId, Omit<SimulationConfig, 'budgetLimitUsd'>> }>(
      '/api/scenarios/presets'
    ),

  getFinancialPresets: () =>
    requestJson<{ presets: Record<'low' | 'base' | 'high', FinancialAssumptions> }>(
      '/api/financial/presets'
    ),

  calculateFinancial: (assumptions: FinancialAssumptions) =>
    requestJson<FinancialModelOutput>('/api/financial/calculate', {
      method: 'POST',
      body: JSON.stringify(assumptions),
    }),

  updateInventory: (payload: {
    partId: string;
    depotId: string;
    onHandQty?: number;
    reservedQty?: number;
    reorderPoint?: number;
    safetyStock?: number;
    rationale?: string;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/inventory', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updatePart: (payload: {
    partId: string;
    leadTimeDays?: number;
    criticality?: 'critical' | 'high' | 'standard';
    unitCostUsd?: number;
    moq?: number;
    rationale?: string;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/parts', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateSupplier: (payload: {
    supplierId: string;
    reliabilityPct?: number;
    defaultLeadTimeDays?: number;
    monthlyCapacityUnits?: number;
    rationale?: string;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/suppliers', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateRepair: (payload: {
    partId: string;
    turnaroundDays?: number;
    unitCostUsd?: number;
    yieldRate?: number;
    availableCoresAtCenter?: number;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/repair', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateRoute: (payload: {
    routeId: string;
    transitDays?: number;
    unitTransferCostUsd?: number;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/routes', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateSettings: (payload: {
    procurementBudgetUsd?: number;
    planningHorizonWeeks?: number;
    targetServiceLevelPct?: number;
    emergencyFreightCostPerUnitUsd?: number;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateEquipmentSignal: (payload: {
    equipmentId: string;
    alertSeverity: 'none' | 'advisory' | 'elevated' | 'urgent';
    alertComponentId?: string;
    alertSummary?: string;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/equipment/signal', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  appendDemand: (payload: { partId: string; depotId: string; latestWeekQty: number }) =>
    requestJson<{ store: CanonicalStore }>('/api/demand/append', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rerunOptimization: () =>
    requestJson<{ store: CanonicalStore }>('/api/optimize', {
      method: 'POST',
    }),

  decideRecommendation: (payload: {
    recommendationId: string;
    decision: 'approved' | 'rejected' | 'pending';
    approvedBy: string;
    note?: string;
  }) =>
    requestJson<{ store: CanonicalStore }>('/api/recommendations/decision', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runSimulation: (payload: Partial<SimulationConfig> & { scenarioId: ScenarioPresetId }) =>
    requestJson<{ result: SimulationResult; store: CanonicalStore }>('/api/simulations/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetDemoData: () =>
    requestJson<BootstrapPayload>('/api/reset', {
      method: 'POST',
    }),
};
