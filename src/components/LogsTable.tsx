import { AlertCircle, RefreshCw, ScrollText, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatTimestamp } from '../lib/url';
import type { LogEntry, LogLevel } from '../types/browser';

interface LogsTableProps {
  logs: LogEntry[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

type FilterOption = 'ALL' | 'INFO' | 'ERROR';

function LevelLabel({ level }: { level: LogLevel }) {
  if (level === 'ERROR') {
    return (
      <span className="font-mono text-xs font-semibold text-rose-300">
        ERROR
      </span>
    );
  }
  if (level === 'WARN') {
    return (
      <span className="font-mono text-xs font-semibold text-amber-300">
        WARN
      </span>
    );
  }
  return (
    <span className="font-mono text-xs font-semibold text-[#5ea8ff]">
      INFO
    </span>
  );
}

export function LogsTable({ logs, loading, error, onRefresh }: LogsTableProps) {
  const [filter, setFilter] = useState<FilterOption>('ALL');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter !== 'ALL' && entry.level !== filter) return false;
      if (query) {
        return (
          entry.message.toLowerCase().includes(query) ||
          entry.timestamp.toLowerCase().includes(query) ||
          entry.level.toLowerCase().includes(query)
        );
      }
      return true;
    });
  }, [logs, filter, search]);

  const infoCount = useMemo(
    () => logs.filter((l) => l.level === 'INFO').length,
    [logs],
  );
  const errorCount = useMemo(
    () => logs.filter((l) => l.level === 'ERROR').length,
    [logs],
  );

  return (
    <section
      id="logs"
      aria-labelledby="logs-title"
      className="scroll-mt-24 rounded-2xl border border-[#233658] bg-[#0e1626] p-4 sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="logs-title" className="text-base font-semibold text-white">
            Logs de eventos
          </h2>
          <p className="mt-1 text-sm text-[#99add0]">
            Histórico retornado em tempo real por <span className="font-mono text-xs text-[#c7d7f0]">GET /api/logs</span>.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[40px] w-fit items-center justify-center gap-2 rounded-xl border border-[#293f66] bg-[#131f36] px-3.5 py-2 text-xs font-medium text-[#d5e2f7] transition-colors hover:border-[#5ea8ff]/50 hover:text-white disabled:opacity-55 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#5ea8ff]' : ''}`} />
          <span>Atualizar logs</span>
        </button>
      </div>

      {/* Filter & search toolbar */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="inline-flex w-fit items-center gap-1 rounded-xl border border-[#24385f] bg-[#070b14] p-1"
          role="group"
          aria-label="Filtrar por nível"
        >
          {(
            [
              { id: 'ALL', label: `Todos (${logs.length})` },
              { id: 'INFO', label: `INFO (${infoCount})` },
              { id: 'ERROR', label: `ERROR (${errorCount})` },
            ] as Array<{ id: FilterOption; label: string }>
          ).map((option) => {
            const active = filter === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setFilter(option.id)}
                className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1a2947] text-white'
                    : 'text-[#8ea4cc] hover:text-white'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:max-w-xs">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6e86b0]"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Filtrar mensagens..."
            aria-label="Filtrar mensagens dos logs"
            className="min-h-[40px] w-full rounded-xl border border-[#293f66] bg-[#070b14] pl-9 pr-3 text-sm text-white placeholder-[#5d749c] transition-colors focus:border-[#5ea8ff] focus:outline-none"
          />
        </div>
      </div>

      {/* Real error display */}
      {error ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3.5 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <p className="break-words leading-relaxed">{error}</p>
        </div>
      ) : null}

      {/* Table / Responsive List */}
      <div className="mt-4 overflow-hidden rounded-xl border border-[#223456] bg-[#070b14]">
        {loading && logs.length === 0 ? (
          <div className="space-y-2 p-4">
            <div className="h-9 animate-pulse rounded-lg bg-[#131f36]" />
            <div className="h-9 animate-pulse rounded-lg bg-[#131f36]/80" />
            <div className="h-9 animate-pulse rounded-lg bg-[#131f36]/60" />
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
            <ScrollText className="h-6 w-6 text-[#58709b]" />
            <p className="mt-2.5 text-sm font-medium text-[#d3def2]">
              {logs.length === 0
                ? 'Nenhum evento registrado'
                : 'Nenhum log corresponde ao filtro atual'}
            </p>
            <p className="mt-1 text-xs text-[#7f96bf]">
              {logs.length === 0
                ? error
                  ? 'Aguardando conexão com a API para exibir os eventos reais.'
                  : 'As ações executadas nos navegadores aparecerão aqui.'
                : 'Ajuste a busca ou selecione "Todos".'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full table-fixed border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#1c2c4a] bg-[#0e1626] text-xs font-semibold text-[#91a7ce]">
                  <th className="w-[88px] px-3 py-3 sm:w-[116px] sm:px-4">
                    Horário
                  </th>
                  <th className="w-[68px] px-2 py-3 sm:w-[88px] sm:px-3">
                    Nível
                  </th>
                  <th className="px-3 py-3 sm:px-4">Mensagem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#182640]">
                {filteredLogs.map((entry) => {
                  const isExpanded = expandedId === entry.id;
                  return (
                    <tr
                      key={entry.id}
                      onClick={() =>
                        setExpandedId(isExpanded ? null : entry.id)
                      }
                      className="cursor-pointer transition-colors hover:bg-[#131f36]/80"
                    >
                      <td className="px-3 py-3 align-top font-mono text-xs tabular-nums text-[#8da3ca] sm:px-4">
                        {formatTimestamp(entry.timestamp)}
                      </td>
                      <td className="px-2 py-3 align-top sm:px-3">
                        <LevelLabel level={entry.level} />
                      </td>
                      <td className="px-3 py-3 align-top text-xs leading-relaxed text-[#e6eefb] sm:px-4 sm:text-[13px]">
                        <p className={isExpanded ? 'break-words whitespace-pre-wrap' : 'truncate'}>
                          {entry.message}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
