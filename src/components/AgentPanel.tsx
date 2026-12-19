import { Bot, KeyRound, Loader2, Send, Settings, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  confirmAgentAction,
  fetchAgentStatus,
  removeAgentKey,
  saveAgentKeys,
  sendAgentCommand,
  testAgentKey,
} from '../lib/api';
import type { AgentReply, AgentStatus } from '../types/browser';

interface ChatItem {
  id: string;
  role: 'user' | 'agent';
  text: string;
  reply?: AgentReply;
}

interface AgentPanelProps {
  onAfterCommand: () => void;
  onNotify: (variant: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

const EXAMPLES = [
  'Abre 3 navegadores e pesquisa o preço do iPhone 15',
  'Entra no site example.com e me traz o título da página',
  'Fecha todos os navegadores',
];

export function AgentPanel({ onAfterCommand, onNotify }: AgentPanelProps) {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [command, setCommand] = useState('');
  const [sending, setSending] = useState(false);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keyInputs, setKeyInputs] = useState<Record<number, string>>({ 1: '', 2: '' });
  const [keyBusy, setKeyBusy] = useState<Record<number, string>>({});
  const [saveResult, setSaveResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingKeys, setSavingKeys] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await fetchAgentStatus());
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Falha ao consultar o agente.');
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chat, sending]);

  const pushReply = useCallback((reply: AgentReply) => {
    setChat((prev) => [
      ...prev,
      { id: `${Date.now()}-a`, role: 'agent', text: reply.reply, reply },
    ]);
  }, []);

  const handleSend = async (raw?: string) => {
    const text = (raw ?? command).trim();
    if (!text || sending) return;
    setCommand('');
    setChat((prev) => [...prev, { id: `${Date.now()}-u`, role: 'user', text }]);
    setSending(true);
    try {
      const reply = await sendAgentCommand(text);
      pushReply(reply);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Falha ao falar com o agente.';
      pushReply({ status: 'error', reply: msg, actions: [] });
    } finally {
      setSending(false);
      onAfterCommand();
      void refreshStatus();
    }
  };

  const handleConfirm = async (pendingId: string) => {
    setSending(true);
    try {
      pushReply(await confirmAgentAction(pendingId));
    } catch (err) {
      pushReply({
        status: 'error',
        reply: err instanceof Error ? err.message : 'Falha ao confirmar a ação.',
        actions: [],
      });
    } finally {
      setSending(false);
      onAfterCommand();
    }
  };

  const handleSaveKeys = async () => {
    const filled = [1, 2].filter((slot) => keyInputs[slot].trim());
    if (filled.length === 0) {
      setSaveResult({ ok: false, text: 'Cole pelo menos uma chave antes de salvar.' });
      return;
    }
    setSavingKeys(true);
    setSaveResult(null);
    try {
      const res = await saveAgentKeys(keyInputs);
      const savedSlots = res.results.filter((r) => r.saved).map((r) => r.slot);
      setKeyInputs((prev) => {
        const next = { ...prev };
        for (const slot of savedSlots) next[slot] = '';
        return next;
      });
      const allSaved = res.results.every((r) => r.saved);
      setSaveResult({ ok: allSaved, text: res.message });
      onNotify(allSaved ? 'success' : 'error', allSaved ? 'Chaves salvas' : 'Confira as chaves', res.message);
      await refreshStatus();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Erro ao salvar as chaves.';
      setSaveResult({ ok: false, text });
      onNotify('error', 'Chaves não salvas', text);
      await refreshStatus();
    } finally {
      setSavingKeys(false);
    }
  };

  const handleTestKey = async (slot: number) => {
    setKeyBusy((prev) => ({ ...prev, [slot]: 'testando' }));
    try {
      const typed = keyInputs[slot].trim();
      const res = await testAgentKey(slot, typed || undefined);
      onNotify(res.ok ? 'success' : 'error', `Teste da Chave ${slot}`, res.message);
    } catch (err) {
      onNotify('error', `Teste da Chave ${slot}`, err instanceof Error ? err.message : 'Falha no teste.');
    } finally {
      setKeyBusy((prev) => ({ ...prev, [slot]: '' }));
    }
  };

  const handleRemoveKey = async (slot: number) => {
    setKeyBusy((prev) => ({ ...prev, [slot]: 'removendo' }));
    try {
      await removeAgentKey(slot);
      setKeyInputs((prev) => ({ ...prev, [slot]: '' }));
      onNotify('success', `Chave ${slot} removida`);
      await refreshStatus();
    } catch (err) {
      onNotify('error', `Falha ao remover a Chave ${slot}`, err instanceof Error ? err.message : '');
    } finally {
      setKeyBusy((prev) => ({ ...prev, [slot]: '' }));
    }
  };

  const configured = status?.configured === true;

  return (
    <section id="agente" className="scroll-mt-24 rounded-2xl border border-[#1c2c4a] bg-[#0e1626] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#5ea8ff]/35 bg-[#1a2947] text-[#5ea8ff]">
            <Bot className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white sm:text-lg">Agente de IA</h2>
            <p className="text-xs text-[#95aacf] sm:text-sm">
              Comande todos os navegadores por texto. Ex.: “abre 3 navegadores e pesquisa X”.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              sending
                ? 'border-[#5ea8ff]/40 bg-[#13233f] text-[#9cc4ff]'
                : configured
                  ? 'border-[#3ddc84]/40 bg-[#0f2a1d] text-[#7be7ae]'
                  : 'border-[#e8b93e]/40 bg-[#2a230f] text-[#f2d07b]'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${sending ? 'animate-pulse bg-[#5ea8ff]' : configured ? 'bg-[#3ddc84]' : 'bg-[#e8b93e]'}`} />
            {sending ? 'Executando…' : configured ? 'Pronto' : 'Aguardando chave gratuita'}
          </span>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#24385f] bg-[#131f36] text-[#d5e2f7] transition-colors hover:border-[#5ea8ff]/50 hover:text-white"
            aria-label="Configurações do agente (chaves do Gemini)"
            title="Configurações do agente"
          >
            <Settings className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>

      {!configured && !statusError ? (
        <p className="mt-3 rounded-xl border border-[#e8b93e]/30 bg-[#1d1908] px-3 py-2.5 text-xs leading-relaxed text-[#ecd9a0] sm:text-sm">
          Cole até <strong>2 chaves gratuitas do Gemini</strong> na engrenagem ⚙️ para o agente
          interpretar comandos. Sem chave, ele aceita comandos diretos simples
          (“abre 3 navegadores”, “listar navegadores”, “fechar todos”) e os controles
          manuais seguem normais.
        </p>
      ) : null}
      {statusError ? (
        <p className="mt-3 rounded-xl border border-red-400/30 bg-[#2a1010] px-3 py-2.5 text-xs text-red-200 sm:text-sm">
          {statusError}
        </p>
      ) : null}

      {chat.length > 0 ? (
        <div className="mt-4 max-h-96 space-y-3 overflow-y-auto rounded-xl border border-[#1c2c4a] bg-[#0a1120] p-3">
          {chat.map((item) => (
            <div key={item.id} className={item.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={`max-w-[92%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[80%] ${
                  item.role === 'user'
                    ? 'bg-[#1d4ed8] text-white'
                    : 'border border-[#24385f] bg-[#131f36] text-[#dbe7fb]'
                }`}
              >
                <p>{item.text}</p>
                {item.reply && item.reply.actions.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-t border-white/10 pt-2 text-xs text-[#9cc4ff]">
                    {item.reply.actions.map((action, idx) => (
                      <li key={idx} className="break-words font-mono">
                        ▸ {action.tool}
                        {action.args && Object.keys(action.args).length > 0
                          ? ` ${JSON.stringify(action.args).slice(0, 120)}`
                          : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {item.reply?.pending ? (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleConfirm(item.reply!.pending!.id)}
                    className="mt-3 min-h-[40px] rounded-xl bg-[#e8b93e] px-4 py-2 text-sm font-bold text-[#1d1908] transition-opacity disabled:opacity-50"
                  >
                    Confirmar ação
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          {sending ? (
            <div className="flex items-center gap-2 text-sm text-[#9cc4ff]">
              <Loader2 className="h-4 w-4 animate-spin" /> Agente executando nos navegadores…
            </div>
          ) : null}
          <div ref={chatEndRef} />
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="agent-command">Comando para o agente</label>
        <input
          id="agent-command"
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleSend();
          }}
          placeholder="Ex.: abre 3 navegadores e pesquisa o preço do iPhone 15"
          className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-[#24385f] bg-[#0a1120] px-3.5 py-3 text-sm text-white placeholder:text-[#647da6] focus:border-[#5ea8ff]/60 focus:outline-none"
          autoComplete="off"
        />
        <button
          type="button"
          disabled={sending || !command.trim()}
          onClick={() => void handleSend()}
          className="flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#1d4ed8] px-5 py-3 text-sm font-bold text-white transition-opacity disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Enviar
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            disabled={sending}
            onClick={() => void handleSend(example)}
            className="rounded-full border border-[#24385f] bg-[#131f36] px-3 py-1.5 text-xs text-[#b9c9e4] transition-colors hover:border-[#5ea8ff]/50 hover:text-white disabled:opacity-50"
          >
            {example}
          </button>
        ))}
      </div>

      {settingsOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#04070d]/70 p-0 backdrop-blur-xs sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Configurações do agente">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[#24385f] bg-[#0e1626] p-5 shadow-2xl sm:rounded-3xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#5ea8ff]/35 bg-[#1a2947] text-[#5ea8ff]">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Chaves do Gemini</h3>
                  <p className="text-xs text-[#95aacf]">
                    Até 2 chaves gratuitas do Google AI Studio. O agente usa a Chave 1
                    e, se ela bater limite/erro, tenta a Chave 2 automaticamente.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#24385f] text-[#b3c2dd] hover:bg-[#1a2947] hover:text-white"
                aria-label="Fechar configurações"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <p className="mt-4 rounded-xl border border-[#24385f] bg-[#0a1120] px-3 py-2.5 text-xs leading-relaxed text-[#9bb0d4]">
              As chaves ficam <strong className="text-white">criptografadas no banco SQLite3 do servidor</strong> —
              nunca no código, nunca exibidas de volta. No Render gratuito o disco é
              efêmero: sobrevive à hibernação comum, mas pode zerar em redeploy/reinício
              e aí é preciso colar de novo.
              {status?.keys.envFallbackConfigured
                ? ' Há também uma chave definida no Render (GEMINI_API_KEY) como reserva.'
                : ''}
            </p>

            {[1, 2].map((slot) => {
              const slotStatus = status?.keys.slots.find((s) => s.slot === slot);
              const busy = keyBusy[slot];
              return (
                <div key={slot} className="mt-4 rounded-2xl border border-[#1c2c4a] bg-[#0a1120] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={`gemini-key-${slot}`} className="text-sm font-bold text-white">
                      Chave {slot}
                    </label>
                    <span className={`text-xs font-medium ${slotStatus?.configured ? 'text-[#7be7ae]' : 'text-[#8aa0c7]'}`}>
                      {slotStatus?.configured ? `Salva · ${slotStatus.masked}` : 'Não configurada'}
                    </span>
                  </div>
                  <input
                    id={`gemini-key-${slot}`}
                    type="password"
                    value={keyInputs[slot]}
                    onChange={(e) => setKeyInputs((prev) => ({ ...prev, [slot]: e.target.value }))}
                    placeholder={slotStatus?.configured ? 'Cole uma nova para substituir' : 'Cole a chave do Google AI Studio'}
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="mt-2 min-h-[46px] w-full rounded-xl border border-[#24385f] bg-[#070b14] px-3.5 py-2.5 text-sm text-white placeholder:text-[#647da6] focus:border-[#5ea8ff]/60 focus:outline-none"
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void handleTestKey(slot)}
                      className="min-h-[42px] rounded-xl border border-[#24385f] bg-[#131f36] px-4 py-2 text-sm font-semibold text-[#d5e2f7] disabled:opacity-50"
                    >
                      {busy === 'testando' ? 'Testando…' : 'Testar conexão'}
                    </button>
                    {slotStatus?.configured ? (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void handleRemoveKey(slot)}
                        className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-red-400/40 bg-[#2a1010] px-4 py-2 text-sm font-semibold text-red-200 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" /> Remover
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}

            <button
              type="button"
              disabled={savingKeys}
              onClick={() => void handleSaveKeys()}
              className="mt-4 min-h-[48px] w-full rounded-xl bg-[#1d4ed8] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              {savingKeys ? 'Salvando e validando…' : 'Salvar chaves'}
            </button>
            {saveResult ? (
              <p className={`mt-3 rounded-xl border px-3 py-2.5 text-xs leading-relaxed sm:text-sm ${saveResult.ok ? 'border-[#3ddc84]/40 bg-[#0f2a1d] text-[#b9f4d2]' : 'border-red-400/40 bg-[#2a1010] text-red-200'}`}>
                {saveResult.text}
              </p>
            ) : null}

            <p className="mt-4 text-xs leading-relaxed text-[#8aa0c7]">
              Como pegar a chave gratuita: abra o Google AI Studio → “Get API key” →
              criar chave → copie e cole aqui. Modelo atual: {status?.model || 'gemini-2.5-flash'}.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
