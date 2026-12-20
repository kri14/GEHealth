import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, Play, RotateCcw } from 'lucide-react';
import { CanonicalStore, ScenarioPresetId, SimulationResult } from '../../../shared/types';
import { api } from '../../api';
import { formatCurrency } from '../../format';

interface ScenarioLabViewProps {
  store: CanonicalStore;
  onStoreUpdate: (store: CanonicalStore, toastMessage: string) => void;
}

const PRESET_LIST: Array<{
  id: ScenarioPresetId;
  label: string;
  demand: number;
  supplier: number;
  repair: number;
  transit: number;
  imbalance: boolean;
}> = [
  { id: 'normal_operations', label: 'Normal Operations', demand: 1.0, supplier: 1.0, repair: 1.0, transit: 1.0, imbalance: false },
  { id: 'demand_surge', label: 'Demand Surge (+45%)', demand: 1.45, supplier: 1.15, repair: 1.1, transit: 1.0, imbalance: false },
  { id: 'supplier_delay', label: 'Supplier Delay (2.2×)', demand: 1.0, supplier: 2.2, repair: 1.05, transit: 1.1, imbalance: false },
  { id: 'depot_imbalance', label: 'Depot Stock Imbalance', demand: 1.15, supplier: 1.1, repair: 1.0, transit: 1.0, imbalance: true },
  { id: 'repair_disruption', label: 'Repair Disruption (2.5×)', demand: 1.05, supplier: 1.0, repair: 2.5, transit: 1.0, imbalance: false },
  { id: 'combined_disruption', label: 'Combined Stress Test', demand: 1.35, supplier: 1.8, repair: 1.9, transit: 1.3, imbalance: true },
];

export const ScenarioLabView: React.FC<ScenarioLabViewProps> = ({ store, onStoreUpdate }) => {
  const sim: SimulationResult = store.latestSimulation;

  const [scenarioId, setScenarioId] = useState<ScenarioPresetId>(sim.config.scenarioId);
  const [demandMult, setDemandMult] = useState<number>(sim.config.demandMultiplier);
  const [supplierMult, setSupplierMult] = useState<number>(sim.config.supplierLeadTimeMultiplier);
  const [repairMult, setRepairMult] = useState<number>(sim.config.repairTurnaroundMultiplier);
  const [transitMult, setTransitMult] = useState<number>(sim.config.transferTransitMultiplier);
  const [imbalanceShock, setImbalanceShock] = useState<boolean>(sim.config.enableStockImbalanceShock);
  const [replications, setReplications] = useState<number>(sim.config.replications);
  const [randomSeed, setRandomSeed] = useState<number>(sim.config.randomSeed);
  const [horizonDays, setHorizonDays] = useState<number>(sim.config.horizonDays);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectPreset = (p: (typeof PRESET_LIST)[number]) => {
    setScenarioId(p.id);
    setDemandMult(p.demand);
    setSupplierMult(p.supplier);
    setRepairMult(p.repair);
    setTransitMult(p.transit);
    setImbalanceShock(p.imbalance);
  };

  const handleRunSimulation = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await api.runSimulation({
        scenarioId,
        demandMultiplier: demandMult,
        supplierLeadTimeMultiplier: supplierMult,
        repairTurnaroundMultiplier: repairMult,
        transferTransitMultiplier: transitMult,
        enableStockImbalanceShock: imbalanceShock,
        replications,
        randomSeed,
        horizonDays,
      });
      onStoreUpdate(
        res.store,
        `Simulation "${res.result.config.scenarioName}" completed (${replications} paired Monte Carlo runs, seed ${randomSeed}).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setRunning(false);
    }
  };

  const costBreakdownChart = [
    {
      metric: 'Holding',
      Baseline: Math.round(sim.baseline.holdingCostUsd.mean),
      'PARTS+': Math.round(sim.optimized.holdingCostUsd.mean),
    },
    {
      metric: 'Transfers',
      Baseline: Math.round(sim.baseline.transferCostUsd.mean),
      'PARTS+': Math.round(sim.optimized.transferCostUsd.mean),
    },
    {
      metric: 'Repair/Refurb',
      Baseline: Math.round(sim.baseline.repairCostUsd.mean),
      'PARTS+': Math.round(sim.optimized.repairCostUsd.mean),
    },
    {
      metric: 'Emergency Freight',
      Baseline: Math.round(sim.baseline.emergencyFreightCostUsd.mean),
      'PARTS+': Math.round(sim.optimized.emergencyFreightCostUsd.mean),
    },
  ];

  const opsComparisonChart = [
    {
      metric: 'Fill Rate (%)',
      Baseline: sim.baseline.fillRatePct.mean,
      'PARTS+': sim.optimized.fillRatePct.mean,
    },
    {
      metric: 'Stock-out Events',
      Baseline: sim.baseline.stockoutEvents.mean,
      'PARTS+': sim.optimized.stockoutEvents.mean,
    },
    {
      metric: 'Emergency Shipments',
      Baseline: sim.baseline.emergencyShipments.mean,
      'PARTS+': sim.optimized.emergencyShipments.mean,
    },
    {
      metric: 'Avg Wait (hrs)',
      Baseline: sim.baseline.avgTimeToAvailabilityHours.mean,
      'PARTS+': sim.optimized.avgTimeToAvailabilityHours.mean,
    },
  ];

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="px-4 py-3 bg-[#fef2f2] border border-[#fecaca] rounded-md text-xs text-[#991b1b]">
          {errorMsg}
        </div>
      )}

      {/* Scenario Controls */}
      <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#17171f]">
              Discrete-event Monte Carlo scenario runner
            </h2>
            <p className="text-xs text-[#525263] mt-0.5">
              Compares Baseline (local ROP, no lateral transfer) vs PARTS+ under identical paired random demand and lead-time shocks.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => selectPreset(PRESET_LIST[0])}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#525263] bg-[#f2f2f6] hover:bg-[#e5e5ef] rounded cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset sliders
            </button>
            <button
              onClick={handleRunSimulation}
              disabled={running}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#5e22a6] hover:bg-[#4b1987] rounded cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" /> {running ? 'Simulating…' : 'Run simulation'}
            </button>
          </div>
        </div>

        {/* Preset Buttons */}
        <div className="flex flex-wrap gap-1.5">
          {PRESET_LIST.map((p) => (
            <button
              key={p.id}
              onClick={() => selectPreset(p)}
              className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                scenarioId === p.id
                  ? 'bg-[#f5f1fa] border-[#5e22a6] text-[#391068]'
                  : 'bg-white border-[#d6d6e2] text-[#525263] hover:text-[#17171f]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Adjustable Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-2 border-t border-[#ececf2] text-xs">
          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Demand multiplier</span>
              <span className="font-mono font-semibold text-[#5e22a6]">{demandMult.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2.2}
              step={0.05}
              value={demandMult}
              onChange={(e) => setDemandMult(Number(e.target.value))}
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Supplier lead-time mult.</span>
              <span className="font-mono font-semibold text-[#5e22a6]">{supplierMult.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.7}
              max={3.0}
              step={0.05}
              value={supplierMult}
              onChange={(e) => setSupplierMult(Number(e.target.value))}
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Repair turnaround mult.</span>
              <span className="font-mono font-semibold text-[#5e22a6]">{repairMult.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.7}
              max={3.0}
              step={0.05}
              value={repairMult}
              onChange={(e) => setRepairMult(Number(e.target.value))}
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Transfer transit mult.</span>
              <span className="font-mono font-semibold text-[#5e22a6]">{transitMult.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.7}
              max={2.5}
              step={0.05}
              value={transitMult}
              onChange={(e) => setTransitMult(Number(e.target.value))}
              className="w-full accent-[#5e22a6]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-[#525263] pt-1">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={imbalanceShock}
              onChange={(e) => setImbalanceShock(e.target.checked)}
              className="accent-[#5e22a6]"
            />
            Northeast demand imbalance shock (+55% NE load)
          </label>
          <label className="flex items-center gap-2">
            Horizon (days)
            <input
              type="number"
              min={30}
              max={180}
              value={horizonDays}
              onChange={(e) => setHorizonDays(Number(e.target.value))}
              className="w-16 px-2 py-1 font-mono border border-[#c9c9d6] rounded text-[#17171f]"
            />
          </label>
          <label className="flex items-center gap-2">
            Replications
            <input
              type="number"
              min={10}
              max={100}
              value={replications}
              onChange={(e) => setReplications(Number(e.target.value))}
              className="w-16 px-2 py-1 font-mono border border-[#c9c9d6] rounded text-[#17171f]"
            />
          </label>
          <label className="flex items-center gap-2">
            Seed
            <input
              type="number"
              value={randomSeed}
              onChange={(e) => setRandomSeed(Number(e.target.value))}
              className="w-28 px-2 py-1 font-mono border border-[#c9c9d6] rounded text-[#17171f]"
            />
          </label>
        </div>
      </section>

      {/* Outcome Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#e2e2ea] rounded-md divide-y sm:divide-y-0 sm:divide-x divide-[#e2e2ea]">
        <div className="p-5">
          <p className="text-xs text-[#525263]">Mean fill rate delta</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              sim.deltas.fillRatePts >= 0 ? 'text-[#15803d]' : 'text-[#b91c1c]'
            }`}
          >
            {sim.deltas.fillRatePts >= 0 ? '+' : ''}
            {sim.deltas.fillRatePts} pts
          </p>
          <p className="text-xs text-[#6e6e80] font-mono mt-1">
            {sim.baseline.fillRatePct.mean}% → {sim.optimized.fillRatePct.mean}%
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#525263]">Total modelled cost savings</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              sim.deltas.totalCostSavingsUsd >= 0 ? 'text-[#15803d]' : 'text-[#b91c1c]'
            }`}
          >
            {sim.deltas.totalCostSavingsUsd >= 0 ? '+' : ''}
            {formatCurrency(sim.deltas.totalCostSavingsUsd, true)}
          </p>
          <p className="text-xs text-[#6e6e80] font-mono mt-1">
            {sim.deltas.costSavingsPct}% vs baseline ({sim.config.horizonDays}d)
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#525263]">Emergency shipments avoided</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#17171f]">
            {sim.deltas.emergencyShipmentsDelta.toFixed(1)}
          </p>
          <p className="text-xs text-[#6e6e80] font-mono mt-1">
            P10–P90: {sim.optimized.emergencyShipments.p10}–{sim.optimized.emergencyShipments.p90} (PARTS+)
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#525263]">Hospital downtime avoided</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#5e22a6]">
            {sim.deltas.downtimeHoursSaved.toFixed(0)} hrs
          </p>
          <p className="text-xs text-[#6e6e80] mt-1">
            Clinical impact · excluded from GE P&L
          </p>
        </div>
      </section>

      {/* Driver Explanation + Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[#17171f]">
              Cost composition comparison (mean USD, {sim.config.horizonDays}d)
            </h3>
            <p className="text-xs text-[#6e6e80]">
              Shows trade-off between proactive transfer/repair spend and avoided emergency freight.
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={costBreakdownChart} margin={{ top: 8, right: 12, left: 6, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ececf2" />
                <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#525263' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#525263' }}
                  tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  formatter={(v) => formatCurrency(Number(v ?? 0))}
                  contentStyle={{ fontSize: 12, borderColor: '#e2e2ea' }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Baseline" fill="#9c9cb0" radius={[3, 3, 0, 0]} />
                <Bar dataKey="PARTS+" fill="#5e22a6" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[#17171f]">
              Operational service performance (mean across {sim.config.replications} runs)
            </h3>
            <p className="text-xs text-[#6e6e80]">
              Run ID <span className="font-mono">{sim.simulationId}</span> · Seed{' '}
              <span className="font-mono">{sim.config.randomSeed}</span>
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={opsComparisonChart} margin={{ top: 8, right: 12, left: 6, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ececf2" />
                <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#525263' }} />
                <YAxis tick={{ fontSize: 11, fill: '#525263' }} />
                <Tooltip contentStyle={{ fontSize: 12, borderColor: '#e2e2ea' }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Baseline" fill="#9c9cb0" radius={[3, 3, 0, 0]} />
                <Bar dataKey="PARTS+" fill="#5e22a6" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Explanation & Honest Limitations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-3">
          <h3 className="text-sm font-semibold text-[#17171f]">Why outcomes changed</h3>
          <p className="text-xs text-[#525263] leading-relaxed">{sim.driverExplanation}</p>

          <div className="pt-3 border-t border-[#ececf2] space-y-2 text-xs">
            <h4 className="font-semibold text-[#17171f] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-[#b45309]" />
              Honest limitations observed
            </h4>
            <ul className="list-disc pl-4 space-y-1.5 text-[#525263]">
              {sim.honestLimitations.map((lim, i) => (
                <li key={i}>{lim}</li>
              ))}
            </ul>
          </div>
          <p className="text-[11px] text-[#6e6e80] pt-2 border-t border-[#ececf2]">
            {sim.methodologyNote}
          </p>
        </section>

        <section className="lg:col-span-2 bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#e2e2ea]">
            <h3 className="text-sm font-semibold text-[#17171f]">
              Per-part simulation delta (showing both gains & limited cases)
            </h3>
          </div>
          <div className="overflow-x-auto table-scroll">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] font-medium text-[#525263]">
                  <th className="py-2.5 px-4">Part SKU</th>
                  <th className="py-2.5 px-3 text-right">Base fill</th>
                  <th className="py-2.5 px-3 text-right">PARTS+ fill</th>
                  <th className="py-2.5 px-3 text-right">Cost delta</th>
                  <th className="py-2.5 px-4">Limitation / note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ececf2]">
                {sim.partBreakdown.map((p) => (
                  <tr key={p.partId} className="hover:bg-[#faf9fd]">
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#17171f]">{p.partSku}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#525263]">
                      {p.baselineFillRatePct}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#17171f]">
                      {p.optimizedFillRatePct}%
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                        p.costDeltaUsd > 0
                          ? 'text-[#15803d]'
                          : p.costDeltaUsd < 0
                            ? 'text-[#b91c1c]'
                            : 'text-[#6e6e80]'
                      }`}
                    >
                      {p.costDeltaUsd > 0 ? '+' : ''}
                      {formatCurrency(p.costDeltaUsd)}
                    </td>
                    <td className="py-2.5 px-4 text-[#525263]">
                      {p.limitationNote ?? 'Net improvement via lateral pooling'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
