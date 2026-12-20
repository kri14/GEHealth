import { DemandPattern, ForecastModelName, RecommendedActionType } from '../shared/types';

export function formatCurrency(value: number, compact = false): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (compact) {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

export function formatPct(value: number, decimals = 1): string {
  return `${value.toFixed(decimals)}%`;
}

export function formatDemandPattern(pattern: DemandPattern): string {
  const map: Record<DemandPattern, string> = {
    regular: 'Regular',
    intermittent: 'Intermittent',
    seasonal: 'Seasonal',
    sporadic_high: 'Sporadic Surge',
    low_volume_critical: 'Low-Vol Critical',
    obsolescence: 'Obsolescence / EOL',
  };
  return map[pattern];
}

export function formatModelName(model: ForecastModelName): string {
  const map: Record<ForecastModelName, string> = {
    naive: 'Naive',
    seasonal_naive: 'Seasonal Naive',
    moving_average: 'Moving Avg (4w)',
    ets: 'ETS (Exp. Smooth)',
    croston_sba: 'Croston-SBA',
    tsb: 'TSB (Decay)',
  };
  return map[model];
}

export function formatActionLabel(action: RecommendedActionType): string {
  const map: Record<RecommendedActionType, string> = {
    retain: 'Retain Stock',
    transfer: 'Lateral Transfer',
    procure: 'Procure New',
    repair: 'Repair Core',
    refurbish: 'GoldSeal Refurb',
  };
  return map[action];
}

export function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function statusTextColor(status: 'critical' | 'warning' | 'healthy' | 'info' | 'neutral'): string {
  switch (status) {
    case 'critical':
      return 'text-[#b91c1c]';
    case 'warning':
      return 'text-[#b45309]';
    case 'healthy':
      return 'text-[#15803d]';
    case 'info':
      return 'text-[#1d4ed8]';
    default:
      return 'text-[#525263]';
  }
}
