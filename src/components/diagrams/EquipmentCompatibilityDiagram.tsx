import React from 'react';
import { CanonicalStore } from '../../../shared/types';

interface EquipmentCompatibilityDiagramProps {
  store: CanonicalStore;
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  onInspectPart: (partId: string) => void;
}

export const EquipmentCompatibilityDiagram: React.FC<EquipmentCompatibilityDiagramProps> = ({
  store,
  selectedModelId,
  onSelectModel,
  onInspectPart,
}) => {
  const model = store.equipmentModels.find((m) => m.id === selectedModelId) ?? store.equipmentModels[0];

  // Column X positions in 980 x 430 viewBox
  const colModelX = 24;
  const colCompX = 335;
  const colPartX = 655;

  const modelPositions = new Map<string, number>();
  store.equipmentModels.forEach((m, idx) => {
    modelPositions.set(m.id, 78 + idx * 116);
  });

  const compPositions = new Map<string, number>();
  store.components.forEach((c, idx) => {
    compPositions.set(c.id, 42 + idx * 54);
  });

  const partPositions = new Map<string, number>();
  store.parts.forEach((p, idx) => {
    partPositions.set(p.id, 28 + idx * 39);
  });

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox="0 0 980 432"
        className="w-full h-auto min-w-[700px] select-none bg-[#fbfbfd] border border-[#e2e2ea] rounded-md"
        role="img"
        aria-label="Interactive CT equipment model to component to compatible service-part diagram"
      >
        {/* Column headers */}
        <text x={colModelX} y="20" fontSize="10.5" fontWeight="600" fill="#6e6e80" letterSpacing="0.06em">
          CT EQUIPMENT MODELS
        </text>
        <text x={colCompX} y="20" fontSize="10.5" fontWeight="600" fill="#6e6e80" letterSpacing="0.06em">
          SUBSYSTEM COMPONENTS
        </text>
        <text x={colPartX} y="20" fontSize="10.5" fontWeight="600" fill="#6e6e80" letterSpacing="0.06em">
          SERVICE PARTS (COMPATIBILITY)
        </text>

        {/* Edges: Model -> Component */}
        {store.equipmentModels.map((m) => {
          const my = (modelPositions.get(m.id) ?? 0) + 32;
          const isActiveModel = m.id === model.id;
          return m.componentIds.map((cid) => {
            const cy = (compPositions.get(cid) ?? 0) + 21;
            return (
              <path
                key={`${m.id}-${cid}`}
                d={`M ${colModelX + 230} ${my} C ${colModelX + 280} ${my}, ${colCompX - 50} ${cy}, ${colCompX} ${cy}`}
                fill="none"
                stroke={isActiveModel ? '#5e22a6' : '#e2e2ec'}
                strokeWidth={isActiveModel ? 2 : 1}
                opacity={isActiveModel ? 0.85 : 0.65}
              />
            );
          });
        })}

        {/* Edges: Component -> Part */}
        {store.components.map((c) => {
          const cy = (compPositions.get(c.id) ?? 0) + 21;
          const compActive = model.componentIds.includes(c.id);
          return c.compatiblePartIds.map((pid) => {
            const part = store.parts.find((p) => p.id === pid);
            const py = (partPositions.get(pid) ?? 0) + 15;
            const partCompat = part ? part.compatibleModelIds.includes(model.id) : false;
            const highlighted = compActive && partCompat;
            return (
              <path
                key={`${c.id}-${pid}`}
                d={`M ${colCompX + 236} ${cy} C ${colCompX + 280} ${cy}, ${colPartX - 44} ${py}, ${colPartX} ${py}`}
                fill="none"
                stroke={highlighted ? '#5e22a6' : '#e2e2ec'}
                strokeWidth={highlighted ? 1.8 : 1}
                strokeDasharray={highlighted ? undefined : '3 3'}
                opacity={highlighted ? 0.85 : 0.65}
              />
            );
          });
        })}

        {/* Model Nodes */}
        {store.equipmentModels.map((m) => {
          const y = modelPositions.get(m.id) ?? 0;
          const active = m.id === model.id;
          const fleetCount = store.equipmentUnits.filter((u) => u.modelId === m.id).length;
          return (
            <g
              key={m.id}
              transform={`translate(${colModelX}, ${y})`}
              onClick={() => onSelectModel(m.id)}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onSelectModel(m.id);
              }}
            >
              <rect
                x="0"
                y="0"
                width="230"
                height="64"
                rx="5"
                fill={active ? '#f5f1fa' : '#ffffff'}
                stroke={active ? '#5e22a6' : '#d2d2df'}
                strokeWidth={active ? '2' : '1'}
              />
              <text
                x="12"
                y="24"
                fontSize="12"
                fontWeight="700"
                fill={active ? '#391068' : '#17171f'}
              >
                {m.modelName}
              </text>
              <text x="12" y="42" fontSize="10.5" fill="#525263">
                {m.tier}
              </text>
              <text
                x="218"
                y="54"
                textAnchor="end"
                fontSize="10"
                fill={active ? '#5e22a6' : '#6e6e80'}
                fontFamily="IBM Plex Mono, monospace"
              >
                {fleetCount} units
              </text>
            </g>
          );
        })}

        {/* Component Nodes */}
        {store.components.map((c) => {
          const y = compPositions.get(c.id) ?? 0;
          const active = model.componentIds.includes(c.id);
          return (
            <g key={c.id} transform={`translate(${colCompX}, ${y})`}>
              <rect
                x="0"
                y="0"
                width="236"
                height="42"
                rx="4"
                fill={active ? '#ffffff' : '#f4f4f8'}
                stroke={active ? '#8b5cc4' : '#e2e2ea'}
                strokeWidth={active ? '1.3' : '1'}
              />
              <text
                x="10"
                y="18"
                fontSize="11.2"
                fontWeight={active ? '600' : '500'}
                fill={active ? '#17171f' : '#808094'}
              >
                {c.name}
              </text>
              <text x="10" y="33" fontSize="9.8" fill={active ? '#525263' : '#9696a8'}>
                {active ? c.subsystem : 'Not fitted on selected model'}
              </text>
            </g>
          );
        })}

        {/* Part Nodes */}
        {store.parts.map((p) => {
          const y = partPositions.get(p.id) ?? 0;
          const compat = p.compatibleModelIds.includes(model.id);
          const networkAvail = store.inventory
            .filter((i) => i.partId === p.id)
            .reduce((s, r) => s + Math.max(0, r.onHandQty - r.reservedQty), 0);

          return (
            <g
              key={p.id}
              transform={`translate(${colPartX}, ${y})`}
              onClick={() => onInspectPart(p.id)}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onInspectPart(p.id);
              }}
            >
              <rect
                x="0"
                y="0"
                width="300"
                height="30"
                rx="4"
                fill={compat ? '#ffffff' : '#f5f5f8'}
                stroke={compat ? (p.criticality === 'critical' ? '#5e22a6' : '#c6c6d6') : '#e2e2ea'}
                strokeWidth={compat ? '1.2' : '1'}
                strokeDasharray={compat ? undefined : '3 2'}
              />
              <text
                x="9"
                y="19"
                fontSize="10.2"
                fontWeight="600"
                fontFamily="IBM Plex Mono, monospace"
                fill={compat ? '#17171f' : '#9292a6'}
              >
                {p.sku}
              </text>
              <text
                x="110"
                y="19"
                fontSize="10.2"
                fill={compat ? '#525263' : '#9a9aae'}
              >
                {compat
                  ? p.partFamily
                  : 'Blocked (incompatible)'}
              </text>
              <text
                x="291"
                y="19"
                textAnchor="end"
                fontSize="10"
                fontWeight="600"
                fontFamily="IBM Plex Mono, monospace"
                fill={compat ? (networkAvail <= 3 ? '#b91c1c' : '#15803d') : '#9a9aae'}
              >
                {compat ? `${networkAvail} avail` : 'N/A'}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
