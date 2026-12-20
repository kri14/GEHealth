import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import { CanonicalStore, Recommendation } from '../../../shared/types';
import { api } from '../../api';
import { formatActionLabel, formatCurrency, formatDateTime } from '../../format';

interface DecisionWorkbenchViewProps {
  store: CanonicalStore;
  onStoreUpdate: (store: CanonicalStore, toastMessage: string) => void;
}

export const DecisionWorkbenchView: React.FC<DecisionWorkbenchViewProps> = ({
  store,
  onStoreUpdate,
}) => {
  const [filterTab, setFilterTab] = useState<string>('actionable');
  const [expandedId, setExpandedId] = useState<string | null>(
    store.recommendations[0]?.id ?? null
  );
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const opt = store.latestOptimization;

  const filtered = useMemo(() => {
    return store.recommendations.filter((r) => {
      if (filterTab === 'actionable') return r.action !== 'retain';
      if (filterTab === 'pending') return r.approvalStatus === 'pending' && r.action !== 'retain';
      if (filterTab === 'approved') return r.approvalStatus === 'approved';
      if (filterTab === 'rejected') return r.approvalStatus === 'rejected';
      if (filterTab === 'transfer') return r.action === 'transfer';
      if (filterTab === 'procure') return r.action === 'procure';
      if (filterTab === 'repair') return r.action === 'repair' || r.action === 'refurbish';
      return true;
    });
  }, [store.recommendations, filterTab]);

  const handleDecision = async (
    rec: Recommendation,
    decision: 'approved' | 'rejected' | 'pending'
  ) => {
    setBusyId(rec.id);
    setErrorMsg(null);
    try {
      const res = await api.decideRecommendation({
        recommendationId: rec.id,
        decision,
        approvedBy: 'Service Supply Planner',
        note: noteDrafts[rec.id] || undefined,
      });
      onStoreUpdate(
        res.store,
        `Recommendation ${rec.id} marked ${decision} (logged for planning review; no external ERP order executed).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save decision.');
    } finally {
      setBusyId(null);
    }
  };

  const tabs = [
    { id: 'actionable', label: `Actionable (${store.recommendations.filter((r) => r.action !== 'retain').length})` },
    { id: 'pending', label: `Pending (${store.recommendations.filter((r) => r.approvalStatus === 'pending' && r.action !== 'retain').length})` },
    { id: 'transfer', label: 'Transfers' },
    { id: 'repair', label: 'Repair / Refurb' },
    { id: 'procure', label: 'Procure' },
    { id: 'approved', label: 'Approved' },
    { id: 'rejected', label: 'Rejected' },
    { id: 'all', label: `All (${store.recommendations.length})` },
  ];

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="px-4 py-3 bg-[#fef2f2] border border-[#fecaca] rounded-md text-xs text-[#991b1b]">
          {errorMsg}
        </div>
      )}

      {/* Optimization Solver Summary Banner */}
      <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#525263]">
              <span className="font-mono font-semibold text-[#17171f]">{opt.runId}</span>
              <span aria-hidden="true">·</span>
              <span>Horizon {opt.planningHorizonWeeks} weeks</span>
              <span aria-hidden="true">·</span>
              <span>
                Status:{' '}
                <strong
                  className={
                    opt.status === 'optimal'
                      ? 'text-[#15803d]'
                      : opt.status === 'infeasible'
                        ? 'text-[#b91c1c]'
                        : 'text-[#b45309]'
                  }
                >
                  {opt.status === 'optimal'
                    ? 'Feasible / Optimal'
                    : opt.status === 'infeasible'
                      ? 'Infeasible (budget bound)'
                      : 'Constrained shortfall'}
                </strong>
              </span>
            </div>
            <h2 className="text-base font-semibold text-[#17171f] mt-1">
              Planner decision queue — human approval required
            </h2>
            <p className="text-xs text-[#525263] mt-0.5">
              Approving a recommendation records a planning decision in the audit trail. PARTS+ never executes automated ERP or procurement orders.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-5 shrink-0 text-right border-t md:border-t-0 md:border-l border-[#ececf2] pt-3 md:pt-0 md:pl-5">
            <div>
              <p className="text-[11px] text-[#6e6e80]">Budget used</p>
              <p className="font-mono text-sm font-semibold tabular-nums text-[#17171f]">
                {formatCurrency(opt.budgetUsedUsd, true)}
              </p>
              <p className="text-[10px] text-[#6e6e80] font-mono">
                of {formatCurrency(opt.budgetLimitUsd, true)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6e6e80]">Net cost delta</p>
              <p
                className={`font-mono text-sm font-semibold tabular-nums ${
                  opt.projectedNetCostDeltaUsd >= 0 ? 'text-[#15803d]' : 'text-[#b91c1c]'
                }`}
              >
                {opt.projectedNetCostDeltaUsd >= 0 ? '+' : ''}
                {formatCurrency(opt.projectedNetCostDeltaUsd, true)}
              </p>
              <p className="text-[10px] text-[#6e6e80]">vs local ROP</p>
            </div>
            <div>
              <p className="text-[11px] text-[#6e6e80]">Unmet units</p>
              <p
                className={`font-mono text-sm font-semibold tabular-nums ${
                  opt.optimizedUnmetUnits > 0 ? 'text-[#b91c1c]' : 'text-[#15803d]'
                }`}
              >
                {opt.optimizedUnmetUnits}
              </p>
              <p className="text-[10px] text-[#6e6e80] font-mono">
                vs {opt.baselineUnmetUnits} base
              </p>
            </div>
          </div>
        </div>

        {opt.bindingConstraints.length > 0 && (
          <div className="p-3.5 bg-[#fffbeb] border border-[#fde68a] rounded text-xs space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[#92400e]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Active binding constraints reported by solver
            </div>
            <ul className="list-disc pl-5 text-[#92400e]/90 space-y-0.5">
              {opt.bindingConstraints.map((c, idx) => (
                <li key={idx}>{c}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#ececf2] rounded-md w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setFilterTab(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              filterTab === t.id
                ? 'bg-white text-[#5e22a6] shadow-xs'
                : 'text-[#525263] hover:text-[#17171f]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Recommendation List */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="bg-white border border-[#e2e2ea] rounded-md p-10 text-center text-xs text-[#525263]">
            No recommendations match this filter.
          </div>
        ) : (
          filtered.map((rec) => {
            const part = store.parts.find((p) => p.id === rec.partId);
            const depot = store.depots.find((d) => d.id === rec.depotId);
            const isOpen = expandedId === rec.id;

            return (
              <article
                key={rec.id}
                className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden"
              >
                <div
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer hover:bg-[#faf9fd] transition-colors"
                  onClick={() => setExpandedId(isOpen ? null : rec.id)}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#525263]">
                      <span className="font-mono font-semibold text-[#17171f]">{part?.sku}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{depot?.code}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#5e22a6]">
                        {formatActionLabel(rec.action)} ({rec.quantity}u
                        {rec.sourceDepotId ? ` from ${rec.sourceDepotId}` : ''})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          rec.approvalStatus === 'approved'
                            ? 'text-[#15803d]'
                            : rec.approvalStatus === 'rejected'
                              ? 'text-[#b91c1c]'
                              : 'text-[#b45309]'
                        }`}
                      >
                        {rec.approvalStatus.charAt(0).toUpperCase() + rec.approvalStatus.slice(1)}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[#17171f] truncate">
                      {part?.description}
                    </p>
                    <p className="text-xs text-[#525263]">{rec.issueSummary}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-6 shrink-0 text-right">
                    <div>
                      <p className="text-[11px] text-[#6e6e80]">Action cost</p>
                      <p className="font-mono text-sm font-semibold tabular-nums text-[#17171f]">
                        {formatCurrency(rec.expectedCostUsd)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#6e6e80]">Est. delta vs base</p>
                      <p
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          rec.estimatedNetSavingsUsd > 0 ? 'text-[#15803d]' : 'text-[#525263]'
                        }`}
                      >
                        {rec.estimatedNetSavingsUsd > 0 ? '+' : ''}
                        {formatCurrency(rec.estimatedNetSavingsUsd)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#6e6e80]">Priority idx</p>
                      <p className="font-mono text-sm font-semibold tabular-nums text-[#17171f]">
                        {rec.priorityScore.toFixed(0)}
                      </p>
                    </div>
                    <div className="text-[#6e6e80]">
                      {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </div>
                </div>

                {isOpen && (
                  <div className="px-5 py-5 bg-[#fafafe] border-t border-[#ececf2] space-y-5 text-xs">
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      <div className="lg:col-span-2 space-y-3">
                        <div>
                          <h4 className="font-semibold text-[#17171f] mb-1">Optimization rationale</h4>
                          <p className="text-[#525263] leading-relaxed">{rec.rationale}</p>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#e8e8f0]">
                          <div>
                            <span className="text-[#6e6e80] block">On-hand / Reserved</span>
                            <span className="font-mono font-semibold text-[#17171f]">
                              {rec.currentOnHand} / {rec.currentReserved}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#6e6e80] block">Available stock</span>
                            <span className="font-mono font-semibold text-[#17171f]">
                              {rec.currentAvailable}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#6e6e80] block">Target position</span>
                            <span className="font-mono font-semibold text-[#17171f]">
                              {rec.targetPosition}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#6e6e80] block">Hospital hrs protected</span>
                            <span className="font-mono font-semibold text-[#5e22a6]">
                              {rec.hospitalHoursProtected.toFixed(0)} hrs
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[#e8e8f0]">
                          <h4 className="font-semibold text-[#17171f] mb-2">
                            Alternatives evaluated by solver
                          </h4>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="text-[11px] text-[#6e6e80] border-b border-[#e2e2ea]">
                                  <th className="py-1.5 pr-3">Option</th>
                                  <th className="py-1.5 pr-3">Unit cost</th>
                                  <th className="py-1.5 pr-3">Lead time</th>
                                  <th className="py-1.5">Feasibility</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#ececf2] font-mono text-[11px]">
                                {rec.alternativesConsidered.map((alt, i) => (
                                  <tr key={i}>
                                    <td className="py-1.5 pr-3 text-[#17171f] font-sans">
                                      {formatActionLabel(alt.action)}
                                      {alt.sourceDepotId ? ` (${alt.sourceDepotId})` : ''}
                                    </td>
                                    <td className="py-1.5 pr-3">{formatCurrency(alt.unitCostUsd)}</td>
                                    <td className="py-1.5 pr-3">{alt.leadTimeDays}d</td>
                                    <td className="py-1.5 font-sans">
                                      {alt.feasible ? (
                                        <span className="text-[#15803d]">Feasible</span>
                                      ) : (
                                        <span className="text-[#b91c1c]">
                                          Blocked: {alt.rejectionReason}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <div className="p-3.5 bg-white border border-[#e2e2ea] rounded space-y-2">
                          <h4 className="font-semibold text-[#17171f]">Constraints applied</h4>
                          <ul className="space-y-1 text-[#525263] list-disc pl-4">
                            {rec.constraintsApplied.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                          <p className="text-[11px] text-[#6e6e80] pt-1 border-t border-[#ececf2]">
                            Uncertainty: {rec.uncertaintyRangeLabel}
                          </p>
                        </div>

                        <div className="p-3.5 bg-white border border-[#e2e2ea] rounded space-y-3">
                          <h4 className="font-semibold text-[#17171f]">Planner decision</h4>
                          {rec.approvedAt && (
                            <p className="text-[11px] text-[#6e6e80]">
                              Last updated by {rec.approvedBy} on {formatDateTime(rec.approvedAt)}
                            </p>
                          )}
                          <textarea
                            rows={2}
                            value={noteDrafts[rec.id] ?? rec.approvalNote ?? ''}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({ ...prev, [rec.id]: e.target.value }))
                            }
                            placeholder="Optional decision note or escalation rationale..."
                            className="w-full px-2.5 py-2 border border-[#c9c9d6] rounded text-xs"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              disabled={busyId === rec.id}
                              onClick={() => handleDecision(rec, 'approved')}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#5e22a6] hover:bg-[#4b1987] rounded cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" /> Approve
                            </button>
                            <button
                              disabled={busyId === rec.id}
                              onClick={() => handleDecision(rec, 'rejected')}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#b91c1c] bg-[#fef2f2] border border-[#fecaca] hover:bg-[#fee2e2] rounded cursor-pointer disabled:opacity-50"
                            >
                              <X className="w-3.5 h-3.5" /> Reject
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
