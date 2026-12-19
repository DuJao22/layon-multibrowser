import {
  ArrowRight,
  Globe,
  ImageOff,
  Loader2,
  Power,
  RefreshCw,
} from 'lucide-react';
import { useState } from 'react';
import type { BrowserSession } from '../types/browser';
import { GlowCard } from './GlowCard';
import { BrowserStatusBadge } from './StatusBadge';

interface BrowserCardProps {
  session: BrowserSession;
  screenshotSrc?: string;
  screenshotLoading: boolean;
  screenshotError?: string;
  navigating: boolean;
  closing: boolean;
  onNavigate: (id: string, url: string) => void;
  onRefreshScreenshot: (id: string) => void;
  onClose: (id: string, name: string) => void;
}

export function BrowserCard({
  session,
  screenshotSrc,
  screenshotLoading,
  screenshotError,
  navigating,
  closing,
  onNavigate,
  onRefreshScreenshot,
  onClose,
}: BrowserCardProps) {
  const [targetUrl, setTargetUrl] = useState('');
  const [imageBroken, setImageBroken] = useState(false);

  const effectiveSrc = !imageBroken ? screenshotSrc ?? session.screenshotUrl : undefined;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onNavigate(session.id, targetUrl);
  };

  return (
    <GlowCard className="flex flex-col p-4 sm:p-5">
      <div className="flex h-full flex-col gap-4">
        {/* Card Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#2d446e] bg-[#0e1626] text-[#5ea8ff]">
              <Globe className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-white">
                {session.name}
              </h3>
              <p className="truncate text-xs text-[#9cb0d4]" title={session.title || session.url}>
                {session.title || (session.url ? session.url : 'Sem título disponível')}
              </p>
            </div>
          </div>

          <BrowserStatusBadge status={session.status} />
        </div>

        {/* Current URL line if available */}
        {session.url ? (
          <p
            className="truncate font-mono text-[11px] text-[#869fc8]"
            title={session.url}
          >
            {session.url}
          </p>
        ) : null}

        {/* Screenshot Preview */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[#263a60] bg-[#070b14]">
          {effectiveSrc ? (
            <img
              src={effectiveSrc}
              alt={`Captura atual de ${session.name}`}
              referrerPolicy="no-referrer"
              onLoad={() => setImageBroken(false)}
              onError={() => setImageBroken(true)}
              className="h-full w-full object-cover object-top"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
              {screenshotLoading || session.status === 'opening' ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin text-[#5ea8ff]" />
                  <p className="text-xs text-[#9cb0d4]">
                    {session.status === 'opening'
                      ? 'Inicializando navegador...'
                      : 'Carregando captura de tela...'}
                  </p>
                </>
              ) : (
                <>
                  <ImageOff className="h-5 w-5 text-[#5e77a3]" />
                  <p className="max-w-[240px] text-xs leading-relaxed text-[#869fc8]">
                    {screenshotError || 'Nenhuma captura disponível ainda. Use "Atualizar tela".'}
                  </p>
                </>
              )}
            </div>
          )}

          {screenshotLoading && effectiveSrc ? (
            <div className="absolute inset-0 flex items-center justify-center bg-[#070b14]/60 backdrop-blur-[1px]">
              <Loader2 className="h-5 w-5 animate-spin text-[#5ea8ff]" />
            </div>
          ) : null}
        </div>

        {/* Real session error if present */}
        {session.error ? (
          <p className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-200 break-words">
            {session.error}
          </p>
        ) : null}

        {/* Navigate form */}
        <form onSubmit={handleSubmit} className="mt-auto flex flex-col gap-2.5">
          <div>
            <label htmlFor={`url-${session.id}`} className="sr-only">
              Nova página para {session.name}
            </label>
            <input
              id={`url-${session.id}`}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={targetUrl}
              onChange={(event) => setTargetUrl(event.target.value)}
              placeholder="Nova página"
              className="min-h-[42px] w-full rounded-xl border border-[#2c436c] bg-[#070b14] px-3.5 text-sm text-white placeholder-[#5e76a1] transition-colors focus:border-[#5ea8ff] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="submit"
              disabled={navigating || closing}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#5ea8ff] px-3 py-2 text-xs font-semibold text-[#070b14] transition-colors hover:bg-[#7bb8ff] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap"
            >
              {navigating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowRight className="h-3.5 w-3.5" />
              )}
              <span>{navigating ? 'Indo...' : 'Ir para URL'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setImageBroken(false);
                onRefreshScreenshot(session.id);
              }}
              disabled={screenshotLoading || closing}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#2f4772] bg-[#0e1626] px-3 py-2 text-xs font-medium text-[#dce6f7] transition-colors hover:border-[#5ea8ff]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${screenshotLoading ? 'animate-spin text-[#5ea8ff]' : ''}`}
              />
              <span>Atualizar tela</span>
            </button>

            <button
              type="button"
              onClick={() => onClose(session.id, session.name)}
              disabled={closing}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-200 transition-colors hover:border-rose-400/60 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap"
            >
              {closing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Power className="h-3.5 w-3.5" />
              )}
              <span>{closing ? 'Fechando...' : 'Encerrar'}</span>
            </button>
          </div>
        </form>
      </div>
    </GlowCard>
  );
}
