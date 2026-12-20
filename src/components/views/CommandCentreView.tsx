import React from 'react';
import { ArrowRight, AlertTriangle, CheckCircle2, FileWarning } from 'lucide-react';
import { CanonicalStore } from '../../../shared/types';
import { formatActionLabel, formatCurrency, formatDateTime } from '../../format';
import { NetworkFlowMap } from '../diagrams/NetworkFlowMap';

export type NavTab =
  | 'command'
  | 'equipment'
  | 'inventory'
  | 'decisions'
  | 'scenarios'
  | 'finance'
  | 'monitoring';

interface CommandCentreViewProps {
  store: CanonicalStore;
  onNavigate: (tab: NavTab, filter?: { depotId?: string; partId?: string }) => void;
}

export const CommandCentreView: React.FC<CommandCentreViewProps> = ({ store, onNavigate }) => {
  const opt = store.latestOptimization;
  const actionableRecs = store.recommendations.filter((r) => r.action !== 'retain');
  const pendingApprovals = actionableRecs.filter((r) => r.approvalStatus === 'pending').length;
  const activeAlerts = store.equipmentUnits.filter((u) => u.alertSeverity && u.alertSeverity !== 'none');

  // Identify critical stockout exposure rows
  const riskRows = store.inventory
    .map((inv) => {
      const part = store.parts.find((p) => p.id === inv.partId)!;
      const depot = store.depots.find((d) => d.id === inv.depotId)!;
      const fct = store.forecasts.find((f) => f.partId === inv.partId && f.depotId === inv.depotId);
      const available = Math.max(0, inv.onHandQty - inv.reservedQty);
      const projected = fct?.totalHorizonDemand ?? 0;
      const ratio = projected > 0 ? available / projected : 99;
      const rec = store.recommendations.find(
        (r) => r.partId === inv.partId && r.depotId === inv.depotId && r.action !== 'retain'
      );
      return { inv, part, depot, available, projected, ratio, rec };
    })
    .filter((r) => r.projected > 0.25 && (r.available === 0 || r.ratio < 1.15))
    .sort((a, b) => a.ratio - b.ratio)
    .slice(0, 7);

  const stages = [
    {
      index: '01',
      title: 'Predict',
      metric: `${store.forecasts.length} series`,
      detail: '6-model rolling backtest',
      target: 'monitoring' as NavTab,
    },
    {
      index: '02',
      title: 'Prioritise',
      metric: `${activeAlerts.length} watch signals`,
      detail: `${riskRows.length} exposure rows`,
      target: 'equipment' as NavTab,
    },
    {
      index: '03',
      title: 'Position',
      metric: `${actionableRecs.length} actions`,
      detail: `Budget ${Math.round((opt.budgetUsedUsd / Math.max(1, opt.budgetLimitUsd)) * 100)}% used`,
      target: 'inventory' as NavTab,
    },
    {
      index: '04',
      title: 'Execute',
      metric: `${pendingApprovals} pending`,
      detail: 'Human approval gate',
      target: 'decisions' as NavTab,
    },
    {
      index: '05',
      title: 'Learn',
      metric: `${store.auditLog.length} logged`,
      detail: 'Drift & decision audit',
      target: 'monitoring' as NavTab,
    },
  ];

  const totalNetworkValue = store.inventory.reduce((s, r) => {
    const part = store.parts.find((p) => p.id === r.partId);
    return s + (part ? r.onHandQty * part.unitCostUsd : 0);
  }, 0);

  return (
    <div className="space-y-8">
      {/* Top feasibility notice only if constrained or infeasible */}
      {opt.status !== 'optimal' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 bg-[#fffbeb] border border-[#fde68a] rounded-md">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#b45309] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#92400e]">
                {opt.status === 'infeasible'
                  ? 'Optimization constrained — budget ceiling exceeded'
                  : 'Optimization completed with projected supply shortfall'}
              </p>
              <p className="text-xs text-[#92400e]/90 mt-0.5">{opt.infeasibilityReason}</p>
            </div>
          </div>
          <button
            onClick={() => onNavigate('decisions')}
            className="px-3.5 py-2 text-xs font-semibold text-[#92400e] bg-white border border-[#fcd34d] rounded hover:bg-[#fef3c7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspect constraints
          </button>
        </div>
      )}

      {/* Executive KPI Strip (Single-level hairline dividers, no card clutter) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#e2e2ea] rounded-md divide-y sm:divide-y-0 sm:divide-x divide-[#e2e2ea]">
        <div className="p-5">
          <p className="text-xs font-medium text-[#525263]">Critical exposure rows</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-[#17171f] font-mono tabular-nums">
            {riskRows.length}
          </p>
          <p className="mt-1 text-xs text-[#6e6e80]">
            {riskRows.filter((r) => r.available === 0).length} at zero available stock · {store.depots.length} depots
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#525263]">Pending planner approvals</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-[#17171f] font-mono tabular-nums">
            {pendingApprovals}
          </p>
          <p className="mt-1 text-xs text-[#6e6e80]">
            {actionableRecs.length} actionable · {store.recommendations.length - actionableRecs.length} retain
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#525263]">Modelled {opt.planningHorizonWeeks}w net cost delta</p>
          <p
            className={`mt-2 text-3xl font-semibold tracking-tight font-mono tabular-nums ${
              opt.projectedNetCostDeltaUsd >= 0 ? 'text-[#15803d]' : 'text-[#b91c1c]'
            }`}
          >
            {opt.projectedNetCostDeltaUsd >= 0 ? '+' : ''}
            {formatCurrency(opt.projectedNetCostDeltaUsd, true)}
          </p>
          <p className="mt-1 text-xs text-[#6e6e80]">
            vs. local ROP baseline · {formatCurrency(totalNetworkValue, true)} on-hand
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#525263]">Hospital scanner hours protected</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-[#5e22a6] font-mono tabular-nums">
            {opt.hospitalHoursProtected.toFixed(0)} hrs
          </p>
          <p className="mt-1 text-xs text-[#6e6e80]">
            Separate clinical metric · {opt.planningHorizonWeeks}-week pilot window
          </p>
        </div>
      </section>

      {/* Operating Model Flow: Predict -> Prioritise -> Position -> Execute -> Learn */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-base font-semibold text-[#17171f]">
            PARTS+ decision loop
          </h2>
          <span className="text-xs text-[#6e6e80]">
            Last optimization {formatDateTime(opt.createdAt)} · Seeded synthetic dataset
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 bg-white border border-[#e2e2ea] rounded-md divide-y md:divide-y-0 md:divide-x divide-[#e2e2ea]">
          {stages.map((st, idx) => (
            <button
              key={st.title}
              onClick={() => onNavigate(st.target)}
              className="group p-4 text-left hover:bg-[#f5f1fa] transition-colors cursor-pointer flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-xs text-[#6e6e80]">
                <span className="font-mono">{st.index}. {st.title}</span>
                {idx < 4 && (
                  <ArrowRight className="w-3.5 h-3.5 text-[#a0a0b5] group-hover:text-[#5e22a6] transition-colors hidden md:block" />
                )}
              </div>
              <div className="mt-3">
                <p className="text-lg font-semibold text-[#17171f] font-mono tabular-nums">
                  {st.metric}
                </p>
                <p className="text-xs text-[#525263] mt-0.5">{st.detail}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Main Focal Anchor: Depot Network Map */}
      <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#17171f]">
              CT pilot depot network & lateral transfer plan
            </h2>
            <p className="text-xs text-[#525263] mt-0.5">
              Live transfer arcs reflect non-rejected recommendations from solver run{' '}
              <span className="font-mono">{opt.runId}</span>.
            </p>
          </div>
          <button
            onClick={() => onNavigate('scenarios')}
            className="px-3.5 py-2 text-xs font-medium text-[#17171f] bg-[#f2f2f6] hover:bg-[#e7e7ef] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Stress-test network
          </button>
        </div>

        <NetworkFlowMap
          store={store}
          onSelectDepot={(depotId) => onNavigate('inventory', { depotId })}
        />
      </section>

      {/* Split Row: Critical Parts at Risk + GE Capability Positioning */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        <section className="xl:col-span-2 bg-white border border-[#e2e2ea] rounded-md overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#e2e2ea] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#17171f]">
                Immediate stock-out exposure
              </h2>
              <p className="text-xs text-[#525263] mt-0.5">
                Available stock excludes reserved units; sorted by coverage ratio against {opt.planningHorizonWeeks}-week forecast.
              </p>
            </div>
            <button
              onClick={() => onNavigate('decisions')}
              className="text-xs font-semibold text-[#5e22a6] hover:text-[#391068] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Decision Workbench
            </button>
          </div>

          <div className="overflow-x-auto table-scroll flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] text-xs font-medium text-[#525263]">
                  <th className="py-2.5 px-4">Part / SKU</th>
                  <th className="py-2.5 px-3">Depot</th>
                  <th className="py-2.5 px-3 text-right">Available</th>
                  <th className="py-2.5 px-3 text-right">Reserved</th>
                  <th className="py-2.5 px-3 text-right">Forecast ({opt.planningHorizonWeeks}w)</th>
                  <th className="py-2.5 px-4">Recommended action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ececf2] text-xs">
                {riskRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#525263]">
                      <CheckCircle2 className="w-5 h-5 text-[#15803d] mx-auto mb-2" />
                      All depots currently hold adequate coverage against projected horizon demand.
                    </td>
                  </tr>
                ) : (
                  riskRows.map(({ inv, part, depot, available, projected, rec }) => (
                    <tr
                      key={`${inv.partId}-${inv.depotId}`}
                      className="hover:bg-[#faf9fd] transition-colors cursor-pointer"
                      onClick={() =>
                        onNavigate('inventory', { depotId: depot.id, partId: part.id })
                      }
                    >
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-[#17171f]">{part.sku}</div>
                        <div className="text-[#525263] truncate max-w-[230px]">{part.description}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[#17171f]">{depot.code}</td>
                      <td
                        className={`py-3 px-3 text-right font-mono font-semibold tabular-nums ${
                          available === 0 ? 'text-[#b91c1c]' : 'text-[#b45309]'
                        }`}
                      >
                        {available}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#525263]">
                        {inv.reservedQty}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#17171f]">
                        {projected.toFixed(1)}
                      </td>
                      <td className="py-3 px-4">
                        {rec ? (
                          <div className="text-[#17171f]">
                            <span className="font-semibold text-[#5e22a6]">
                              {formatActionLabel(rec.action)}
                            </span>
                            <span className="text-[#6e6e80]">
                              {' '}
                              · {rec.quantity}u{rec.sourceDepotId ? ` from ${rec.sourceDepotId}` : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[#6e6e80]">Monitor / buffered</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Product Boundary & Evidence Governance */}
        <section className="bg-white border border-[#e2e2ea] rounded-md p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#17171f]">
              Positioning vs. existing GE capabilities
            </h2>
            <p className="text-xs text-[#525263] leading-relaxed">
              PARTS+ complements — never replaces — OnWatch Predict, Service Shop, GoldSeal,
              MyGEHealthCare, and ERP systems. Whether GE performs all network-level optimization
              internally remains a hypothesis requiring validation <span className="font-mono font-semibold">[H]</span>.
            </p>
            <div className="divide-y divide-[#ececf2] border-t border-b border-[#ececf2] text-xs">
              <div className="py-2.5 flex justify-between gap-3">
                <span className="font-medium text-[#17171f]">OnWatch Predict</span>
                <span className="text-[#525263] text-right">Component risk signal [E]</span>
              </div>
              <div className="py-2.5 flex justify-between gap-3">
                <span className="font-medium text-[#17171f]">GoldSeal</span>
                <span className="text-[#525263] text-right">Refurbished part pool [E]</span>
              </div>
              <div className="py-2.5 flex justify-between gap-3">
                <span className="font-medium text-[#17171f]">Service Shop / ERP</span>
                <span className="text-[#525263] text-right">Ordering & execution [E]</span>
              </div>
              <div className="py-2.5 flex justify-between gap-3">
                <span className="font-semibold text-[#5e22a6]">PARTS+ Layer</span>
                <span className="text-[#17171f] text-right">Network positioning [H]</span>
              </div>
            </div>
          </div>

          <div className="p-3.5 bg-[#f7f7fa] border border-[#e2e2ea] rounded text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-[#17171f]">
              <FileWarning className="w-4 h-4 text-[#b45309] shrink-0" />
              Source control notice
            </div>
            <p className="text-[#525263] leading-relaxed">
              Verified primary source attached: <span className="font-mono">GE_2bc4b29e.pdf</span> [F].
              Q1–Q3 research memos and the original Excel financial model were not supplied; financial
              projections run on a transparent provisional model [A]/[C].
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
