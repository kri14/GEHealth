import React, { useMemo, useState } from 'react';
import { Edit3, Search, SlidersHorizontal, X } from 'lucide-react';
import { CanonicalStore, DemandPattern } from '../../../shared/types';
import { api } from '../../api';
import { formatCurrency, formatDemandPattern, formatModelName } from '../../format';

interface InventoryWorkbenchViewProps {
  store: CanonicalStore;
  initialDepotFilter?: string | null;
  initialPartFilter?: string | null;
  onStoreUpdate: (store: CanonicalStore, toastMessage: string) => void;
}

interface EditingTarget {
  partId: string;
  depotId: string;
}

export const InventoryWorkbenchView: React.FC<InventoryWorkbenchViewProps> = ({
  store,
  initialDepotFilter,
  initialPartFilter,
  onStoreUpdate,
}) => {
  const [depotFilter, setDepotFilter] = useState<string>(initialDepotFilter ?? 'all');
  const [patternFilter, setPatternFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>(() => {
    if (initialPartFilter) {
      const p = store.parts.find((pt) => pt.id === initialPartFilter);
      return p?.sku ?? '';
    }
    return '';
  });
  const [riskOnly, setRiskOnly] = useState<boolean>(false);
  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [budgetDraft, setBudgetDraft] = useState<string>(String(store.settings.procurementBudgetUsd));
  const [showPolicyBar, setShowPolicyBar] = useState<boolean>(false);

  // Edit drawer form state
  const [onHandDraft, setOnHandDraft] = useState('');
  const [reservedDraft, setReservedDraft] = useState('');
  const [ropDraft, setRopDraft] = useState('');
  const [safetyDraft, setSafetyDraft] = useState('');
  const [leadTimeDraft, setLeadTimeDraft] = useState('');
  const [criticalityDraft, setCriticalityDraft] = useState<'critical' | 'high' | 'standard'>('critical');
  const [supplierRelDraft, setSupplierRelDraft] = useState('');
  const [repairDaysDraft, setRepairDaysDraft] = useState('');
  const [latestDemandDraft, setLatestDemandDraft] = useState('');
  const [rationaleDraft, setRationaleDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const openEditor = (partId: string, depotId: string) => {
    const inv = store.inventory.find((i) => i.partId === partId && i.depotId === depotId);
    const part = store.parts.find((p) => p.id === partId);
    const supplier = part ? store.suppliers.find((s) => s.id === part.supplierId) : undefined;
    const repair = store.repairOptions.find((r) => r.partId === partId);
    const demand = store.weeklyDemand.find((w) => w.partId === partId && w.depotId === depotId);
    if (!inv || !part) return;

    setOnHandDraft(String(inv.onHandQty));
    setReservedDraft(String(inv.reservedQty));
    setRopDraft(String(inv.reorderPoint));
    setSafetyDraft(String(inv.safetyStock));
    setLeadTimeDraft(String(part.leadTimeDays));
    setCriticalityDraft(part.criticality);
    setSupplierRelDraft(String(supplier?.reliabilityPct ?? 90));
    setRepairDaysDraft(String(repair?.eligible ? repair.turnaroundDays : 0));
    setLatestDemandDraft(String(demand ? demand.weeks[demand.weeks.length - 1] : 0));
    setRationaleDraft('');
    setErrorMsg(null);
    setEditing({ partId, depotId });
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    const part = store.parts.find((p) => p.id === editing.partId);
    if (!part) return;
    const repair = store.repairOptions.find((r) => r.partId === editing.partId);
    const demand = store.weeklyDemand.find(
      (w) => w.partId === editing.partId && w.depotId === editing.depotId
    );
    const supplier = store.suppliers.find((s) => s.id === part.supplierId);

    setSaving(true);
    setErrorMsg(null);
    try {
      let latestStore = store;
      const r1 = await api.updateInventory({
        partId: editing.partId,
        depotId: editing.depotId,
        onHandQty: Math.max(0, Number(onHandDraft)),
        reservedQty: Math.max(0, Number(reservedDraft)),
        reorderPoint: Math.max(0, Number(ropDraft)),
        safetyStock: Math.max(0, Number(safetyDraft)),
        rationale: rationaleDraft || 'Updated in Inventory Workbench',
      });
      latestStore = r1.store;

      if (
        Number(leadTimeDraft) !== part.leadTimeDays ||
        criticalityDraft !== part.criticality
      ) {
        const r2 = await api.updatePart({
          partId: part.id,
          leadTimeDays: Math.max(1, Number(leadTimeDraft)),
          criticality: criticalityDraft,
          rationale: rationaleDraft || 'Updated master lead-time/criticality',
        });
        latestStore = r2.store;
      }

      if (supplier && Number(supplierRelDraft) !== supplier.reliabilityPct) {
        const r3 = await api.updateSupplier({
          supplierId: supplier.id,
          reliabilityPct: Math.min(100, Math.max(20, Number(supplierRelDraft))),
        });
        latestStore = r3.store;
      }

      if (repair?.eligible && Number(repairDaysDraft) !== repair.turnaroundDays) {
        const r4 = await api.updateRepair({
          partId: part.id,
          turnaroundDays: Math.max(1, Number(repairDaysDraft)),
        });
        latestStore = r4.store;
      }

      if (demand && Number(latestDemandDraft) !== demand.weeks[demand.weeks.length - 1]) {
        const r5 = await api.appendDemand({
          partId: editing.partId,
          depotId: editing.depotId,
          latestWeekQty: Math.max(0, Number(latestDemandDraft)),
        });
        latestStore = r5.store;
      }

      onStoreUpdate(
        latestStore,
        `Saved changes for ${part.sku} @ ${editing.depotId} — forecasts & optimization updated.`
      );
      setEditing(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBudget = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const val = Math.max(0, Number(budgetDraft));
      const res = await api.updateSettings({ procurementBudgetUsd: val });
      onStoreUpdate(
        res.store,
        `Procurement budget updated to ${formatCurrency(val)} — solver status: ${res.store.latestOptimization.status}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update budget.');
    } finally {
      setSaving(false);
    }
  };

  const rows = useMemo(() => {
    return store.inventory
      .map((inv) => {
        const part = store.parts.find((p) => p.id === inv.partId)!;
        const depot = store.depots.find((d) => d.id === inv.depotId)!;
        const supplier = store.suppliers.find((s) => s.id === part.supplierId)!;
        const fct = store.forecasts.find((f) => f.partId === inv.partId && f.depotId === inv.depotId);
        const available = Math.max(0, inv.onHandQty - inv.reservedQty);
        const forecastDemand = fct?.totalHorizonDemand ?? 0;
        const coverageRatio = forecastDemand > 0 ? available / forecastDemand : available > 0 ? 5 : 1;
        const isRisk = forecastDemand > 0.2 && (available === 0 || coverageRatio < 1.0);
        const isExcess = forecastDemand >= 0 && available > Math.max(inv.reorderPoint + 1, forecastDemand + inv.safetyStock + 1);
        return { inv, part, depot, supplier, fct, available, forecastDemand, coverageRatio, isRisk, isExcess };
      })
      .filter((r) => {
        if (depotFilter !== 'all' && r.depot.id !== depotFilter) return false;
        if (patternFilter !== 'all' && r.part.demandPattern !== patternFilter) return false;
        if (riskOnly && !r.isRisk) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            r.part.sku.toLowerCase().includes(q) ||
            r.part.description.toLowerCase().includes(q) ||
            r.depot.code.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.coverageRatio - b.coverageRatio);
  }, [store, depotFilter, patternFilter, riskOnly, searchQuery]);

  const patterns: DemandPattern[] = [
    'regular',
    'intermittent',
    'seasonal',
    'sporadic_high',
    'low_volume_critical',
    'obsolescence',
  ];

  const editingPart = editing ? store.parts.find((p) => p.id === editing.partId) : undefined;
  const editingRepair = editing ? store.repairOptions.find((r) => r.partId === editing.partId) : undefined;

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="px-4 py-3 bg-[#fef2f2] border border-[#fecaca] rounded-md text-xs text-[#991b1b]">
          {errorMsg}
        </div>
      )}

      {/* Network Coverage Heatmap (Part x Depot) */}
      <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#17171f]">
              Network coverage heatmap (available / {store.settings.planningHorizonWeeks}-week forecast)
            </h2>
            <p className="text-xs text-[#525263]">
              Click any cell to edit stock, reserved qty, lead time, repair turnaround, or latest demand observation.
            </p>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-[#525263] shrink-0">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block bg-[#fef2f2] border border-[#fca5a5] rounded-[2px]" /> Shortfall
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block bg-[#fffbeb] border border-[#fcd34d] rounded-[2px]" /> Tight
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block bg-[#f0fdf4] border border-[#86efac] rounded-[2px]" /> Balanced
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 inline-block bg-[#f5f1fa] border border-[#c4b5fd] rounded-[2px]" /> Excess
            </span>
          </div>
        </div>

        <div className="overflow-x-auto table-scroll">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="text-[#525263] font-medium">
                <th className="py-2 pr-3 text-left min-w-[200px]">Part SKU</th>
                {store.depots.map((d) => (
                  <th key={d.id} className="py-2 px-2 text-center font-mono min-w-[115px]">
                    {d.code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececf2]">
              {store.parts.map((part) => (
                <tr key={part.id}>
                  <td className="py-2 pr-3">
                    <div className="font-mono font-semibold text-[#17171f]">{part.sku}</div>
                    <div className="text-[11px] text-[#6e6e80] truncate max-w-[220px]">
                      {part.criticality} · {formatDemandPattern(part.demandPattern)}
                    </div>
                  </td>
                  {store.depots.map((depot) => {
                    const inv = store.inventory.find(
                      (i) => i.partId === part.id && i.depotId === depot.id
                    )!;
                    const fct = store.forecasts.find(
                      (f) => f.partId === part.id && f.depotId === depot.id
                    );
                    const avail = Math.max(0, inv.onHandQty - inv.reservedQty);
                    const dem = fct?.totalHorizonDemand ?? 0;
                    const isShort = dem > 0.2 && avail === 0;
                    const isTight = dem > 0.2 && avail > 0 && avail / dem < 1.15;
                    const isExcess = avail > Math.max(inv.reorderPoint + 1, dem + inv.safetyStock + 1);

                    const cellClass = isShort
                      ? 'bg-[#fef2f2] border-[#fca5a5] text-[#991b1b]'
                      : isTight
                        ? 'bg-[#fffbeb] border-[#fcd34d] text-[#92400e]'
                        : isExcess
                          ? 'bg-[#f5f1fa] border-[#d8ccf0] text-[#391068]'
                          : 'bg-[#f0fdf4] border-[#bbf7d0] text-[#166534]';

                    return (
                      <td key={depot.id} className="py-1.5 px-1.5">
                        <button
                          onClick={() => openEditor(part.id, depot.id)}
                          className={`w-full px-2.5 py-1.5 rounded border text-center transition-opacity hover:opacity-85 cursor-pointer ${cellClass}`}
                        >
                          <div className="font-mono font-semibold tabular-nums">
                            {avail} / {dem.toFixed(1)}
                          </div>
                          <div className="text-[10px] opacity-80">
                            {isShort
                              ? 'Risk: 0 avail'
                              : isTight
                                ? 'Tight buffer'
                                : isExcess
                                  ? 'Excess pool'
                                  : 'Healthy'}
                          </div>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Filters & Global Policy Controls */}
      <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e2e2ea] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6e6e80] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU or description..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-[#f7f7fa] border border-[#d6d6e2] rounded w-56 text-[#17171f]"
                />
              </div>

              <select
                value={depotFilter}
                onChange={(e) => setDepotFilter(e.target.value)}
                aria-label="Filter by depot"
                className="px-2.5 py-1.5 text-xs bg-white border border-[#d6d6e2] rounded text-[#17171f] cursor-pointer"
              >
                <option value="all">All depots (4)</option>
                {store.depots.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.city}
                  </option>
                ))}
              </select>

              <select
                value={patternFilter}
                onChange={(e) => setPatternFilter(e.target.value)}
                aria-label="Filter by demand pattern"
                className="px-2.5 py-1.5 text-xs bg-white border border-[#d6d6e2] rounded text-[#17171f] cursor-pointer"
              >
                <option value="all">All demand patterns</option>
                {patterns.map((p) => (
                  <option key={p} value={p}>
                    {formatDemandPattern(p)}
                  </option>
                ))}
              </select>

              <button
                onClick={() => setRiskOnly((v) => !v)}
                className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  riskOnly
                    ? 'bg-[#fef2f2] border-[#fca5a5] text-[#991b1b]'
                    : 'bg-white border-[#d6d6e2] text-[#525263] hover:text-[#17171f]'
                }`}
              >
                {riskOnly ? 'Showing shortfall only' : 'Shortfall only'}
              </button>
            </div>

            <button
              onClick={() => setShowPolicyBar((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#5e22a6] bg-[#f5f1fa] border border-[#dfd4ef] rounded hover:bg-[#ebe3f6] transition-colors cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Budget & policy ({formatCurrency(store.settings.procurementBudgetUsd, true)})
            </button>
          </div>

          {showPolicyBar && (
            <div className="pt-3 border-t border-[#ececf2] flex flex-wrap items-end gap-4">
              <div>
                <label className="block text-[11px] font-medium text-[#525263] mb-1">
                  Global procurement / repair budget limit (USD)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(e.target.value)}
                    className="px-3 py-1.5 text-xs font-mono bg-white border border-[#c9c9d6] rounded w-40"
                  />
                  <button
                    onClick={handleSaveBudget}
                    disabled={saving}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#5e22a6] hover:bg-[#4b1987] rounded cursor-pointer disabled:opacity-50"
                  >
                    Apply & re-solve
                  </button>
                  <button
                    onClick={() => setBudgetDraft('30000')}
                    className="px-2.5 py-1.5 text-xs text-[#b45309] bg-[#fffbeb] border border-[#fde68a] rounded cursor-pointer"
                  >
                    Test tight cap ($30k)
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[#6e6e80] max-w-md">
                Setting a tight cap triggers real infeasibility detection in the optimization engine and updates the Decision Workbench warning.
              </p>
            </div>
          )}
        </div>

        {/* High-density Planning Grid */}
        <div className="overflow-x-auto table-scroll">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] text-xs font-medium text-[#525263]">
                <th className="py-2.5 px-4">Part / Pattern</th>
                <th className="py-2.5 px-3">Depot</th>
                <th className="py-2.5 px-3 text-right">On hand</th>
                <th className="py-2.5 px-3 text-right">Reserved</th>
                <th className="py-2.5 px-3 text-right">Available</th>
                <th className="py-2.5 px-3 text-right">ROP / SS</th>
                <th className="py-2.5 px-3 text-right">Forecast ({store.settings.planningHorizonWeeks}w)</th>
                <th className="py-2.5 px-3">Model</th>
                <th className="py-2.5 px-3 text-right">Lead time</th>
                <th className="py-2.5 px-3 text-right">Age (mo)</th>
                <th className="py-2.5 px-4 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececf2] text-xs">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-[#525263]">
                    No inventory records match the selected filters.
                  </td>
                </tr>
              ) : (
                rows.map(({ inv, part, depot, fct, available, forecastDemand, isRisk, isExcess }) => (
                  <tr key={`${inv.partId}-${inv.depotId}`} className="hover:bg-[#faf9fd] transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-semibold text-[#17171f]">{part.sku}</div>
                      <div className="text-[11px] text-[#6e6e80]">
                        {part.criticality} · {formatDemandPattern(part.demandPattern)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#17171f]">{depot.code}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{inv.onHandQty}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#525263]">
                      {inv.reservedQty}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                        isRisk ? 'text-[#b91c1c]' : isExcess ? 'text-[#5e22a6]' : 'text-[#15803d]'
                      }`}
                    >
                      {available}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#525263]">
                      {inv.reorderPoint} / {inv.safetyStock}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#17171f]">
                      {forecastDemand.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-[#525263]">
                      {fct ? formatModelName(fct.selectedModel) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#17171f]">
                      {part.leadTimeDays}d
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                        inv.avgAgeMonths >= 24 ? 'text-[#b45309] font-medium' : 'text-[#525263]'
                      }`}
                    >
                      {inv.avgAgeMonths}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        onClick={() => openEditor(part.id, depot.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#5e22a6] bg-[#f5f1fa] hover:bg-[#ebe3f6] rounded cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Slide-over Editing Drawer */}
      {editing && editingPart && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#17171f]/30" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white h-full border-l border-[#e2e2ea] shadow-xl flex flex-col">
            <div className="px-6 py-4 border-b border-[#e2e2ea] flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-[#5e22a6] font-semibold">
                  {editingPart.sku} @ {editing.depotId}
                </p>
                <h3 className="text-base font-semibold text-[#17171f] mt-0.5">
                  Edit operational parameters
                </h3>
              </div>
              <button
                onClick={() => setEditing(null)}
                className="p-1.5 text-[#525263] hover:text-[#17171f] cursor-pointer"
                aria-label="Close editor"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto flex-1 text-xs">
              <p className="text-[#525263] bg-[#f7f7fa] border border-[#e2e2ea] rounded p-3">
                Changes persist to the backend store, record an audit trail entry, and immediately rerun optimization (and forecasting if weekly demand changed).
              </p>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">On-hand stock</span>
                  <input
                    type="number"
                    min={0}
                    value={onHandDraft}
                    onChange={(e) => setOnHandDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Reserved stock</span>
                  <input
                    type="number"
                    min={0}
                    value={reservedDraft}
                    onChange={(e) => setReservedDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Reorder point</span>
                  <input
                    type="number"
                    min={0}
                    value={ropDraft}
                    onChange={(e) => setRopDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Safety stock</span>
                  <input
                    type="number"
                    min={0}
                    value={safetyDraft}
                    onChange={(e) => setSafetyDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
              </div>

              <div className="pt-3 border-t border-[#ececf2] grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Part lead time (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={leadTimeDraft}
                    onChange={(e) => setLeadTimeDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Criticality</span>
                  <select
                    value={criticalityDraft}
                    onChange={(e) =>
                      setCriticalityDraft(e.target.value as 'critical' | 'high' | 'standard')
                    }
                    className="w-full px-3 py-2 border border-[#c9c9d6] rounded bg-white"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="standard">Standard</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Supplier reliability (%)</span>
                  <input
                    type="number"
                    min={20}
                    max={100}
                    value={supplierRelDraft}
                    onChange={(e) => setSupplierRelDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#17171f]">Latest weekly demand</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={latestDemandDraft}
                    onChange={(e) => setLatestDemandDraft(e.target.value)}
                    className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                  />
                </label>
              </div>

              {editingRepair?.eligible && (
                <div className="pt-3 border-t border-[#ececf2]">
                  <label className="space-y-1 block">
                    <span className="font-medium text-[#17171f]">
                      {editingRepair.program === 'goldseal_refurb'
                        ? 'GoldSeal refurb turnaround (days)'
                        : 'Repair turnaround (days)'}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={repairDaysDraft}
                      onChange={(e) => setRepairDaysDraft(e.target.value)}
                      className="w-full px-3 py-2 font-mono border border-[#c9c9d6] rounded"
                    />
                  </label>
                </div>
              )}

              <label className="space-y-1 block pt-2">
                <span className="font-medium text-[#17171f]">Audit rationale (optional)</span>
                <input
                  type="text"
                  value={rationaleDraft}
                  onChange={(e) => setRationaleDraft(e.target.value)}
                  placeholder="e.g., Supplier delay notice or cycle-count adjustment"
                  className="w-full px-3 py-2 border border-[#c9c9d6] rounded"
                />
              </label>
            </div>

            <div className="px-6 py-4 border-t border-[#e2e2ea] flex items-center justify-end gap-2 bg-[#f7f7fa]">
              <button
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-medium text-[#525263] hover:text-[#17171f] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEdit}
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#5e22a6] hover:bg-[#4b1987] rounded cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Recalculating…' : 'Save & recalculate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
