import type { BrowserStatus, ServerState } from '../types/browser';

interface BrowserStatusBadgeProps {
  status: BrowserStatus;
}

const BROWSER_STATUS_META: Record<
  BrowserStatus,
  { label: string; dot: string; ping?: string; text: string; surface: string }
> = {
  online: {
    label: 'Online',
    dot: 'bg-[#3ddc84]',
    ping: 'bg-[#3ddc84]',
    text: 'text-[#6ee7a4]',
    surface: 'bg-[#3ddc84]/12 border-[#3ddc84]/30',
  },
  opening: {
    label: 'Abrindo',
    dot: 'bg-[#5ea8ff]',
    ping: 'bg-[#5ea8ff]',
    text: 'text-[#8cc2ff]',
    surface: 'bg-[#5ea8ff]/12 border-[#5ea8ff]/30',
  },
  error: {
    label: 'Erro',
    dot: 'bg-rose-400',
    text: 'text-rose-300',
    surface: 'bg-rose-500/12 border-rose-400/30',
  },
};

export function BrowserStatusBadge({ status }: BrowserStatusBadgeProps) {
  const meta = BROWSER_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${meta.surface} ${meta.text}`}
    >
      <span className="relative flex h-2 w-2 shrink-0">
        {meta.ping ? (
          <span
            aria-hidden="true"
            className={`status-ping absolute inline-flex h-full w-full rounded-full ${meta.ping}`}
          />
        ) : null}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${meta.dot}`} />
      </span>
      <span>{meta.label}</span>
    </span>
  );
}

interface ServerStatusBadgeProps {
  state: ServerState;
  activeSessions: number;
  maxSessions: number | null;
}

export function ServerStatusBadge({
  state,
  activeSessions,
  maxSessions,
}: ServerStatusBadgeProps) {
  const isOnline = state === 'online';
  const isChecking = state === 'checking';

  const containerClass = isOnline
    ? 'border-[#3ddc84]/30 bg-[#3ddc84]/10 text-[#d8fbe6]'
    : isChecking
      ? 'border-[#5ea8ff]/30 bg-[#5ea8ff]/10 text-[#cfe5ff]'
      : 'border-rose-400/35 bg-rose-500/10 text-rose-200';

  const dotClass = isOnline
    ? 'bg-[#3ddc84]'
    : isChecking
      ? 'bg-[#5ea8ff]'
      : 'bg-rose-400';

  const label = isOnline
    ? 'Servidor online'
    : isChecking
      ? 'Verificando servidor'
      : 'Servidor offline';

  const countText =
    state === 'online'
      ? maxSessions !== null
        ? `${activeSessions}/${maxSessions} sessões`
        : `${activeSessions} ativa${activeSessions === 1 ? '' : 's'}`
      : state === 'offline'
        ? 'API inacessível'
        : 'Conectando';

  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-full border px-3 py-1.5 text-xs font-medium whitespace-nowrap max-w-full ${containerClass}`}
      aria-live="polite"
    >
      <span className="relative flex h-2 w-2 shrink-0">
        {isOnline || isChecking ? (
          <span
            aria-hidden="true"
            className={`status-ping absolute inline-flex h-full w-full rounded-full ${dotClass}`}
          />
        ) : null}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${dotClass}`} />
      </span>
      <span className="whitespace-nowrap">{label}</span>
      <span aria-hidden="true" className="text-white/30">
        ·
      </span>
      <span className="font-mono tabular-nums text-white/90 whitespace-nowrap">
        {countText}
      </span>
    </div>
  );
}
