import { useCallback, useEffect, useRef, useState } from 'react';
import {
  closeAllSessions,
  closeSession,
  createSession,
  fetchHealth,
  fetchLogs,
  fetchSessionScreenshot,
  fetchSessions,
  navigateSession,
  openAllSessions,
} from '../lib/api';
import { normalizeTargetUrl } from '../lib/url';
import type {
  BrowserSession,
  LogEntry,
  ServerHealth,
  ServerState,
  ToastVariant,
} from '../types/browser';

interface ScreenshotState {
  src?: string;
  isObjectUrl: boolean;
  loading: boolean;
  error?: string;
}

interface UseMultiBrowserOptions {
  onNotify: (variant: ToastVariant, title: string, description?: string) => void;
}

export function useMultiBrowser({ onNotify }: UseMultiBrowserOptions) {
  const [serverState, setServerState] = useState<ServerState>('checking');
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [sessions, setSessions] = useState<BrowserSession[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [logsLoading, setLogsLoading] = useState(true);

  const [apiError, setApiError] = useState<string | null>(null);
  const [logsError, setLogsError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [openingAll, setOpeningAll] = useState(false);
  const [closingAll, setClosingAll] = useState(false);
  const [navigatingIds, setNavigatingIds] = useState<Record<string, boolean>>({});
  const [closingIds, setClosingIds] = useState<Record<string, boolean>>({});
  const [screenshots, setScreenshots] = useState<Record<string, ScreenshotState>>({});

  const screenshotsRef = useRef<Record<string, ScreenshotState>>({});
  screenshotsRef.current = screenshots;

  const revokeObjectUrl = useCallback((state?: ScreenshotState) => {
    if (state?.isObjectUrl && state.src?.startsWith('blob:')) {
      URL.revokeObjectURL(state.src);
    }
  }, []);

  useEffect(() => {
    return () => {
      Object.values(screenshotsRef.current).forEach((entry) => revokeObjectUrl(entry));
    };
  }, [revokeObjectUrl]);

  const loadScreenshot = useCallback(
    async (id: string, silent = false) => {
      setScreenshots((prev) => ({
        ...prev,
        [id]: {
          ...prev[id],
          isObjectUrl: prev[id]?.isObjectUrl ?? false,
          loading: true,
          error: undefined,
        },
      }));

      try {
        const result = await fetchSessionScreenshot(id);
        setScreenshots((prev) => {
          const previous = prev[id];
          if (previous?.isObjectUrl && previous.src !== result.src) {
            revokeObjectUrl(previous);
          }
          return {
            ...prev,
            [id]: {
              src: result.src,
              isObjectUrl: result.isObjectUrl,
              loading: false,
              error: undefined,
            },
          };
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao atualizar tela.';
        setScreenshots((prev) => ({
          ...prev,
          [id]: {
            ...prev[id],
            isObjectUrl: prev[id]?.isObjectUrl ?? false,
            loading: false,
            error: msg,
          },
        }));
        if (!silent) {
          onNotify('error', 'Erro ao atualizar tela', msg);
        }
      }
    },
    [onNotify, revokeObjectUrl],
  );

  const refreshAll = useCallback(
    async (showManualFeedback = false) => {
      const [healthRes, sessionsRes, logsRes] = await Promise.allSettled([
        fetchHealth(),
        fetchSessions(),
        fetchLogs(),
      ]);

      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
        setServerState(healthRes.value.online ? 'online' : 'offline');
      } else {
        setHealth(null);
        setServerState('offline');
      }

      if (sessionsRes.status === 'fulfilled') {
        const nextSessions = sessionsRes.value.sessions;
        setSessions(nextSessions);
        setApiError(null);

        if (sessionsRes.value.maxSessions !== null) {
          setHealth((prev) => ({
            online: prev?.online ?? healthRes.status === 'fulfilled',
            activeSessions: prev?.activeSessions ?? nextSessions.length,
            maxSessions: sessionsRes.value.maxSessions ?? prev?.maxSessions ?? null,
            environment: prev?.environment,
            message: prev?.message,
          }));
        }

        // Remove stale screenshot entries for closed sessions
        const activeIds = new Set(nextSessions.map((s) => s.id));
        setScreenshots((prev) => {
          let changed = false;
          const next: Record<string, ScreenshotState> = {};
          for (const [key, value] of Object.entries(prev)) {
            if (activeIds.has(key)) {
              next[key] = value;
            } else {
              revokeObjectUrl(value);
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        // Automatically fetch screenshot once for newly online sessions without one
        for (const session of nextSessions) {
          const existing = screenshotsRef.current[session.id];
          if (!existing && !session.screenshotUrl && session.status === 'online') {
            void loadScreenshot(session.id, true);
          }
        }
      } else {
        const msg =
          sessionsRes.reason instanceof Error
            ? sessionsRes.reason.message
            : healthRes.status === 'rejected' && healthRes.reason instanceof Error
              ? healthRes.reason.message
              : 'Não foi possível consultar as sessões na API.';
        setSessions([]);
        setApiError(msg);
      }
      setSessionsLoading(false);

      if (logsRes.status === 'fulfilled') {
        setLogs(logsRes.value);
        setLogsError(null);
      } else {
        const msg =
          logsRes.reason instanceof Error
            ? logsRes.reason.message
            : 'Não foi possível consultar os logs de eventos.';
        setLogsError(msg);
      }
      setLogsLoading(false);

      if (showManualFeedback) {
        if (sessionsRes.status === 'fulfilled' && logsRes.status === 'fulfilled') {
          onNotify('success', 'Dados atualizados', 'Estado sincronizado com a API.');
        } else {
          const errMsg =
            sessionsRes.status === 'rejected' && sessionsRes.reason instanceof Error
              ? sessionsRes.reason.message
              : 'Falha parcial ao consultar a API.';
          onNotify('error', 'Falha ao atualizar dados', errMsg);
        }
      }
    },
    [loadScreenshot, onNotify, revokeObjectUrl],
  );

  const refreshLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const nextLogs = await fetchLogs();
      setLogs(nextLogs);
      setLogsError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar logs.';
      setLogsError(msg);
      onNotify('error', 'Erro ao carregar logs', msg);
    } finally {
      setLogsLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void refreshAll(false);
    const intervalId = window.setInterval(() => {
      void refreshAll(false);
    }, 10000);
    return () => window.clearInterval(intervalId);
  }, [refreshAll]);

  const handleCreateBrowser = useCallback(
    async (rawUrl: string) => {
      const normalized = normalizeTargetUrl(rawUrl);
      if (!normalized.valid) {
        onNotify('error', 'URL inválida', normalized.error);
        return;
      }

      setCreating(true);
      try {
        const created = await createSession(normalized.url || undefined);
        onNotify(
          'success',
          'Novo navegador solicitado',
          created?.name
            ? `${created.name} foi adicionado à fila de abertura.`
            : 'Sessão criada na API.',
        );
        await refreshAll(false);
        if (created?.id) {
          void loadScreenshot(created.id, true);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao criar novo navegador.';
        onNotify('error', 'Falha ao criar navegador', msg);
      } finally {
        setCreating(false);
      }
    },
    [loadScreenshot, onNotify, refreshAll],
  );

  const handleOpenAll = useCallback(
    async (rawUrl: string) => {
      const normalized = normalizeTargetUrl(rawUrl);
      if (!normalized.valid) {
        onNotify('error', 'URL inválida', normalized.error);
        return;
      }

      setOpeningAll(true);
      try {
        const res = await openAllSessions(normalized.url || undefined);
        onNotify(
          'success',
          'Abertura automática iniciada',
          res.message ||
            (typeof res.count === 'number'
              ? `${res.count} navegador(es) sendo inicializado(s).`
              : 'Comando enviado para abrir todos os navegadores.'),
        );
        await refreshAll(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao abrir todos os navegadores.';
        onNotify('error', 'Falha na abertura automática', msg);
      } finally {
        setOpeningAll(false);
      }
    },
    [onNotify, refreshAll],
  );

  const handleCloseAll = useCallback(async () => {
    setClosingAll(true);
    try {
      const res = await closeAllSessions();
      Object.values(screenshotsRef.current).forEach((entry) => revokeObjectUrl(entry));
      setScreenshots({});
      onNotify(
        'success',
        'Todos os navegadores encerrados',
        res.message || 'Comando de encerramento concluído.',
      );
      await refreshAll(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao encerrar todos os navegadores.';
      onNotify('error', 'Falha ao encerrar navegadores', msg);
    } finally {
      setClosingAll(false);
    }
  }, [onNotify, refreshAll, revokeObjectUrl]);

  const handleNavigate = useCallback(
    async (id: string, rawUrl: string) => {
      if (!rawUrl.trim()) {
        onNotify('error', 'Informe uma URL', 'Digite o endereço no campo "Nova página".');
        return;
      }
      const normalized = normalizeTargetUrl(rawUrl);
      if (!normalized.valid) {
        onNotify('error', 'URL inválida', normalized.error);
        return;
      }

      setNavigatingIds((prev) => ({ ...prev, [id]: true }));
      try {
        await navigateSession(id, normalized.url);
        onNotify('success', 'Navegação enviada', normalized.url);
        await refreshAll(false);
        await loadScreenshot(id, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao navegar para a URL.';
        onNotify('error', 'Falha ao navegar', msg);
      } finally {
        setNavigatingIds((prev) => ({ ...prev, [id]: false }));
      }
    },
    [loadScreenshot, onNotify, refreshAll],
  );

  const handleCloseOne = useCallback(
    async (id: string, name: string) => {
      setClosingIds((prev) => ({ ...prev, [id]: true }));
      try {
        await closeSession(id);
        setScreenshots((prev) => {
          revokeObjectUrl(prev[id]);
          const next = { ...prev };
          delete next[id];
          return next;
        });
        onNotify('success', `${name} encerrado`, 'Sessão removida da nuvem.');
        await refreshAll(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao encerrar sessão.';
        onNotify('error', `Falha ao encerrar ${name}`, msg);
      } finally {
        setClosingIds((prev) => ({ ...prev, [id]: false }));
      }
    },
    [onNotify, refreshAll, revokeObjectUrl],
  );

  const activeCount = sessions.length;
  const maxSessions = health?.maxSessions ?? null;

  return {
    serverState,
    health,
    sessions,
    logs,
    activeCount,
    maxSessions,
    sessionsLoading,
    logsLoading,
    apiError,
    logsError,
    creating,
    openingAll,
    closingAll,
    navigatingIds,
    closingIds,
    screenshots,
    refreshAll,
    refreshLogs,
    loadScreenshot,
    handleCreateBrowser,
    handleOpenAll,
    handleCloseAll,
    handleNavigate,
    handleCloseOne,
  };
}
