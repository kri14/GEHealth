/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Boxes,
  CheckSquare,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  Menu,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { CanonicalStore, FinancialModelOutput } from '../shared/types';
import { api } from './api';
import { CommandCentreView, NavTab } from './components/views/CommandCentreView';
import { EquipmentIntelligenceView } from './components/views/EquipmentIntelligenceView';
import { InventoryWorkbenchView } from './components/views/InventoryWorkbenchView';
import { DecisionWorkbenchView } from './components/views/DecisionWorkbenchView';
import { ScenarioLabView } from './components/views/ScenarioLabView';
import { FinancialCentreView } from './components/views/FinancialCentreView';
import { ModelMonitoringView } from './components/views/ModelMonitoringView';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'command', label: 'Command Centre', subtitle: 'Network risk overview', icon: LayoutDashboard },
  { id: 'equipment', label: 'Equipment Intelligence', subtitle: 'Signals & compatibility', icon: Cpu },
  { id: 'inventory', label: 'Inventory Workbench', subtitle: 'Depot stock & edits', icon: Boxes },
  { id: 'decisions', label: 'Decision Workbench', subtitle: 'Recommendations & approvals', icon: CheckSquare },
  { id: 'scenarios', label: 'Scenario Laboratory', subtitle: 'Monte Carlo simulation', icon: FlaskConical },
  { id: 'finance', label: 'Financial Centre', subtitle: 'Provisional business case', icon: BarChart3 },
  { id: 'monitoring', label: 'Model Monitoring', subtitle: 'Backtest, drift & audit', icon: Activity },
];

export default function App() {
  const [store, setStore] = useState<CanonicalStore | null>(null);
  const [financialDefault, setFinancialDefault] = useState<FinancialModelOutput | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('command');
  const [navFilter, setNavFilter] = useState<{ depotId?: string; partId?: string }>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const fetchBootstrap = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.bootstrap();
      setStore(data.store);
      setFinancialDefault(data.financialDefault);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach PARTS+ backend.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBootstrap();
  }, []);

  const handleNavigate = (tab: NavTab, filter?: { depotId?: string; partId?: string }) => {
    setActiveTab(tab);
    setNavFilter(filter ?? {});
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStoreUpdate = (updated: CanonicalStore, message: string) => {
    setStore(updated);
    showToast(message);
  };

  const handleRerunOptimization = async () => {
    setBusyAction(true);
    try {
      const res = await api.rerunOptimization();
      setStore(res.store);
      showToast(
        `Forecasts & optimization rerun complete — status: ${res.store.latestOptimization.status}.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Optimization failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleResetDemo = async () => {
    setBusyAction(true);
    try {
      const res = await api.resetDemoData();
      setStore(res.store);
      setFinancialDefault(res.financialDefault);
      showToast('Synthetic demonstration dataset reset to initial seeded baseline.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab)!;
  const pendingCount = store
    ? store.recommendations.filter((r) => r.action !== 'retain' && r.approvalStatus === 'pending')
        .length
    : 0;

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f7f7fa] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="text-lg font-bold tracking-tight text-[#391068]">PARTS+</p>
          <p className="text-xs text-[#525263]">
            Running initial demand backtest, network optimization & simulation…
          </p>
        </div>
      </div>
    );
  }

  if (loadError || !store || !financialDefault) {
    return (
      <div className="min-h-screen bg-[#f7f7fa] flex items-center justify-center p-6">
        <div className="bg-white border border-[#e2e2ea] rounded-md p-6 max-w-md w-full space-y-3">
          <h1 className="text-base font-semibold text-[#17171f]">Connection unavailable</h1>
          <p className="text-xs text-[#525263]">{loadError ?? 'Failed to initialize store.'}</p>
          <button
            onClick={fetchBootstrap}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#5e22a6] rounded cursor-pointer"
          >
            Retry connection
          </button>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#e2e2ea]">
      {/* Brand header */}
      <div className="h-14 px-5 flex items-center justify-between border-b border-[#e2e2ea] shrink-0">
        <button
          onClick={() => handleNavigate('command')}
          className="text-left cursor-pointer whitespace-nowrap"
        >
          <span className="text-lg font-bold tracking-tight text-[#391068]">PARTS+</span>
        </button>
        <button
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-[#525263] cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary module navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Main modules">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => handleNavigate(item.id)}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-left transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#f5f1fa] text-[#391068] font-semibold'
                  : 'text-[#525263] hover:bg-[#f7f7fa] hover:text-[#17171f]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#5e22a6]' : 'text-[#6e6e80]'
                  }`}
                />
                <span className="text-[13px] truncate">{item.label}</span>
              </span>
              {item.id === 'decisions' && pendingCount > 0 && (
                <span className="font-mono text-[11px] font-semibold text-[#5e22a6] shrink-0">
                  {pendingCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Quiet provenance & reset footer */}
      <div className="p-4 border-t border-[#e2e2ea] space-y-3 bg-[#fbfbfd] text-[11px] text-[#525263]">
        <div className="space-y-1">
          <p className="font-semibold text-[#17171f]">Demonstration dataset</p>
          <p className="leading-relaxed">
            Synthetic CT pilot network (4 depots, 12 scanners, 10 parts). Not live GE HealthCare operational data.
          </p>
        </div>
        <button
          onClick={handleResetDemo}
          disabled={busyAction}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#525263] bg-white border border-[#d6d6e2] rounded hover:text-[#17171f] hover:border-[#b5b5c7] transition-colors cursor-pointer disabled:opacity-50"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset demo data
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f7f7fa] text-[#17171f]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] h-full shadow-xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-[#17171f]/35"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Crisp 3-zone Top Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#e2e2ea] px-4 lg:px-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-[#525263] hover:text-[#17171f] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-baseline gap-2 min-w-0 truncate">
              <h1 className="text-[15px] font-semibold text-[#17171f] whitespace-nowrap">
                {activeNavMeta.label}
              </h1>
              <span className="hidden sm:inline text-xs text-[#6e6e80] truncate">
                / {activeNavMeta.subtitle}
              </span>
            </div>
          </div>

          <div className="hidden md:block text-xs text-[#6e6e80] whitespace-nowrap">
            CT-led pilot · Synthetic demo data · Decision support only
          </div>

          <div className="shrink-0">
            <button
              onClick={handleRerunOptimization}
              disabled={busyAction}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#5e22a6] hover:bg-[#4b1987] rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
              {busyAction ? 'Solving…' : 'Run optimization'}
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 px-4 lg:px-7 py-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'command' && (
            <CommandCentreView store={store} onNavigate={handleNavigate} />
          )}
          {activeTab === 'equipment' && (
            <EquipmentIntelligenceView
              store={store}
              onStoreUpdate={handleStoreUpdate}
              onInspectPart={(partId) => handleNavigate('inventory', { partId })}
            />
          )}
          {activeTab === 'inventory' && (
            <InventoryWorkbenchView
              key={`${navFilter.depotId ?? 'all'}-${navFilter.partId ?? 'all'}`}
              store={store}
              initialDepotFilter={navFilter.depotId}
              initialPartFilter={navFilter.partId}
              onStoreUpdate={handleStoreUpdate}
            />
          )}
          {activeTab === 'decisions' && (
            <DecisionWorkbenchView store={store} onStoreUpdate={handleStoreUpdate} />
          )}
          {activeTab === 'scenarios' && (
            <ScenarioLabView store={store} onStoreUpdate={handleStoreUpdate} />
          )}
          {activeTab === 'finance' && (
            <FinancialCentreView store={store} initialModel={financialDefault} />
          )}
          {activeTab === 'monitoring' && <ModelMonitoringView store={store} />}
        </main>

        {/* Quiet, non-telemetry footer */}
        <footer className="px-4 lg:px-7 py-4 border-t border-[#e2e2ea] bg-white text-[11px] text-[#6e6e80] flex flex-wrap items-center justify-between gap-2">
          <span>
            PARTS+ Service-Parts Decision Intelligence · Product concept inspired by GE HealthCare Think Aloud 2026 case brief
          </span>
          <span>
            Compassion Purple UI is a product adaptation · No live ERP execution or clinical prediction implied
          </span>
        </footer>
      </div>

      {/* Transient notification toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 bg-[#17171f] text-white text-xs rounded-md shadow-lg flex items-center justify-between gap-3"
        >
          <span>{toast}</span>
          <button
            onClick={() => setToast(null)}
            className="text-[#c9c9d6] hover:text-white cursor-pointer shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
