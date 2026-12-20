import React from 'react';
import { CanonicalStore } from '../../../shared/types';
import { formatCurrency } from '../../format';

interface NetworkFlowMapProps {
  store: CanonicalStore;
  onSelectDepot: (depotId: string) => void;
  selectedDepotId?: string | null;
}

export const NetworkFlowMap: React.FC<NetworkFlowMapProps> = ({
  store,
  onSelectDepot,
  selectedDepotId,
}) => {
  // Compute active transfer flows from latest optimization recommendations
  const flowMap = new Map<
    string,
    { fromId: string; toId: string; units: number; valueUsd: number; partSkus: string[]; avgDays: number }
  >();

  for (const rec of store.recommendations) {
    if (rec.action === 'transfer' && rec.sourceDepotId && rec.approvalStatus !== 'rejected') {
      const key = `${rec.sourceDepotId}->${rec.depotId}`;
      const part = store.parts.find((p) => p.id === rec.partId);
      const route = store.transferRoutes.find(
        (r) => r.fromDepotId === rec.sourceDepotId && r.toDepotId === rec.depotId
      );
      const existing = flowMap.get(key) ?? {
        fromId: rec.sourceDepotId,
        toId: rec.depotId,
        units: 0,
        valueUsd: 0,
        partSkus: [],
        avgDays: route?.transitDays ?? 3,
      };
      existing.units += rec.quantity;
      existing.valueUsd += (part?.unitCostUsd ?? 0) * rec.quantity;
      if (part && !existing.partSkus.includes(part.sku)) existing.partSkus.push(part.sku);
      flowMap.set(key, existing);
    }
  }

  const depotStats = store.depots.map((depot) => {
    const records = store.inventory.filter((i) => i.depotId === depot.id);
    const totalAvail = records.reduce((s, r) => s + Math.max(0, r.onHandQty - r.reservedQty), 0);
    const totalOnHand = records.reduce((s, r) => s + r.onHandQty, 0);
    const stockoutRisks = records.filter((r) => {
      const avail = Math.max(0, r.onHandQty - r.reservedQty);
      const fct = store.forecasts.find((f) => f.partId === r.partId && f.depotId === depot.id);
      return avail === 0 && (fct?.totalHorizonDemand ?? 0) > 0.2;
    }).length;
    const invValue = records.reduce((s, r) => {
      const p = store.parts.find((pt) => pt.id === r.partId);
      return s + (p ? r.onHandQty * p.unitCostUsd : 0);
    }, 0);
    const hospitalsCount = store.hospitals.filter((h) => h.servingDepotId === depot.id).length;
    const unitsCount = store.equipmentUnits.filter((u) => {
      const hosp = store.hospitals.find((h) => h.id === u.hospitalId);
      return hosp?.servingDepotId === depot.id;
    }).length;

    return { depot, totalAvail, totalOnHand, stockoutRisks, invValue, hospitalsCount, unitsCount };
  });

  const depotCoord = new Map(store.depots.map((d) => [d.id, { x: d.mapX, y: d.mapY }]));

  // Subtle schematic world grid contours for visual context
  const basePairs = [
    ['DEP-SW', 'DEP-MW'],
    ['DEP-MW', 'DEP-NE'],
    ['DEP-SW', 'DEP-NE'],
    ['DEP-NE', 'DEP-EU'],
    ['DEP-MW', 'DEP-EU'],
    ['DEP-SW', 'DEP-EU'],
  ];

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox="0 0 1000 440"
        className="w-full h-auto min-w-[660px] select-none bg-[#fbfbfd] border border-[#e2e2ea] rounded-md"
        role="img"
        aria-label="Service-parts depot network and recommended lateral transfer flows"
      >
        <defs>
          <marker
            id="arrow-purple"
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#5e22a6" />
          </marker>
          <pattern id="grid-dots" width="28" height="28" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="#dcdce6" />
          </pattern>
        </defs>

        {/* Subtle technical coordinate grid */}
        <rect x="0" y="0" width="1000" height="440" fill="url(#grid-dots)" opacity="0.6" />

        {/* Schematic continental silhouettes (abstract clean technical outlines) */}
        <path
          d="M 105 95 C 190 70, 380 65, 515 110 C 575 130, 595 168, 560 212 C 510 250, 445 278, 390 320 C 335 362, 260 400, 195 365 C 145 335, 110 265, 95 190 Z"
          fill="#f1f1f7"
          stroke="#dcdce8"
          strokeWidth="1.2"
        />
        <path
          d="M 730 115 C 795 92, 895 102, 945 148 C 965 185, 955 260, 895 292 C 835 318, 760 290, 735 235 C 718 195, 712 145, 730 115 Z"
          fill="#f1f1f7"
          stroke="#dcdce8"
          strokeWidth="1.2"
        />

        {/* Region labels */}
        <text x="135" y="102" fontSize="11" fontWeight="600" fill="#7c7c91" letterSpacing="0.06em">
          NORTH AMERICA TERRITORY
        </text>
        <text x="745" y="108" fontSize="11" fontWeight="600" fill="#7c7c91" letterSpacing="0.06em">
          EMEA HUB
        </text>

        {/* Inactive baseline corridors */}
        {basePairs.map(([a, b]) => {
          const p1 = depotCoord.get(a);
          const p2 = depotCoord.get(b);
          if (!p1 || !p2) return null;
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2 - (a === 'DEP-NE' && b === 'DEP-EU' ? 42 : 18);
          return (
            <path
              key={`${a}-${b}`}
              d={`M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`}
              fill="none"
              stroke="#d5d5e2"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
          );
        })}

        {/* Active recommended transfer arcs */}
        {Array.from(flowMap.values()).map((flow) => {
          const p1 = depotCoord.get(flow.fromId);
          const p2 = depotCoord.get(flow.toId);
          if (!p1 || !p2) return null;
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const dist = Math.hypot(dx, dy);
          // Pull start/end back from node box edges
          const padStart = 58;
          const padEnd = 68;
          const sx = p1.x + (dx / dist) * padStart;
          const sy = p1.y + (dy / dist) * padStart;
          const ex = p2.x - (dx / dist) * padEnd;
          const ey = p2.y - (dy / dist) * padEnd;
          const arcLift = flow.fromId === 'DEP-EU' || flow.toId === 'DEP-EU' ? 56 : 36;
          const cx = (sx + ex) / 2;
          const cy = (sy + ey) / 2 - arcLift;
          const labelX = 0.25 * sx + 0.5 * cx + 0.25 * ex;
          const labelY = 0.25 * sy + 0.5 * cy + 0.25 * ey;

          return (
            <g key={`${flow.fromId}-${flow.toId}`}>
              <path
                d={`M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`}
                fill="none"
                stroke="#5e22a6"
                strokeWidth={Math.min(4.2, 1.8 + flow.units * 0.45)}
                markerEnd="url(#arrow-purple)"
              />
              <rect
                x={labelX - 42}
                y={labelY - 12}
                width="84"
                height="24"
                rx="4"
                fill="#ffffff"
                stroke="#5e22a6"
                strokeWidth="1"
              />
              <text
                x={labelX}
                y={labelY + 4}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="600"
                fill="#391068"
                fontFamily="IBM Plex Mono, monospace"
              >
                {flow.units}u · {flow.avgDays}d
              </text>
            </g>
          );
        })}

        {/* Depot Nodes */}
        {depotStats.map(({ depot, totalAvail, totalOnHand, stockoutRisks, invValue, unitsCount }) => {
          const isSelected = selectedDepotId === depot.id;
          const hasCritical = stockoutRisks > 0;
          const borderColor = isSelected
            ? '#5e22a6'
            : hasCritical
              ? '#b91c1c'
              : depot.isRepairCenter
                ? '#5e22a6'
                : '#b7b7c8';

          return (
            <g
              key={depot.id}
              transform={`translate(${depot.mapX - 88}, ${depot.mapY - 46})`}
              onClick={() => onSelectDepot(depot.id)}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onSelectDepot(depot.id);
              }}
              aria-label={`Inspect ${depot.name}, ${totalAvail} available units, ${stockoutRisks} stock-out risk(s)`}
            >
              <rect
                x="0"
                y="0"
                width="176"
                height="92"
                rx="6"
                fill="#ffffff"
                stroke={borderColor}
                strokeWidth={isSelected || hasCritical ? '2' : '1.25'}
              />
              <rect
                x="0"
                y="0"
                width="176"
                height="26"
                rx="6"
                fill={hasCritical ? '#fef2f2' : depot.isRepairCenter ? '#f5f1fa' : '#f4f4f8'}
              />
              <rect
                x="0"
                y="20"
                width="176"
                height="6"
                fill={hasCritical ? '#fef2f2' : depot.isRepairCenter ? '#f5f1fa' : '#f4f4f8'}
              />
              <line x1="0" y1="26" x2="176" y2="26" stroke="#e2e2ea" strokeWidth="1" />

              <text
                x="11"
                y="17"
                fontSize="11.5"
                fontWeight="700"
                fill={hasCritical ? '#991b1b' : '#17171f'}
                fontFamily="IBM Plex Mono, monospace"
              >
                {depot.code}
              </text>
              <text
                x="165"
                y="17"
                textAnchor="end"
                fontSize="10"
                fontWeight="600"
                fill={hasCritical ? '#b91c1c' : depot.isRepairCenter ? '#5e22a6' : '#525263'}
              >
                {hasCritical
                  ? `${stockoutRisks} Risk`
                  : depot.isRepairCenter
                    ? 'Repair Hub'
                    : 'Regional'}
              </text>

              <text x="11" y="45" fontSize="11.5" fontWeight="600" fill="#17171f">
                {depot.city}
              </text>
              <text x="11" y="61" fontSize="10.5" fill="#525263">
                {unitsCount} CT scanners served
              </text>

              <line x1="11" y1="68" x2="165" y2="68" stroke="#ececf2" strokeWidth="1" />
              <text
                x="11"
                y="83"
                fontSize="10.5"
                fill="#17171f"
                fontFamily="IBM Plex Mono, monospace"
              >
                {totalAvail}/{totalOnHand} avail
              </text>
              <text
                x="165"
                y="83"
                textAnchor="end"
                fontSize="10.5"
                fill="#525263"
                fontFamily="IBM Plex Mono, monospace"
              >
                {formatCurrency(invValue, true)}
              </text>
            </g>
          );
        })}

        {/* Compact inline legend inside bottom bar of diagram */}
        <g transform="translate(20, 405)">
          <line x1="0" y1="8" x2="26" y2="8" stroke="#5e22a6" strokeWidth="2.5" markerEnd="url(#arrow-purple)" />
          <text x="34" y="12" fontSize="11" fill="#525263">
            Recommended lateral transfer
          </text>
          <line x1="215" y1="8" x2="241" y2="8" stroke="#c5c5d4" strokeWidth="1.5" strokeDasharray="4 4" />
          <text x="249" y="12" fontSize="11" fill="#525263">
            Eligible corridor (idle)
          </text>
          <rect x="395" y="1" width="14" height="14" rx="2" fill="#fef2f2" stroke="#b91c1c" strokeWidth="1.5" />
          <text x="416" y="12" fontSize="11" fill="#525263">
            Zero-stock critical risk
          </text>
          <text x="960" y="12" textAnchor="end" fontSize="10.5" fill="#6e6e80">
            Click any depot node to filter Inventory Workbench
          </text>
        </g>
      </svg>
    </div>
  );
};
