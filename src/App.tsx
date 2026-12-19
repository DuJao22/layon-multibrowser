import { Menu } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentPanel } from './components/AgentPanel';
import { AlertDialog } from './components/AlertDialog';
import { BrowserGrid } from './components/BrowserGrid';
import { ControlsPanel } from './components/ControlsPanel';
import { LogsTable } from './components/LogsTable';
import { Sidebar } from './components/Sidebar';
import { ServerStatusBadge } from './components/StatusBadge';
import { ToastViewport } from './components/ToastViewport';
import { useMultiBrowser } from './hooks/useMultiBrowser';
import type { NavSection, ToastItem, ToastVariant } from './types/browser';

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('central');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalUrl, setGlobalUrl] = useState('');
  const [closeAllDialogOpen, setCloseAllDialogOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toastTimers = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimers.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (variant: ToastVariant, title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [{ id, variant, title, description }, ...prev].slice(0, 4));

      const timeoutId = window.setTimeout(() => {
        dismissToast(id);
      }, variant === 'error' ? 6000 : 4200);
      toastTimers.current.set(id, timeoutId);
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const mb = useMultiBrowser({ onNotify: notify });

  const handleSelectSection = useCallback((section: NavSection) => {
    setActiveSection(section);
    const el = document.getElementById(section);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleConfirmCloseAll = async () => {
    await mb.handleCloseAll();
    setCloseAllDialogOpen(false);
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[#070b14] text-white">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        activeCount={mb.activeCount}
        maxSessions={mb.maxSessions}
      />

      <div className="flex min-h-screen flex-col lg:pl-64">
        {/* Compact sticky top header (fits mobile cleanly within 15% cap) */}
        <header className="sticky top-0 z-20 border-b border-[#1c2c4a] bg-[#0e1626]/95 px-4 py-3.5 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#24385f] bg-[#131f36] text-[#d5e2f7] transition-colors hover:border-[#5ea8ff]/50 hover:text-white lg:hidden"
                aria-label="Abrir menu de navegação"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold tracking-tight text-white sm:text-xl">
                  MultiBrowser Cloud
                </h1>
                <p className="hidden truncate text-xs text-[#95aacf] sm:block">
                  Central para criar, abrir e controlar múltiplos navegadores na nuvem.
                </p>
              </div>
            </div>

            <div className="hidden shrink-0 sm:block">
              <ServerStatusBadge
                state={mb.serverState}
                activeSessions={mb.activeCount}
                maxSessions={mb.maxSessions}
              />
            </div>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-6 sm:py-6 lg:px-8">
          {/* Mobile description + live server status */}
          <div className="flex flex-col gap-3 sm:hidden">
            <p className="text-sm leading-relaxed text-[#9bb0d4]">
              Central para criar, abrir e controlar múltiplos navegadores na nuvem.
            </p>
            <div className="w-fit max-w-full">
              <ServerStatusBadge
                state={mb.serverState}
                activeSessions={mb.activeCount}
                maxSessions={mb.maxSessions}
              />
            </div>
          </div>

          {/* 3. Controles principais */}
          <ControlsPanel
            globalUrl={globalUrl}
            onGlobalUrlChange={setGlobalUrl}
            onCreateBrowser={() => void mb.handleCreateBrowser(globalUrl)}
            onOpenAll={() => void mb.handleOpenAll(globalUrl)}
            onRequestCloseAll={() => setCloseAllDialogOpen(true)}
            creating={mb.creating}
            openingAll={mb.openingAll}
            closingAll={mb.closingAll}
            activeCount={mb.activeCount}
            maxSessions={mb.maxSessions}
            serverState={mb.serverState}
          />

          {/* Agente de IA */}
          <AgentPanel onAfterCommand={() => void mb.refreshAll(false)} onNotify={notify} />

          {/* 4. Central de navegadores */}
          <BrowserGrid
            sessions={mb.sessions}
            loading={mb.sessionsLoading}
            apiError={mb.apiError}
            screenshots={mb.screenshots}
            navigatingIds={mb.navigatingIds}
            closingIds={mb.closingIds}
            creating={mb.creating}
            onCreateBrowser={() => void mb.handleCreateBrowser(globalUrl)}
            onRetryConnection={() => void mb.refreshAll(true)}
            onNavigate={(id, url) => void mb.handleNavigate(id, url)}
            onRefreshScreenshot={(id) => void mb.loadScreenshot(id, false)}
            onCloseOne={(id, name) => void mb.handleCloseOne(id, name)}
          />

          {/* 5. Logs de eventos */}
          <LogsTable
            logs={mb.logs}
            loading={mb.logsLoading}
            error={mb.logsError}
            onRefresh={() => void mb.refreshLogs()}
          />
        </main>
      </div>

      {/* Confirmation dialog for Encerrar todos */}
      <AlertDialog
        open={closeAllDialogOpen}
        title="Encerrar todos os navegadores?"
        description={`Essa ação enviará o comando para fechar ${
          mb.activeCount === 1
            ? 'a sessão ativa'
            : `todas as ${mb.activeCount} sessões ativas`
        } na nuvem imediatamente.`}
        confirmLabel="Encerrar todos"
        busy={mb.closingAll}
        onConfirm={() => void handleConfirmCloseAll()}
        onClose={() => setCloseAllDialogOpen(false)}
      />

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
