import React, { useState } from 'react';
import { Activity, AlertCircle } from 'lucide-react';
import { CanonicalStore } from '../../../shared/types';
import { api } from '../../api';
import { formatShortDate } from '../../format';
import { EquipmentCompatibilityDiagram } from '../diagrams/EquipmentCompatibilityDiagram';

interface EquipmentIntelligenceViewProps {
  store: CanonicalStore;
  onStoreUpdate: (store: CanonicalStore, toastMessage: string) => void;
  onInspectPart: (partId: string) => void;
}

export const EquipmentIntelligenceView: React.FC<EquipmentIntelligenceViewProps> = ({
  store,
  onStoreUpdate,
  onInspectPart,
}) => {
  const [selectedModelId, setSelectedModelId] = useState<string>(store.equipmentModels[0].id);
  const [busyUnitId, setBusyUnitId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleToggleSignal = async (
    unitId: string,
    nextSeverity: 'none' | 'advisory' | 'elevated' | 'urgent',
    componentId?: string
  ) => {
    setBusyUnitId(unitId);
    setErrorMsg(null);
    try {
      const res = await api.updateEquipmentSignal({
        equipmentId: unitId,
        alertSeverity: nextSeverity,
        alertComponentId: componentId,
        alertSummary:
          nextSeverity === 'none'
            ? undefined
            : `Simulated OnWatch-style ${nextSeverity} signal triggered by planner for workflow test.`,
      });
      onStoreUpdate(
        res.store,
        `Updated signal on ${unitId} to ${nextSeverity} — optimization rerun automatically.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update equipment signal.');
    } finally {
      setBusyUnitId(null);
    }
  };

  const selectedModel =
    store.equipmentModels.find((m) => m.id === selectedModelId) ?? store.equipmentModels[0];
  const fleetForModel = store.equipmentUnits.filter((u) => u.modelId === selectedModel.id);
  const compatibleParts = store.parts.filter((p) => p.compatibleModelIds.includes(selectedModel.id));

  return (
    <div className="space-y-8">
      {errorMsg && (
        <div className="px-4 py-3 bg-[#fef2f2] border border-[#fecaca] rounded-md text-xs text-[#991b1b] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {/* Interactive Technical Diagram */}
      <section className="bg-white border border-[#e2e2ea] rounded-md p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#17171f]">
              Equipment-to-component-to-part compatibility map
            </h2>
            <p className="text-xs text-[#525263] mt-0.5">
              Select a CT scanner model to trace valid compatible parts. Incompatible parts are strictly blocked from fulfilling demand in optimization and simulation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#f2f2f6] rounded-md shrink-0">
            {store.equipmentModels.map((m) => (
              <button
                key={m.id}
                onClick={() => setSelectedModelId(m.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  selectedModelId === m.id
                    ? 'bg-white text-[#5e22a6] shadow-xs'
                    : 'text-[#525263] hover:text-[#17171f]'
                }`}
              >
                {m.modelName.split(' (')[0]}
              </button>
            ))}
          </div>
        </div>

        <EquipmentCompatibilityDiagram
          store={store}
          selectedModelId={selectedModel.id}
          onSelectModel={setSelectedModelId}
          onInspectPart={onInspectPart}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#525263]">
          <span>
            Showing <span className="font-semibold text-[#17171f]">{selectedModel.modelName}</span> ·{' '}
            {fleetForModel.length} installed unit(s) · {compatibleParts.length} compatible SKU(s) ·{' '}
            {store.parts.length - compatibleParts.length} incompatible blocked
          </span>
          <span className="text-[#6e6e80]">
            Click any compatible part node to open it in Inventory Workbench
          </span>
        </div>
      </section>

      {/* Installed Base & Simulated OnWatch Signal Controls */}
      <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e2e2ea] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#17171f]">
              Installed CT fleet & simulated OnWatch-style component signals
            </h2>
            <p className="text-xs text-[#525263] mt-0.5">
              Signals are synthetic demonstration events — NOT live scanner telemetry or clinically validated failure predictions. Changing a signal immediately updates network demand priority and reruns the optimizer.
            </p>
          </div>
          <span className="text-xs font-mono text-[#6e6e80] shrink-0">
            Provenance: synthetic / user_supplied
          </span>
        </div>

        <div className="overflow-x-auto table-scroll">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] text-xs font-medium text-[#525263]">
                <th className="py-2.5 px-4">Equipment</th>
                <th className="py-2.5 px-3">Hospital / Depot</th>
                <th className="py-2.5 px-3 text-right">Age (yrs)</th>
                <th className="py-2.5 px-3 text-right">Annual scans</th>
                <th className="py-2.5 px-3">Signal status</th>
                <th className="py-2.5 px-3">Component alert summary</th>
                <th className="py-2.5 px-4">Test signal level</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececf2] text-xs">
              {store.equipmentUnits.map((unit) => {
                const hosp = store.hospitals.find((h) => h.id === unit.hospitalId);
                const model = store.equipmentModels.find((m) => m.id === unit.modelId);
                const depot = store.depots.find((d) => d.id === hosp?.servingDepotId);
                const defaultComp = unit.alertComponentId ?? model?.componentIds[0] ?? 'CMP-TUBE';
                const sev = unit.alertSeverity ?? 'none';

                return (
                  <tr key={unit.id} className="hover:bg-[#faf9fd] transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-[#17171f]">{unit.id}</div>
                      <div className="text-[#525263]">{model?.modelName}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-[#17171f]">{hosp?.name}</div>
                      <div className="text-[#6e6e80] font-mono">{depot?.code} · SLA {hosp?.slaResponseHours}h</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#17171f]">
                      {unit.ageYears.toFixed(1)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#17171f]">
                      {unit.annualScans.toLocaleString()}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-semibold ${
                          sev === 'urgent'
                            ? 'text-[#b91c1c]'
                            : sev === 'elevated'
                              ? 'text-[#b45309]'
                              : sev === 'advisory'
                                ? 'text-[#5e22a6]'
                                : 'text-[#15803d]'
                        }`}
                      >
                        {sev === 'none' ? 'Operational' : sev.charAt(0).toUpperCase() + sev.slice(1)}
                      </span>
                    </td>
                    <td className="py-3 px-3 max-w-[260px] text-[#525263]">
                      {unit.alertSummary ? (
                        unit.alertSummary
                      ) : (
                        <span className="text-[#808094]">No active simulated advisory</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <select
                        aria-label={`Change simulated signal severity for ${unit.id}`}
                        disabled={busyUnitId === unit.id}
                        value={sev}
                        onChange={(e) =>
                          handleToggleSignal(
                            unit.id,
                            e.target.value as 'none' | 'advisory' | 'elevated' | 'urgent',
                            defaultComp
                          )
                        }
                        className="px-2.5 py-1.5 text-xs bg-white border border-[#c9c9d6] rounded text-[#17171f] cursor-pointer disabled:opacity-50"
                      >
                        <option value="none">None (Nominal)</option>
                        <option value="advisory">Advisory ({defaultComp})</option>
                        <option value="elevated">Elevated ({defaultComp})</option>
                        <option value="urgent">Urgent ({defaultComp})</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recent Service Events Log */}
      <section className="bg-white border border-[#e2e2ea] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e2e2ea] flex items-center gap-2.5">
          <Activity className="w-4 h-4 text-[#5e22a6]" />
          <div>
            <h2 className="text-base font-semibold text-[#17171f]">
              Service events & parts-demand history (sample)
            </h2>
            <p className="text-xs text-[#525263]">
              Linked directly to valid Equipment IDs, Depot codes, and compatible Service Parts.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto table-scroll">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#f7f7fa] border-b border-[#e2e2ea] text-xs font-medium text-[#525263]">
                <th className="py-2.5 px-4">Event ID</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Unit / Depot</th>
                <th className="py-2.5 px-3">Part SKU</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3 text-right">Qty</th>
                <th className="py-2.5 px-3">First-visit fill</th>
                <th className="py-2.5 px-4 text-right">Downtime (h)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececf2] text-xs">
              {store.serviceEvents.map((ev) => {
                const part = store.parts.find((p) => p.id === ev.partId);
                return (
                  <tr key={ev.id} className="hover:bg-[#faf9fd]">
                    <td className="py-2.5 px-4 font-mono font-medium text-[#17171f]">{ev.id}</td>
                    <td className="py-2.5 px-3 font-mono text-[#525263]">{formatShortDate(ev.eventDate)}</td>
                    <td className="py-2.5 px-3 font-mono text-[#17171f]">
                      {ev.equipmentId} / {ev.depotId}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#5e22a6]">{part?.sku ?? ev.partId}</td>
                    <td className="py-2.5 px-3 text-[#525263]">
                      {ev.type === 'onwatch_predicted'
                        ? 'OnWatch predicted (sim)'
                        : ev.type === 'preventive'
                          ? 'Preventive'
                          : 'Corrective'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{ev.quantityConsumed}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={
                          ev.type === 'onwatch_predicted'
                            ? 'text-[#5e22a6]'
                            : ev.partAvailableImmediately
                              ? 'text-[#15803d]'
                              : 'text-[#b91c1c] font-medium'
                        }
                      >
                        {ev.type === 'onwatch_predicted'
                          ? 'Open alert'
                          : ev.partAvailableImmediately
                            ? 'Immediate'
                            : 'Delayed (repeat visit)'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#17171f]">
                      {ev.downtimeHours}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
