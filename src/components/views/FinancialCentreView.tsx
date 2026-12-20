import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Calculator } from 'lucide-react';
import {
  CanonicalStore,
  FinancialAssumptions,
  FinancialModelOutput,
  FinancialScenarioCase,
} from '../../../shared/types';
import { api } from '../../api';
import { formatCurrency } from '../../format';

interface FinancialCentreViewProps {
  store: CanonicalStore;
  initialModel: FinancialModelOutput;
}

export const FinancialCentreView: React.FC<FinancialCentreViewProps> = ({
  store,
  initialModel,
}) => {
  const [model, setModel] = useState<FinancialModelOutput>(initialModel);
  const [assumptions, setAssumptions] = useState<FinancialAssumptions>(initialModel.assumptions);
  const [presets, setPresets] = useState<Record<FinancialScenarioCase, FinancialAssumptions> | null>(
    null
  );
  const [calculating, setCalculating] = useState(false);

  useEffect(() => {
    api.getFinancialPresets().then((res) => setPresets(res.presets)).catch(() => {});
  }, []);

  const recalc = async (next: FinancialAssumptions) => {
    setAssumptions(next);
    setCalculating(true);
    try {
      const output = await api.calculateFinancial(next);
      setModel(output);
    } catch {
      // keep previous display on transient error
    } finally {
      setCalculating(false);
    }
  };

  const handlePreset = (key: FinancialScenarioCase) => {
    if (!presets) return;
    recalc(presets[key]);
  };

  const waterfallData = model.waterfall.map((w) => ({
    name: w.name,
    value: Number((w.valueUsd / 1_000_000).toFixed(2)),
    type: w.type,
  }));

  const sensitivityData = model.sensitivityCurve.map((pt) => ({
    adoption: `${pt.adoptionPct}%`,
    adoptionPct: pt.adoptionPct,
    npvM: Number((pt.fiveYearNpvUsd / 1_000_000).toFixed(2)),
  }));

  const pilotAnnualizedSavings = store.latestOptimization.projectedNetCostDeltaUsd * (52 / Math.max(1, store.latestOptimization.planningHorizonWeeks));

  return (
    <div className="space-y-6">
      {/* Missing Spreadsheet Governance Banner */}
      <section className="px-5 py-4 bg-[#fffbeb] border border-[#fde68a] rounded-md flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-[#b45309] shrink-0 mt-0.5" />
        <div className="text-xs text-[#92400e] space-y-1">
          <p className="font-semibold">
            Illustrative Provisional Business Case — Original Excel Spreadsheet Missing
          </p>
          <p>{model.missingSpreadsheetNotice}</p>
        </div>
      </section>

      {/* Low / Base / High Scenario Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#17171f]">
            Enterprise scale-up financial model (team calculations [C]/[A])
          </h2>
          <p className="text-xs text-[#525263]">
            Recurring P&L savings, one-time working-capital release, and hospital clinical hours are strictly separated (no double-counting).
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#ececf2] rounded-md shrink-0">
          {(['low', 'base', 'high'] as FinancialScenarioCase[]).map((c) => (
            <button
              key={c}
              onClick={() => handlePreset(c)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer capitalize ${
                assumptions.scenarioCase === c
                  ? 'bg-white text-[#5e22a6] shadow-xs'
                  : 'text-[#525263] hover:text-[#17171f]'
              }`}
            >
              {c} case
            </button>
          ))}
        </div>
      </div>

      {/* Separated GE Financial vs Working Capital vs Hospital Clinical Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 bg-white border border-[#e2e2ea] rounded-md divide-y sm:divide-y-0 sm:divide-x divide-[#e2e2ea]">
        <div className="p-4">
          <p className="text-[11px] font-medium text-[#525263]">GE recurring benefit / yr [C]</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#17171f]">
            {formatCurrency(model.geAnnualGrossRecurringBenefitUsd, true)}
          </p>
          <p className="text-[11px] text-[#6e6e80] mt-1">
            Gross · Net {formatCurrency(model.geAnnualNetRecurringBenefitUsd, true)}/yr
          </p>
        </div>

        <div className="p-4">
          <p className="text-[11px] font-medium text-[#525263]">One-time WC release [C]</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#1d4ed8]">
            {formatCurrency(model.geOneTimeWorkingCapitalReleaseUsd, true)}
          </p>
          <p className="text-[11px] text-[#6e6e80] mt-1">Balance sheet cash · not P&L</p>
        </div>

        <div className="p-4">
          <p className="text-[11px] font-medium text-[#525263]">5-Year Discounted NPV [C]</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              model.fiveYearNpvUsd >= 0 ? 'text-[#15803d]' : 'text-[#b91c1c]'
            }`}
          >
            {formatCurrency(model.fiveYearNpvUsd, true)}
          </p>
          <p className="text-[11px] text-[#6e6e80] mt-1">
            Inv {formatCurrency(model.totalInvestmentUsd, true)} · WACC {assumptions.discountRatePct}%
          </p>
        </div>

        <div className="p-4">
          <p className="text-[11px] font-medium text-[#525263]">Break-even adoption [C]</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#17171f]">
            {model.breakEvenAdoptionPct}%
          </p>
          <p className="text-[11px] text-[#6e6e80] mt-1">
            Payback {model.simplePaybackYears ? `${model.simplePaybackYears} yrs` : '>5 yrs'}
          </p>
        </div>

        <div className="p-4 bg-[#faf8fd]">
          <p className="text-[11px] font-semibold text-[#5e22a6]">Hospital benefit (non-GE) [A]</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#5e22a6]">
            {model.hospitalScannerHoursReturnedAnnual.toLocaleString()}
          </p>
          <p className="text-[11px] text-[#6e6e80] mt-1">Scanner-hrs/yr · excluded from NPV</p>
        </div>
      </section>

      {/* Interactive Assumptions Panel */}
      <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#17171f] flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#5e22a6]" />
            Editable model assumptions
          </h3>
          {calculating && <span className="text-xs text-[#6e6e80]">Recalculating…</span>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 text-xs">
          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Planner adoption rate</span>
              <span className="font-mono font-semibold text-[#5e22a6]">{assumptions.adoptionRatePct}%</span>
            </div>
            <input
              type="range"
              min={15}
              max={100}
              step={1}
              value={assumptions.adoptionRatePct}
              onChange={(e) => recalc({ ...assumptions, adoptionRatePct: Number(e.target.value) })}
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Forecast accuracy factor</span>
              <span className="font-mono font-semibold text-[#5e22a6]">
                {assumptions.forecastImprovementFactor.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={assumptions.forecastImprovementFactor}
              onChange={(e) =>
                recalc({ ...assumptions, forecastImprovementFactor: Number(e.target.value) })
              }
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Inventory reduction</span>
              <span className="font-mono font-semibold text-[#5e22a6]">
                {assumptions.inventoryReductionPct}%
              </span>
            </div>
            <input
              type="range"
              min={4}
              max={28}
              step={1}
              value={assumptions.inventoryReductionPct}
              onChange={(e) =>
                recalc({ ...assumptions, inventoryReductionPct: Number(e.target.value) })
              }
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between">
              <span className="font-medium text-[#17171f]">Emergency freight reduction</span>
              <span className="font-mono font-semibold text-[#5e22a6]">
                {assumptions.emergencyFreightReductionPct}%
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={55}
              step={1}
              value={assumptions.emergencyFreightReductionPct}
              onChange={(e) =>
                recalc({ ...assumptions, emergencyFreightReductionPct: Number(e.target.value) })
              }
              className="w-full accent-[#5e22a6]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-[#17171f] block">Discount rate (WACC %)</span>
            <input
              type="number"
              min={3}
              max={20}
              step={0.5}
              value={assumptions.discountRatePct}
              onChange={(e) => recalc({ ...assumptions, discountRatePct: Number(e.target.value) })}
              className="w-full px-2.5 py-1.5 font-mono border border-[#c9c9d6] rounded"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-[#17171f] block">Implementation investment ($)</span>
            <input
              type="number"
              min={1000000}
              step={500000}
              value={assumptions.implementationInvestmentUsd}
              onChange={(e) =>
                recalc({ ...assumptions, implementationInvestmentUsd: Number(e.target.value) })
              }
              className="w-full px-2.5 py-1.5 font-mono border border-[#c9c9d6] rounded"
            />
          </label>

          <label className="space-y-1">
            <span className="font-medium text-[#17171f] block">Annual operating cost ($)</span>
            <input
              type="number"
              min={250000}
              step={100000}
              value={assumptions.annualOperatingCostUsd}
              onChange={(e) =>
                recalc({ ...assumptions, annualOperatingCostUsd: Number(e.target.value) })
              }
              className="w-full px-2.5 py-1.5 font-mono border border-[#c9c9d6] rounded"
            />
          </label>

          <div className="p-3 bg-[#f7f7fa] border border-[#e2e2ea] rounded">
            <p className="text-[11px] font-medium text-[#525263]">Live 4-depot CT pilot delta</p>
            <p className="font-mono text-sm font-semibold text-[#17171f] mt-0.5">
              {formatCurrency(pilotAnnualizedSavings, true)} / yr eq.
            </p>
            <p className="text-[10px] text-[#6e6e80]">Annualized from current solver run</p>
          </div>
        </div>
      </section>

      {/* Waterfall & Break-Even Sensitivity Curve */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#17171f]">
              5-year discounted NPV bridge ($M)
            </h3>
            <p className="text-xs text-[#6e6e80]">
              Shows present value of investment, OpEx, recurring savings, and conservative WC economic value.
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={waterfallData} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ececf2" />
                <XAxis dataKey="name" tick={{ fontSize: 10.5, fill: '#525263' }} interval={0} />
                <YAxis tick={{ fontSize: 11, fill: '#525263' }} tickFormatter={(v) => `$${v}M`} />
                <ReferenceLine y={0} stroke="#17171f" strokeWidth={1} />
                <Tooltip
                  formatter={(v) => `$${Number(v ?? 0).toFixed(2)}M`}
                  contentStyle={{ fontSize: 12, borderColor: '#e2e2ea' }}
                />
                <Bar dataKey="value" radius={[3, 3, 0, 0]}>
                  {waterfallData.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={
                        entry.type === 'subtotal'
                          ? '#5e22a6'
                          : entry.type === 'negative'
                            ? '#b91c1c'
                            : '#15803d'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#17171f]">
              Adoption rate sensitivity vs. 5-year NPV ($M)
            </h3>
            <p className="text-xs text-[#6e6e80]">
              Break-even adoption threshold: <span className="font-mono font-semibold text-[#17171f]">{model.breakEvenAdoptionPct}%</span> of recommendations acted upon.
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sensitivityData} margin={{ top: 8, right: 16, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ececf2" />
                <XAxis dataKey="adoption" tick={{ fontSize: 11, fill: '#525263' }} />
                <YAxis tick={{ fontSize: 11, fill: '#525263' }} tickFormatter={(v) => `$${v}M`} />
                <ReferenceLine y={0} stroke="#b91c1c" strokeDasharray="4 3" />
                <Tooltip
                  formatter={(v) => [`$${Number(v ?? 0).toFixed(2)}M`, '5-Year NPV']}
                  contentStyle={{ fontSize: 12, borderColor: '#e2e2ea' }}
                />
                <Line
                  type="monotone"
                  dataKey="npvM"
                  stroke="#5e22a6"
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: '#5e22a6' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* 5-Year Cash Flow & Formula Audit Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#e2e2ea]">
            <h3 className="text-sm font-semibold text-[#17171f]">5-year cash-flow schedule</h3>
          </div>
          <div className="overflow-x-auto table-scroll">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] text-[#525263] font-medium">
                  <th className="py-2.5 px-4">Year</th>
                  <th className="py-2.5 px-3 text-right">Recurring</th>
                  <th className="py-2.5 px-3 text-right">One-time WC</th>
                  <th className="py-2.5 px-3 text-right">Inv + OpEx</th>
                  <th className="py-2.5 px-4 text-right">Disc. CF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ececf2] font-mono tabular-nums">
                {model.cashFlows.map((cf) => (
                  <tr key={cf.year} className="hover:bg-[#faf9fd]">
                    <td className="py-2.5 px-4 font-sans font-medium text-[#17171f]">{cf.label}</td>
                    <td className="py-2.5 px-3 text-right text-[#15803d]">
                      {formatCurrency(cf.recurringBenefitUsd, true)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#1d4ed8]">
                      {formatCurrency(cf.workingCapitalReleaseUsd, true)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#b91c1c]">
                      {formatCurrency(cf.investmentOutflowUsd + cf.operatingCostOutflowUsd, true)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-semibold ${
                        cf.discountedCashFlowUsd >= 0 ? 'text-[#15803d]' : 'text-[#b91c1c]'
                      }`}
                    >
                      {formatCurrency(cf.discountedCashFlowUsd, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#e2e2ea]">
            <h3 className="text-sm font-semibold text-[#17171f]">Formula audit ledger</h3>
          </div>
          <div className="divide-y divide-[#ececf2] text-xs">
            {model.formulaLedger.map((entry, idx) => (
              <div key={idx} className="px-5 py-3 flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="font-semibold text-[#17171f]">
                    {entry.metric}{' '}
                    <span className="font-mono text-[#5e22a6]">[{entry.evidenceTag}]</span>
                  </p>
                  <p className="font-mono text-[11px] text-[#525263]">{entry.formula}</p>
                  <p className="text-[11px] text-[#6e6e80]">{entry.inputsUsed}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono font-semibold text-[#17171f]">{entry.valueFormatted}</p>
                  <p className="text-[10px] text-[#6e6e80]">{entry.classification}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
