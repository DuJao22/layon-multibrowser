import { Globe, Loader2, Play, Plus, Power } from 'lucide-react';
import type { ServerState } from '../types/browser';

interface ControlsPanelProps {
  globalUrl: string;
  onGlobalUrlChange: (value: string) => void;
  onCreateBrowser: () => void;
  onOpenAll: () => void;
  onRequestCloseAll: () => void;
  creating: boolean;
  openingAll: boolean;
  closingAll: boolean;
  activeCount: number;
  maxSessions: number | null;
  serverState: ServerState;
}

export function ControlsPanel({
  globalUrl,
  onGlobalUrlChange,
  onCreateBrowser,
  onOpenAll,
  onRequestCloseAll,
  creating,
  openingAll,
  closingAll,
  activeCount,
  maxSessions,
  serverState,
}: ControlsPanelProps) {
  const limitText =
    maxSessions !== null
      ? `Limite informado pelo servidor: até ${maxSessions} navegador${maxSessions === 1 ? '' : 'es'} simultâneo${maxSessions === 1 ? '' : 's'} (${activeCount} em uso).`
      : serverState === 'online'
        ? 'O servidor não informou um limite máximo fixo de sessões na resposta atual.'
        : 'O limite real de sessões será exibido assim que a API Flask + Playwright responder.';

  const limitReached = maxSessions !== null && activeCount >= maxSessions;

  return (
    <section
      id="controles"
      aria-labelledby="controles-title"
      className="scroll-mt-24 rounded-2xl border border-[#233658] bg-[#0e1626] p-4 sm:p-6"
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h2 id="controles-title" className="text-base font-semibold text-white">
            Controles principais
          </h2>
          <p className="mt-1 text-sm text-[#99add0]">
            Defina uma URL inicial opcional e gerencie a abertura em lote das sessões.
          </p>
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onCreateBrowser();
        }}
        className="mt-5 flex flex-col gap-3"
      >
        <div className="min-w-0">
          <label
            htmlFor="global-initial-url"
            className="mb-1.5 block text-xs font-medium text-[#b5c5e2]"
          >
            URL inicial global
          </label>
          <div className="relative flex items-center">
            <Globe
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#7891bd]"
            />
            <input
              id="global-initial-url"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={globalUrl}
              onChange={(event) => onGlobalUrlChange(event.target.value)}
              placeholder="https://exemplo.com.br"
              className="min-h-[44px] w-full rounded-xl border border-[#293f66] bg-[#070b14] pl-10 pr-4 text-sm text-white placeholder-[#5d749c] transition-colors focus:border-[#5ea8ff] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="submit"
            disabled={creating || openingAll || closingAll || limitReached}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#5ea8ff] px-4 py-2.5 text-sm font-semibold text-[#070b14] transition-colors duration-150 hover:bg-[#7bb8ff] disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto whitespace-nowrap"
          >
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4 stroke-[2.5]" />
            )}
            <span>{creating ? 'Criando...' : 'Novo navegador'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenAll}
            disabled={openingAll || creating || closingAll}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#5ea8ff]/40 bg-[#1a2947] px-4 py-2.5 text-sm font-medium text-white transition-colors duration-150 hover:border-[#5ea8ff]/70 hover:bg-[#213358] disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto whitespace-nowrap"
          >
            {openingAll ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#5ea8ff]" />
            ) : (
              <Play className="h-4 w-4 text-[#5ea8ff]" />
            )}
            <span>
              {openingAll ? 'Abrindo todos...' : 'Abrir todos automaticamente'}
            </span>
          </button>

          <button
            type="button"
            onClick={onRequestCloseAll}
            disabled={closingAll || activeCount === 0}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-rose-200 transition-colors duration-150 hover:border-rose-400/60 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45 sm:ml-auto sm:w-auto whitespace-nowrap"
          >
            {closingAll ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Power className="h-4 w-4" />
            )}
            <span>{closingAll ? 'Encerrando...' : 'Encerrar todos'}</span>
          </button>
        </div>
      </form>

      <p className="mt-4 border-t border-[#1c2c4a] pt-3.5 text-xs leading-relaxed text-[#8fa5cb]">
        {limitText}
        {limitReached ? (
          <span className="ml-1 font-medium text-amber-300">
            Encerre uma sessão para liberar espaço.
          </span>
        ) : null}
      </p>
    </section>
  );
}
