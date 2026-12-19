import type {
  AgentKeysStatus,
  AgentReply,
  AgentStatus,
  BrowserSession,
  BrowserStatus,
  LogEntry,
  LogLevel,
  ServerHealth,
} from '../types/browser';
import { isSafeDisplayImageSrc } from './url';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toStringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function buildUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
      cache: 'no-store',
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'falha de rede';
    throw new ApiError(`Não foi possível conectar à API (${detail}).`, 0);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();

  if (!response.ok) {
    let errorMsg = `Erro HTTP ${response.status} ao acessar ${path}.`;
    if (text && contentType.includes('application/json')) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) {
          const serverMsg =
            toStringOrEmpty(parsed.error) ||
            toStringOrEmpty(parsed.message) ||
            toStringOrEmpty(parsed.detail);
          if (serverMsg) {
            errorMsg = serverMsg;
          }
        }
      } catch {
        // Fallback to HTTP status message
      }
    } else if (text && !contentType.includes('text/html') && text.length < 240) {
      errorMsg = text.trim();
    }
    throw new ApiError(errorMsg, response.status);
  }

  if (contentType.includes('text/html') || text.trimStart().toLowerCase().startsWith('<!doctype html')) {
    throw new ApiError(
      'API Flask + Playwright não encontrada neste endereço (o servidor retornou HTML em vez de JSON).',
      response.status,
    );
  }

  if (!text.trim()) {
    return {} as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(`Resposta inválida da API em ${path} (JSON esperado).`, response.status);
  }
}

function mapBrowserStatus(raw: string): BrowserStatus {
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'error' ||
    normalized === 'erro' ||
    normalized === 'failed' ||
    normalized === 'crashed' ||
    normalized === 'offline'
  ) {
    return 'error';
  }
  if (
    normalized === 'opening' ||
    normalized === 'abrindo' ||
    normalized === 'starting' ||
    normalized === 'loading' ||
    normalized === 'creating' ||
    normalized === 'pending' ||
    normalized === 'initializing' ||
    normalized === 'navigating'
  ) {
    return 'opening';
  }
  return 'online';
}

function normalizeSession(item: unknown, fallbackIndex: number): BrowserSession | null {
  if (!isRecord(item)) return null;

  const id =
    toStringOrEmpty(item.id) ||
    toStringOrEmpty(item.session_id) ||
    toStringOrEmpty(item.sessionId) ||
    toStringOrEmpty(item.name);

  if (!id) return null;

  const indexNum =
    toNumber(item.index) ??
    toNumber(item.number) ??
    fallbackIndex + 1;

  const rawName = toStringOrEmpty(item.name) || toStringOrEmpty(item.label);
  const name = rawName ? rawName : `Browser ${indexNum}`;

  const rawStatus = toStringOrEmpty(item.status) || toStringOrEmpty(item.state) || 'online';
  const status = mapBrowserStatus(rawStatus);

  const rawScreenshot =
    toStringOrEmpty(item.screenshot_url) ||
    toStringOrEmpty(item.screenshotUrl) ||
    toStringOrEmpty(item.screenshot);

  let screenshotUrl: string | undefined;
  if (rawScreenshot) {
    if (isSafeDisplayImageSrc(rawScreenshot)) {
      screenshotUrl = rawScreenshot;
    } else if (/^[A-Za-z0-9+/=]+$/.test(rawScreenshot.slice(0, 64)) && rawScreenshot.length > 100) {
      screenshotUrl = `data:image/png;base64,${rawScreenshot}`;
    }
  }

  return {
    id,
    name,
    index: indexNum,
    status,
    rawStatus,
    url: toStringOrEmpty(item.url) || toStringOrEmpty(item.current_url),
    title: toStringOrEmpty(item.title) || toStringOrEmpty(item.page_title),
    error: toStringOrEmpty(item.error) || undefined,
    screenshotUrl,
    updatedAt:
      toStringOrEmpty(item.updated_at) ||
      toStringOrEmpty(item.updatedAt) ||
      toStringOrEmpty(item.last_updated) ||
      undefined,
  };
}

function normalizeLogLevel(raw: string): LogLevel {
  const upper = raw.trim().toUpperCase();
  if (upper === 'ERROR' || upper === 'ERR' || upper === 'CRITICAL' || upper === 'FATAL') {
    return 'ERROR';
  }
  if (upper === 'WARN' || upper === 'WARNING') {
    return 'WARN';
  }
  return 'INFO';
}

function normalizeLog(item: unknown, index: number): LogEntry | null {
  if (typeof item === 'string') {
    return {
      id: `log-${index}-${item.slice(0, 12)}`,
      timestamp: '',
      level: item.toUpperCase().includes('ERROR') ? 'ERROR' : 'INFO',
      message: item,
    };
  }
  if (!isRecord(item)) return null;

  const message =
    toStringOrEmpty(item.message) ||
    toStringOrEmpty(item.msg) ||
    toStringOrEmpty(item.text) ||
    toStringOrEmpty(item.event);

  if (!message) return null;

  const timestamp =
    toStringOrEmpty(item.timestamp) ||
    toStringOrEmpty(item.time) ||
    toStringOrEmpty(item.created_at) ||
    toStringOrEmpty(item.createdAt);

  const level = normalizeLogLevel(
    toStringOrEmpty(item.level) || toStringOrEmpty(item.severity) || toStringOrEmpty(item.type) || 'INFO',
  );

  const id =
    toStringOrEmpty(item.id) || `log-${index}-${timestamp}-${message.slice(0, 16)}`;

  return { id, timestamp, level, message };
}

export async function fetchHealth(): Promise<ServerHealth> {
  const data = await requestJson<unknown>('/api/health');
  if (!isRecord(data)) {
    throw new ApiError('Formato inesperado em /api/health.');
  }

  const rawStatus = toStringOrEmpty(data.status).toLowerCase();
  const isOk =
    data.ok === true ||
    data.online === true ||
    data.healthy === true ||
    rawStatus === 'ok' ||
    rawStatus === 'online' ||
    rawStatus === 'healthy' ||
    rawStatus === 'up' ||
    rawStatus === '';

  const activeSessions =
    toNumber(data.active_sessions) ??
    toNumber(data.activeSessions) ??
    toNumber(data.sessions_count) ??
    toNumber(data.active) ??
    toNumber(data.sessions);

  const maxSessions =
    toNumber(data.max_sessions) ??
    toNumber(data.maxSessions) ??
    toNumber(data.session_limit) ??
    toNumber(data.limit) ??
    toNumber(data.max);

  return {
    online: isOk,
    activeSessions,
    maxSessions,
    environment: toStringOrEmpty(data.environment) || toStringOrEmpty(data.env) || undefined,
    message: toStringOrEmpty(data.message) || undefined,
  };
}

export async function fetchSessions(): Promise<{
  sessions: BrowserSession[];
  maxSessions: number | null;
}> {
  const data = await requestJson<unknown>('/api/sessions');
  let rawList: unknown[] = [];
  let maxSessions: number | null = null;

  if (Array.isArray(data)) {
    rawList = data;
  } else if (isRecord(data)) {
    const candidate = data.sessions ?? data.browsers ?? data.items ?? data.data;
    if (Array.isArray(candidate)) {
      rawList = candidate;
    }
    maxSessions =
      toNumber(data.max_sessions) ??
      toNumber(data.maxSessions) ??
      toNumber(data.session_limit) ??
      toNumber(data.limit);
  }

  const sessions = rawList
    .map((item, idx) => normalizeSession(item, idx))
    .filter((item): item is BrowserSession => item !== null);

  return { sessions, maxSessions };
}

export async function createSession(url?: string): Promise<BrowserSession | null> {
  const body: JsonRecord = {};
  if (url) {
    body.url = url;
  }
  const data = await requestJson<unknown>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (isRecord(data)) {
    const inner = data.session ?? data.data ?? data;
    return normalizeSession(inner, 0);
  }
  return null;
}

export async function openAllSessions(url?: string): Promise<{ message?: string; count?: number }> {
  const body: JsonRecord = {};
  if (url) {
    body.url = url;
  }
  const data = await requestJson<unknown>('/api/sessions/open-all', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (isRecord(data)) {
    const count =
      toNumber(data.opened) ??
      toNumber(data.count) ??
      (Array.isArray(data.sessions) ? data.sessions.length : undefined) ??
      undefined;
    return {
      message: toStringOrEmpty(data.message) || undefined,
      count: count ?? undefined,
    };
  }
  return {};
}

export async function navigateSession(id: string, url: string): Promise<BrowserSession | null> {
  const data = await requestJson<unknown>(
    `/api/sessions/${encodeURIComponent(id)}/navigate`,
    {
      method: 'POST',
      body: JSON.stringify({ url }),
    },
  );
  if (isRecord(data)) {
    const inner = data.session ?? data.data ?? data;
    return normalizeSession(inner, 0);
  }
  return null;
}

export async function fetchSessionScreenshot(
  id: string,
): Promise<{ src: string; isObjectUrl: boolean }> {
  const path = `/api/sessions/${encodeURIComponent(id)}/screenshot?t=${Date.now()}`;
  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      method: 'GET',
      cache: 'no-store',
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'falha de rede';
    throw new ApiError(`Falha ao carregar tela da sessão (${detail}).`, 0);
  }

  if (!response.ok) {
    throw new ApiError(`Não foi possível obter o screenshot (HTTP ${response.status}).`, response.status);
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

  if (contentType.startsWith('image/')) {
    const blob = await response.blob();
    if (blob.size === 0) {
      throw new ApiError('Screenshot vazio retornado pela API.');
    }
    return { src: URL.createObjectURL(blob), isObjectUrl: true };
  }

  if (contentType.includes('application/json')) {
    const data: unknown = await response.json();
    if (isRecord(data)) {
      const candidate =
        toStringOrEmpty(data.image) ||
        toStringOrEmpty(data.screenshot) ||
        toStringOrEmpty(data.data_url) ||
        toStringOrEmpty(data.url);

      if (candidate) {
        if (isSafeDisplayImageSrc(candidate)) {
          return { src: candidate, isObjectUrl: false };
        }
        const mime = toStringOrEmpty(data.mime_type) || 'image/png';
        return { src: `data:${mime};base64,${candidate}`, isObjectUrl: false };
      }
    }
  }

  throw new ApiError('Formato de screenshot não suportado pela API.');
}

export async function closeSession(id: string): Promise<void> {
  await requestJson<unknown>(`/api/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function closeAllSessions(): Promise<{ message?: string }> {
  const data = await requestJson<unknown>('/api/sessions/close-all', {
    method: 'POST',
  });
  if (isRecord(data)) {
    return { message: toStringOrEmpty(data.message) || undefined };
  }
  return {};
}

export async function fetchLogs(): Promise<LogEntry[]> {
  const data = await requestJson<unknown>('/api/logs');
  let rawList: unknown[] = [];
  if (Array.isArray(data)) {
    rawList = data;
  } else if (isRecord(data)) {
    const candidate = data.logs ?? data.events ?? data.entries ?? data.items ?? data.data;
    if (Array.isArray(candidate)) {
      rawList = candidate;
    }
  }

  return rawList
    .map((item, idx) => normalizeLog(item, idx))
    .filter((item): item is LogEntry => item !== null);
}


function normalizeKeys(raw: unknown): AgentKeysStatus {
  const data = isRecord(raw) ? raw : {};
  const rawSlots = Array.isArray(data.slots) ? data.slots : [];
  const slots = [1, 2].map((slot) => {
    const item = rawSlots.find((x) => isRecord(x) && toNumber(x.slot) === slot);
    const rec = isRecord(item) ? item : {};
    return {
      slot,
      configured: rec.configured === true,
      masked: toStringOrEmpty(rec.masked) || null,
    };
  });
  return {
    slots,
    envFallbackConfigured: data.env_fallback_configured === true,
    notice: toStringOrEmpty(data.notice),
  };
}

export async function fetchAgentStatus(): Promise<AgentStatus> {
  const data = await requestJson<unknown>('/api/agent/status');
  const rec = isRecord(data) ? data : {};
  return {
    configured: rec.configured === true,
    model: toStringOrEmpty(rec.model),
    message: toStringOrEmpty(rec.message),
    running: rec.running === true,
    keys: normalizeKeys(rec.keys),
  };
}

export interface SaveKeyResult {
  slot: number;
  saved: boolean;
  validation: string;
  message: string;
}

export async function saveAgentKeys(
  keys: Record<number, string>,
): Promise<{ message: string; results: SaveKeyResult[]; keys: AgentKeysStatus }> {
  const payload: Record<string, string> = {};
  for (const slot of [1, 2]) {
    const value = (keys[slot] ?? '').trim();
    if (value) payload[String(slot)] = value;
  }
  const data = await requestJson<unknown>('/api/agent/keys', {
    method: 'POST',
    body: JSON.stringify({ keys: payload }),
  });
  const rec = isRecord(data) ? data : {};
  const rawResults = Array.isArray(rec.results) ? rec.results : [];
  const results = rawResults.filter(isRecord).map((r) => ({
    slot: toNumber(r.slot) ?? 0,
    saved: r.saved === true,
    validation: toStringOrEmpty(r.validation),
    message: toStringOrEmpty(r.message),
  }));
  return {
    message: toStringOrEmpty(rec.message),
    results,
    keys: normalizeKeys(rec.keys),
  };
}

export async function testAgentKey(
  slot: number,
  key?: string,
): Promise<{ ok: boolean; message: string }> {
  const data = await requestJson<unknown>('/api/agent/keys/test', {
    method: 'POST',
    body: JSON.stringify(key ? { slot, key } : { slot }),
  });
  const rec = isRecord(data) ? data : {};
  return { ok: rec.ok === true, message: toStringOrEmpty(rec.message) };
}

export async function removeAgentKey(slot: number): Promise<AgentKeysStatus> {
  const data = await requestJson<unknown>(`/api/agent/keys/${slot}`, {
    method: 'DELETE',
  });
  const rec = isRecord(data) ? data : {};
  return normalizeKeys(rec.keys);
}

function normalizeAgentReply(raw: unknown): AgentReply {
  const rec = isRecord(raw) ? raw : {};
  const rawActions = Array.isArray(rec.actions) ? rec.actions : [];
  const actions = rawActions
    .filter(isRecord)
    .map((a) => ({
      tool: toStringOrEmpty(a.tool),
      args: isRecord(a.args) ? a.args : {},
      result: a.result,
    }));
  const pending = isRecord(rec.pending)
    ? { id: toStringOrEmpty(rec.pending.id), description: toStringOrEmpty(rec.pending.description) }
    : undefined;
  return {
    status: toStringOrEmpty(rec.status) || 'ok',
    mode: toStringOrEmpty(rec.mode) || undefined,
    reply: toStringOrEmpty(rec.reply),
    actions,
    pending: pending?.id ? pending : undefined,
  };
}

export async function sendAgentCommand(command: string): Promise<AgentReply> {
  const data = await requestJson<unknown>('/api/agent/command', {
    method: 'POST',
    body: JSON.stringify({ command }),
  });
  return normalizeAgentReply(data);
}

export async function confirmAgentAction(pendingId: string): Promise<AgentReply> {
  const data = await requestJson<unknown>('/api/agent/confirm', {
    method: 'POST',
    body: JSON.stringify({ pending_id: pendingId }),
  });
  return normalizeAgentReply(data);
}
