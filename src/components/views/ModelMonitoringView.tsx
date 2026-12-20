import React, { useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CanonicalStore } from '../../../shared/types';
import { formatDateTime, formatDemandPattern, formatModelName } from '../../format';

interface ModelMonitoringViewProps {
  store: CanonicalStore;
}

export const ModelMonitoringView: React.FC<ModelMonitoringViewProps> = ({ store }) => {
  const [subTab, setSubTab] = useState<'forecasts' | 'audit' | 'governance'>('forecasts');
  const [selectedPartId, setSelectedPartId] = useState<string>('PRT-101');
  const [selectedDepotId, setSelectedDepotId] = useState<string>('DEP-NE');

  const forecast = useMemo(() => {
    return (
      store.forecasts.find(
        (f) => f.partId === selectedPartId && f.depotId === selectedDepotId
      ) ?? store.forecasts[0]
    );
  }, [store.forecasts, selectedPartId, selectedDepotId]);

  const series = useMemo(() => {
    return store.weeklyDemand.find(
      (w) => w.partId === forecast.partId && w.depotId === forecast.depotId
    );
  }, [store.weeklyDemand, forecast]);

  // Combine last 16 actual weeks + forecast horizon weeks with P10-P90 band
  const chartData = useMemo(() => {
    const out: Array<{
      label: string;
      actual?: number;
      forecast?: number;
      bandBase?: number;
      bandWidth?: number;
    }> = [];
    if (series) {
      const startIdx = Math.max(0, series.weeks.length - 16);
      const btStart = series.weeks.length - forecast.backtestWindowWeeks;
      const selectedEval = forecast.allModelEvaluations.find(
        (e) => e.model === forecast.selectedModel
      );
      for (let i = startIdx; i < series.weeks.length; i++) {
        const btIdx = i - btStart;
        out.push({
          label: `W${i + 1}`,
          actual: series.weeks[i],
          forecast: btIdx >= 0 && selectedEval ? selectedEval.backtestPredictions[btIdx] : undefined,
        });
      }
    }
    forecast.weeklyPointForecast.forEach((p, idx) => {
      const low = forecast.weeklyP10[idx];
      const high = forecast.weeklyP90[idx];
      out.push({
        label: `F+${idx + 1}`,
        forecast: p,
        bandBase: low,
        bandWidth: Number(Math.max(0, high - low).toFixed(2)),
      });
    });
    return out;
  }, [series, forecast]);

  const driftCount = store.forecasts.filter((f) => f.driftStatus === 'drift_detected').length;
  const watchCount = store.forecasts.filter((f) => f.driftStatus === 'watch').length;
  const avgMaseValid = store.forecasts
    .map((f) => f.selectedMetrics.mase)
    .filter((m): m is number => m !== null);
  const meanMase =
    avgMaseValid.length > 0
      ? (avgMaseValid.reduce((s, v) => s + v, 0) / avgMaseValid.length).toFixed(2)
      : '—';

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-[#ececf2] rounded-md">
          <button
            onClick={() => setSubTab('forecasts')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              subTab === 'forecasts' ? 'bg-white text-[#5e22a6] shadow-xs' : 'text-[#525263]'
            }`}
          >
            Forecasting & backtest
          </button>
          <button
            onClick={() => setSubTab('audit')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              subTab === 'audit' ? 'bg-white text-[#5e22a6] shadow-xs' : 'text-[#525263]'
            }`}
          >
            Audit trail ({store.auditLog.length})
          </button>
          <button
            onClick={() => setSubTab('governance')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              subTab === 'governance' ? 'bg-white text-[#5e22a6] shadow-xs' : 'text-[#525263]'
            }`}
          >
            Evidence & validation questions
          </button>
        </div>

        <span className="text-xs text-[#6e6e80] font-mono">
          {store.forecasts.length} series · Mean MASE {meanMase} · {driftCount} drift / {watchCount} watch
        </span>
      </div>

      {subTab === 'forecasts' && (
        <div className="space-y-6">
          {/* Selector & Chart */}
          <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#17171f]">
                  Actual demand vs. rolling-origin forecast & P10–P90 interval
                </h2>
                <p className="text-xs text-[#525263] mt-0.5">
                  Selected: <strong className="text-[#5e22a6]">{formatModelName(forecast.selectedModel)}</strong> ·{' '}
                  Pattern: {formatDemandPattern(forecast.demandPattern)} · Drift tracking signal:{' '}
                  <span className="font-mono font-semibold">{forecast.trackingSignal}</span> (
                  {forecast.driftStatus === 'drift_detected'
                    ? 'Drift detected'
                    : forecast.driftStatus === 'watch'
                      ? 'Watch'
                      : 'Stable'}
                  )
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  value={selectedPartId}
                  onChange={(e) => setSelectedPartId(e.target.value)}
                  aria-label="Select part for forecast chart"
                  className="px-3 py-1.5 text-xs bg-white border border-[#c9c9d6] rounded text-[#17171f] cursor-pointer"
                >
                  {store.parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} ({formatDemandPattern(p.demandPattern)})
                    </option>
                  ))}
                </select>
                <select
                  value={selectedDepotId}
                  onChange={(e) => setSelectedDepotId(e.target.value)}
                  aria-label="Select depot for forecast chart"
                  className="px-3 py-1.5 text-xs bg-white border border-[#c9c9d6] rounded text-[#17171f] cursor-pointer"
                >
                  {store.depots.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.city}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#ececf2" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#525263' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#525263' }} allowDecimals={true} />
                  <Tooltip contentStyle={{ fontSize: 12, borderColor: '#e2e2ea' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area
                    type="monotone"
                    dataKey="bandBase"
                    stackId="pi"
                    stroke="none"
                    fill="transparent"
                    legendType="none"
                  />
                  <Area
                    type="monotone"
                    dataKey="bandWidth"
                    stackId="pi"
                    name="P10–P90 Interval"
                    stroke="#d4c4ea"
                    fill="#ede6f7"
                    fillOpacity={0.75}
                  />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    name="Actual Demand"
                    stroke="#17171f"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="forecast"
                    name={`Forecast (${formatModelName(forecast.selectedModel)})`}
                    stroke="#5e22a6"
                    strokeWidth={2.2}
                    strokeDasharray="5 3"
                    dot={{ r: 2.5 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <p className="text-xs text-[#525263] bg-[#f7f7fa] border border-[#e2e2ea] rounded p-3">
              <strong>Selection rationale:</strong> {forecast.selectionRationale}{' '}
              Intermittency ratio: <span className="font-mono">{Math.round(forecast.intermittencyRatio * 100)}%</span> zero-demand weeks · Days since last demand: <span className="font-mono">{forecast.daysSinceLastDemand}d</span>.
            </p>
          </section>

          {/* 6-Model Backtest Comparison Table */}
          <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#e2e2ea]">
              <h3 className="text-sm font-semibold text-[#17171f]">
                Time-aware 12-week rolling-origin backtest comparison (no future leakage)
              </h3>
              <p className="text-xs text-[#525263]">
                MAPE is intentionally excluded due to zero-demand periods; WAPE, MASE, RMSE, Bias, and Pinball Loss are reported.
              </p>
            </div>
            <div className="overflow-x-auto table-scroll">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] font-medium text-[#525263]">
                    <th className="py-2.5 px-4">Model</th>
                    <th className="py-2.5 px-3 text-right">MAE</th>
                    <th className="py-2.5 px-3 text-right">RMSE</th>
                    <th className="py-2.5 px-3 text-right">WAPE</th>
                    <th className="py-2.5 px-3 text-right">MASE</th>
                    <th className="py-2.5 px-3 text-right">Bias</th>
                    <th className="py-2.5 px-3 text-right">Pinball Q10</th>
                    <th className="py-2.5 px-3 text-right">Pinball Q50</th>
                    <th className="py-2.5 px-4 text-right">Pinball Q90</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececf2] font-mono tabular-nums">
                  {forecast.allModelEvaluations.map((ev) => {
                    const isSelected = ev.model === forecast.selectedModel;
                    return (
                      <tr
                        key={ev.model}
                        className={isSelected ? 'bg-[#f5f1fa] font-semibold' : 'hover:bg-[#faf9fd]'}
                      >
                        <td className="py-2.5 px-4 font-sans text-[#17171f]">
                          {formatModelName(ev.model)}
                          {isSelected && (
                            <span className="ml-2 text-[11px] font-semibold text-[#5e22a6]">
                              Selected
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">{ev.metrics.mae.toFixed(2)}</td>
                        <td className="py-2.5 px-3 text-right">{ev.metrics.rmse.toFixed(2)}</td>
                        <td className="py-2.5 px-3 text-right">{Math.round(ev.metrics.wape * 100)}%</td>
                        <td className="py-2.5 px-3 text-right">
                          {ev.metrics.mase !== null ? ev.metrics.mase.toFixed(2) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {ev.metrics.bias >= 0 ? '+' : ''}
                          {ev.metrics.bias.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right">{ev.metrics.pinballQ10.toFixed(2)}</td>
                        <td className="py-2.5 px-3 text-right">{ev.metrics.pinballQ50.toFixed(2)}</td>
                        <td className="py-2.5 px-4 text-right">{ev.metrics.pinballQ90.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'audit' && (
        <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#e2e2ea]">
            <h2 className="text-sm font-semibold text-[#17171f]">
              System audit trail & human approval log
            </h2>
            <p className="text-xs text-[#525263]">
              Every inventory edit, supplier/policy change, signal toggle, solver run, simulation, and planner approval is timestamped and persisted.
            </p>
          </div>
          <div className="overflow-x-auto table-scroll">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] text-[#525263] font-medium">
                  <th className="py-2.5 px-4">ID / Time</th>
                  <th className="py-2.5 px-3">Actor</th>
                  <th className="py-2.5 px-3">Entity</th>
                  <th className="py-2.5 px-3">Action summary</th>
                  <th className="py-2.5 px-4">Change / rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ececf2]">
                {store.auditLog.map((a) => (
                  <tr key={a.id} className="hover:bg-[#faf9fd]">
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                      <div className="font-semibold text-[#17171f]">{a.id}</div>
                      <div className="text-[11px] text-[#6e6e80]">{formatDateTime(a.timestamp)}</div>
                    </td>
                    <td className="py-2.5 px-3 text-[#525263] whitespace-nowrap">{a.actor}</td>
                    <td className="py-2.5 px-3 font-mono text-[#5e22a6] whitespace-nowrap">
                      {a.entityRef}
                    </td>
                    <td className="py-2.5 px-3 text-[#17171f] max-w-[300px]">{a.summary}</td>
                    <td className="py-2.5 px-4 text-[#525263] max-w-[280px]">
                      {a.previousValue && a.newValue ? (
                        <div className="font-mono text-[11px]">
                          {a.previousValue} → {a.newValue}
                        </div>
                      ) : null}
                      {a.rationale && <div className="text-[11px] text-[#6e6e80]">{a.rationale}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'governance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#17171f]">
              Evidence classification & missing source documents
            </h3>
            <div className="divide-y divide-[#ececf2]">
              <div className="py-2">
                <span className="font-mono font-semibold text-[#5e22a6]">[F] Confirmed fact:</span>{' '}
                GE HealthCare Think Aloud 2026 PDF (<span className="font-mono">GE_2bc4b29e.pdf</span>) confirms 3 SBUs (AIS, PCS, PDx), 2 regions (Global Markets, China), and the Service & Aftermarket lifecycle loop.
              </div>
              <div className="py-2">
                <span className="font-mono font-semibold text-[#5e22a6]">[E] Secondary / external:</span>{' '}
                Capability roles for OnWatch Predict, Service Shop, GoldSeal, and MyGEHealthCare as stated in the Master Build Spec.
              </div>
              <div className="py-2">
                <span className="font-mono font-semibold text-[#5e22a6]">[H] Unverified hypothesis:</span>{' '}
                Whether GE already performs all network-level transfer/refurb/procure optimization internally cannot be confirmed publicly and requires internal validation.
              </div>
              <div className="py-2">
                <span className="font-mono font-semibold text-[#b45309]">Missing inputs flagged:</span>{' '}
                Q1 risk assessment, Q2 AI benchmarking, Q3 top-ten scoring memo, Q3 PARTS+ recommendation memo, and the original Excel financial model spreadsheet were not attached to this workspace.
              </div>
            </div>
          </section>

          <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#17171f]">
              Key questions requiring internal GE HealthCare validation
            </h3>
            <ol className="list-decimal pl-5 space-y-2 text-[#525263] leading-relaxed">
              <li>Does GE HealthCare already run multi-echelon lateral transfer optimization across regional CT depots internally?</li>
              <li>How frequently do OnWatch Predict component risk alerts expose structured SKU-level demand lead times to planning ERP?</li>
              <li>What are true historical holding costs, GoldSeal core yields, and emergency air-freight rates by modality?</li>
              <li>What approval thresholds and human-in-the-loop governance gates are mandatory before executing inter-depot transfers?</li>
              <li>Which regulatory quality release checks govern refurbished imaging parts moving across EMEA / North America borders?</li>
            </ol>
          </section>
        </div>
      )}
    </div>
  );
};
