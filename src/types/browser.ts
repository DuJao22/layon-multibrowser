export type BrowserStatus = 'online' | 'opening' | 'error';

export type ServerState = 'checking' | 'online' | 'offline';

export type NavSection = 'central' | 'controles' | 'logs';

export type LogLevel = 'INFO' | 'ERROR' | 'WARN';

export interface ServerHealth {
  online: boolean;
  activeSessions: number | null;
  maxSessions: number | null;
  environment?: string;
  message?: string;
}

export interface BrowserSession {
  id: string;
  name: string;
  index: number;
  status: BrowserStatus;
  rawStatus: string;
  url: string;
  title: string;
  error?: string;
  screenshotUrl?: string;
  updatedAt?: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  message: string;
}

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
}

export interface ApiResult<T> {
  data: T;
  status: number;
}
