import { AlertCircle, Cloud, Globe, Plus, RefreshCw } from 'lucide-react';
import type { BrowserSession } from '../types/browser';
import { BrowserCard } from './BrowserCard';

interface ScreenshotMapEntry {
  src?: string;
  loading: boolean;
  error?: string;
}

interface BrowserGridProps {
  sessions: BrowserSession[];
  loading: boolean;
  apiError: string | null;
  screenshots: Record<string, ScreenshotMapEntry>;
  navigatingIds: Record<string, boolean>;
  closingIds: Record<string, boolean>;
  creating: boolean;
  onCreateBrowser: () => void;
  onRetryConnection: () => void;
  onNavigate: (id: string, url: string) => void;
  onRefreshScreenshot: (id: string) => void;
  onCloseOne: (id: string, name: string) => void;
}

function SessionSkeleton() {
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-[#223456] bg-[#1a2947]/65 p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 animate-pulse rounded-xl bg-[#24385f]" />
          <div className="space-y-1.5">
            <div className="h-3.5 w-24 animate-pulse rounded bg-[#24385f]" />
            <div className="h-3 w-36 animate-pulse rounded bg-[#203152]" />
          </div>
        </div>
        <div className="h-6 w-16 animate-pulse rounded-full bg-[#24385f]" />
      </div>
      <div className="aspect-video w-full animate-pulse rounded-xl bg-[#0e1626]" />
      <div className="h-10 w-full animate-pulse rounded-xl bg-[#0e1626]" />
      <div className="grid grid-cols-3 gap-2">
        <div className="h-10 animate-pulse rounded-xl bg-[#24385f]" />
        <div className="h-10 animate-pulse rounded-xl bg-[#203152]" />
        <div className="h-10 animate-pulse rounded-xl bg-[#203152]" />
      </div>
    </div>
  );
}

export function BrowserGrid({
  sessions,
  loading,
  apiError,
  screenshots,
  navigatingIds,
  closingIds,
  creating,
  onCreateBrowser,
  onRetryConnection,
  onNavigate,
  onRefreshScreenshot,
  onCloseOne,
}: BrowserGridProps) {
  const activeCount = sessions.length;

  return (
    <section
      id="central"
      aria-labelledby="central-title"
      className="scroll-mt-24 rounded-2xl border border-[#233658] bg-[#0e1626] p-4 sm:p-6"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="central-title" className="text-base font-semibold text-white">
            Central de navegadores
          </h2>
          <p className="mt-1 text-sm text-[#99add0]">
            Acompanhe cada instância real aberta no servidor Flask + Playwright.
          </p>
        </div>

        <button
          type="button"
          onClick={onRetryConnection}
          className="inline-flex min-h-[40px] w-fit items-center justify-center gap-2 rounded-xl border border-[#293f66] bg-[#131f36] px-3.5 py-2 text-xs font-medium text-[#d5e2f7] transition-colors hover:border-[#5ea8ff]/50 hover:text-white whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Sincronizar</span>
        </button>
      </div>

      {/* Real API error state */}
      {apiError ? (
        <div
          role="alert"
          className="mt-5 flex flex-col gap-3 rounded-2xl border border-rose-400/35 bg-rose-500/10 p-4 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-rose-100">
                Erro ao consultar a API de navegadores
              </p>
              <p className="mt-1 break-words text-xs leading-relaxed text-rose-200/90">
                {apiError}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetryConnection}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-300/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500/25 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : null}

      {/* Content */}
      <div className="mt-5">
        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            <SessionSkeleton />
            <SessionSkeleton />
          </div>
        ) : sessions.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {sessions.map((session) => {
              const shot = screenshots[session.id];
              return (
                <BrowserCard
                  key={session.id}
                  session={session}
                  screenshotSrc={shot?.src}
                  screenshotLoading={shot?.loading ?? false}
                  screenshotError={shot?.error}
                  navigating={Boolean(navigatingIds[session.id])}
                  closing={Boolean(closingIds[session.id])}
                  onNavigate={onNavigate}
                  onRefreshScreenshot={onRefreshScreenshot}
                  onClose={onCloseOne}
                />
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#2c426a] bg-[#070b14]/65 px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#2a3f68] bg-[#1a2947] text-[#5ea8ff]">
              <Globe className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-white">
              Nenhum navegador aberto no momento
            </h3>
            <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[#95aacf]">
              {apiError
                ? 'Conecte o backend Flask + Playwright para listar e controlar sessões reais aqui.'
                : 'Nenhuma sessão está ativa no servidor agora. Use "Novo navegador" ou "Abrir todos automaticamente" para iniciar.'}
            </p>
            <button
              type="button"
              onClick={onCreateBrowser}
              disabled={creating}
              className="mt-5 inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#5ea8ff] px-4 py-2 text-sm font-semibold text-[#070b14] transition-colors hover:bg-[#7bb8ff] disabled:opacity-55 whitespace-nowrap"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              <span>Novo navegador</span>
            </button>
          </div>
        )}
      </div>

      {/* Footer with real active count and environment */}
      <footer className="mt-6 flex flex-col gap-2 border-t border-[#1c2c4a] pt-4 text-xs text-[#93a9ce] sm:flex-row sm:items-center sm:justify-between">
        <div className="font-mono tabular-nums">
          {activeCount === 1
            ? '1 navegador ativo'
            : `${activeCount} navegadores ativos`}
        </div>
        <div className="inline-flex items-center gap-1.5 font-medium text-[#c5d4ee]">
          <Cloud className="h-3.5 w-3.5 text-[#5ea8ff]" />
          <span>Ambiente: Nuvem</span>
        </div>
      </footer>
    </section>
  );
}
