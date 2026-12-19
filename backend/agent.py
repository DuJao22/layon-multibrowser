"""Agente de IA gratuita (Gemini) que comanda os navegadores do MultiBrowser.

- A chave vem SOMENTE da variável de ambiente GEMINI_API_KEY (painel do
  Render). Nunca é gravada no repo, enviada ao frontend ou escrita em log.
- Sem chave, nenhum texto é fingido como resposta de IA: apenas comandos
  diretos determinísticos e seguros (listar/abrir/fechar) são executados,
  rotulados como "direto-sem-ia".
- O modelo só age pelas ferramentas reais fornecidas pelo backend, com
  limite de passos. Ações sensíveis param para confirmação humana e
  CAPTCHA/código/senha param para handoff humano (ver app.py).
"""
import json
import os
import re
import urllib.error
import urllib.request

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

# Chaves coladas pelo usuário na engrenagem do painel: gravadas no
# SQLite3 (backend/db.py) CRIPTOGRAFADAS em repouso, nunca em texto
# puro, nunca no repo/log/frontend. No Render gratuito o disco é
# efêmero: sobrevive à hibernação comum, pode zerar em redeploy.
import db as _db


def _stored_key(slot):
    try:
        return _db.get_setting(f"gemini_key_{slot}")
    except Exception:
        return ""


def _candidate_keys():
    keys = []
    for slot in (1, 2):
        value = _stored_key(slot)
        if value:
            keys.append((f"Chave {slot}", value))
    if GEMINI_API_KEY:
        keys.append(("Chave do Render (GEMINI_API_KEY)", GEMINI_API_KEY))
    return keys


def _mask(key):
    return ("••••" + key[-4:]) if len(key) >= 4 else "••••"


def set_runtime_key(slot, key):
    if slot not in (1, 2):
        raise ValueError("Slot de chave inválido (use 1 ou 2).")
    key = (key or "").strip()
    if len(key) < 20 or len(key) > 200 or any(c.isspace() for c in key):
        raise ValueError("Chave com formato inválido. Cole a chave completa do Google AI Studio.")
    _db.set_setting(f"gemini_key_{slot}", key)


def save_key_verified(slot, key, transport=None):
    """Valida e grava a chave, conferindo a leitura de volta do SQLite3.

    Retorna dict por slot: {slot, saved, validation, message}.
    Chave comprovadamente inválida NÃO é gravada. Falha inconclusiva
    (cota/rede/modelo/erro) grava com aviso, para o agente tentar usar
    e rotacionar — nunca descarta silenciosamente o que o usuário colou.
    """
    if slot not in (1, 2):
        raise ValueError("Slot de chave inválido (use 1 ou 2).")
    key = (key or "").strip()
    if len(key) < 20 or len(key) > 200 or any(c.isspace() for c in key):
        return {"slot": slot, "saved": False, "validation": "invalid",
                "message": (f"Chave {slot} não salva: formato inválido. "
                            "Cole a chave completa do Google AI Studio, "
                            "sem espaços.")}
    ok, message, kind = test_gemini_key(key, transport=transport)
    if not ok and kind == "invalid":
        return {"slot": slot, "saved": False, "validation": kind,
                "message": f"Chave {slot} não salva. {message}"}
    set_runtime_key(slot, key)
    if _stored_key(slot) != key:
        return {"slot": slot, "saved": False, "validation": "error",
                "message": (f"Chave {slot} não confirmou a gravação no "
                            "banco SQLite3. Tente salvar de novo; se "
                            "persistir, o disco do servidor pode estar "
                            "com problema.")}
    if ok:
        return {"slot": slot, "saved": True, "validation": "valid",
                "message": f"Chave {slot} salva e validada. {message}"}
    return {"slot": slot, "saved": True, "validation": kind,
            "message": (f"Chave {slot} salva no banco, mas a validação "
                        f"foi inconclusiva ({kind}): {message} O agente "
                        "vai tentar usá-la e rotacionar para a outra "
                        "chave se precisar.")}


def remove_runtime_key(slot):
    if slot not in (1, 2):
        raise ValueError("Slot de chave inválido (use 1 ou 2).")
    _db.delete_setting(f"gemini_key_{slot}")


def keys_status():
    return {
        "slots": [{"slot": slot, "configured": bool(_stored_key(slot)),
                   "masked": _mask(_stored_key(slot)) if _stored_key(slot) else None}
                  for slot in (1, 2)],
        "env_fallback_configured": bool(GEMINI_API_KEY),
        "storage": "sqlite3-criptografado",
        "notice": ("As chaves ficam criptografadas no banco SQLite3 do "
                   "servidor. No Render gratuito o disco é efêmero: "
                   "sobrevive à hibernação comum, mas pode zerar em "
                   "redeploy/reinício e aí é preciso colar de novo."),
    }


def test_gemini_key(key, transport=None):
    """Chamada mínima real para validar a chave.

    Retorna (ok, mensagem, tipo), tipo em: valid, invalid, quota,
    network, model, error. Só "invalid" comprova chave ruim; os demais
    são inconclusivos e não devem impedir salvar (bug corrigido em
    2026-12-19: validação falhando por cota/rede descartava a chave).
    """
    key = (key or "").strip()
    if not key:
        return False, "Nenhuma chave informada.", "invalid"
    if transport is not None:
        result = transport(key)
        if len(result) == 2:
            ok, message = result
            return ok, message, ("valid" if ok else "error")
        return result
    url = (f"https://generativelanguage.googleapis.com/v1beta/models/"
           f"{GEMINI_MODEL}:generateContent")
    payload = {"contents": [{"parts": [{"text": "Responda apenas: ok"}]}],
               "generationConfig": {"maxOutputTokens": 8, "temperature": 0}}
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
        method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if data.get("candidates"):
            return True, f"Chave válida e modelo {GEMINI_MODEL} respondendo.", "valid"
        return False, "A API respondeu sem conteúdo; confira o modelo/chave.", "model"
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            body = json.loads(exc.read().decode("utf-8"))
            detail = (body.get("error") or {}).get("message", "")[:240]
        except Exception:
            pass
        if exc.code == 429:
            return False, "Sem cota no momento (429): a chave pode estar certa, mas o limite gratuito foi atingido. " + detail, "quota"
        if exc.code == 404:
            return False, f"Modelo {GEMINI_MODEL} não encontrado para esta chave (404). " + detail, "model"
        if exc.code in (400, 401, 403):
            lowered = detail.lower()
            if "api key not valid" in lowered or "api_key_invalid" in lowered or exc.code == 401:
                return False, "Chave inválida: o Google recusou esta chave. Confira se copiou a chave completa do AI Studio. " + detail, "invalid"
            return False, "Chave sem permissão para este modelo/API. " + detail, "model"
        return False, f"Erro da API do Gemini (HTTP {exc.code}). {detail}", "error"
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        reason = getattr(exc, "reason", exc)
        return False, f"Falha de rede ao testar a chave: {reason}", "network"

AGENT_MAX_STEPS = max(1, min(int(os.environ.get("AGENT_MAX_STEPS", "12")), 25))
AGENT_TIMEOUT_S = max(10, min(int(os.environ.get("AGENT_TIMEOUT_S", "90")), 240))

SYSTEM_PROMPT = """Você é o agente do Layon MultiBrowser, uma central de navegadores na nuvem.
Responda sempre em português brasileiro, de forma direta e honesta.
Use as ferramentas para executar o comando do usuário nos navegadores reais.
Regras obrigatórias:
- Nunca invente conteúdo de página, preço, título ou resultado: só afirme o que as ferramentas retornaram. Se algo falhar, diga o erro real.
- Respeite o limite de navegadores simultâneos informado no contexto.
- Para pesquisar/ler uma página, navegue e depois use extract_page antes de concluir.
- Nunca tente burlar CAPTCHA, código de verificação, login, paywall ou limites de sites. Se encontrar isso, pare e peça a ação humana.
- Nunca peça nem digite senha/código. Login é feito pelo próprio usuário na tela.
- Ações de pagar, comprar, publicar, enviar, excluir ou confirmar algo relevante exigem confirmação humana no painel; as ferramentas vão parar sozinhas nesses casos.
- Ao terminar, resuma o que foi feito e o que foi encontrado, citando os navegadores pelo nome (Browser 1, 2...).
"""

TOOL_DECLARATIONS = [
    {"name": "list_sessions", "description": "Lista os navegadores abertos com nome, status, URL e título.",
     "parameters": {"type": "OBJECT", "properties": {}}},
    {"name": "create_browser", "description": "Cria 1 navegador novo e abre a URL informada (ou a padrão).",
     "parameters": {"type": "OBJECT", "properties": {
         "url": {"type": "STRING", "description": "URL http/https pública para abrir."}}}},
    {"name": "open_all", "description": "Abre vários navegadores de uma vez na mesma URL inicial.",
     "parameters": {"type": "OBJECT", "properties": {
         "count": {"type": "INTEGER", "description": "Quantidade desejada (respeita o limite do servidor)."},
         "url": {"type": "STRING", "description": "URL inicial http/https pública."}}}},
    {"name": "navigate", "description": "Navega um navegador existente para uma nova URL.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING", "description": "Nome (Browser 1) ou id da sessão."},
         "url": {"type": "STRING", "description": "URL http/https pública."}},
         "required": ["session", "url"]}},
    {"name": "click", "description": "Clica num elemento visível pelo texto do botão/link, ou por seletor CSS simples.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING"},
         "text": {"type": "STRING", "description": "Texto visível do botão ou link."},
         "selector": {"type": "STRING", "description": "Seletor CSS simples (opcional, prefira text)."}},
         "required": ["session"]}},
    {"name": "type_text", "description": "Digita texto num campo visível (busca/formulário comum). Nunca use para senha ou código.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING"},
         "text": {"type": "STRING", "description": "Texto a digitar (nunca senha/código)."},
         "label": {"type": "STRING", "description": "Rótulo/placeholder do campo."},
         "selector": {"type": "STRING", "description": "Seletor CSS simples do campo (opcional)."},
         "submit": {"type": "BOOLEAN", "description": "Pressionar Enter depois de digitar."}},
         "required": ["session", "text"]}},
    {"name": "scroll", "description": "Rola a página para cima ou para baixo.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING"},
         "direction": {"type": "STRING", "enum": ["down", "up"]},
         "amount": {"type": "INTEGER", "description": "Pixels a rolar (padrão 800)."}},
         "required": ["session"]}},
    {"name": "extract_page", "description": "Extrai título, URL, texto visível resumido, links e campos/botões da página atual.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING"}}, "required": ["session"]}},
    {"name": "screenshot", "description": "Atualiza a captura de tela do navegador no painel e retorna título/URL atuais.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING"}}, "required": ["session"]}},
    {"name": "close_browser", "description": "Encerra 1 navegador.",
     "parameters": {"type": "OBJECT", "properties": {
         "session": {"type": "STRING"}}, "required": ["session"]}},
    {"name": "close_all", "description": "Encerra todos os navegadores abertos.",
     "parameters": {"type": "OBJECT", "properties": {}}},
]


class NeedsConfirmation(Exception):
    """Ação sensível aguardando confirmação humana no painel."""

    def __init__(self, description, tool, args):
        super().__init__(description)
        self.description = description
        self.tool = tool
        self.args = args


class HumanHandoff(Exception):
    """Ponto que só o usuário pode concluir (CAPTCHA, código, senha...)."""


def agent_status():
    configured = bool(_candidate_keys())
    return {
        "configured": configured,
        "provider": "gemini",
        "model": GEMINI_MODEL,
        "max_steps": AGENT_MAX_STEPS,
        "keys": keys_status(),
        "message": ("Agente de IA pronto." if configured else
                    "Agente aguardando chave gratuita: cole até 2 chaves do "
                    "Gemini na engrenagem de configurações do painel (ou "
                    "defina GEMINI_API_KEY no Render). Os controles manuais "
                    "e comandos diretos simples seguem funcionando."),
    }


# ------------------------------------------------------- comandos diretos
_URL_RE = re.compile(r"(https?://[^\s]+|(?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:/[^\s]*)?)", re.I)


def _extract_url(text):
    m = _URL_RE.search(text or "")
    return m.group(1).rstrip(".,)") if m else None


def parse_direct_command(command):
    """Comandos seguros sem IA. Retorna (tool, args) ou None."""
    text = (command or "").strip().lower()
    if not text:
        return None
    if re.search(r"\b(fecha|fechar|encerra|encerrar)\b.*\btodos\b", text) or text in ("fechar todos", "encerrar todos"):
        return ("close_all", {})
    if re.search(r"\b(lista|listar|quais|status)\b.*\b(navegador|browser|sess)", text) or text in ("status", "listar"):
        return ("list_sessions", {})
    m = re.search(r"\b(abre|abrir|cria|criar)\s+(\d+)\s+(navegador|browser)", text)
    if m:
        args = {"count": int(m.group(2))}
        url = _extract_url(command)
        if url:
            args["url"] = url
        return ("open_all", args)
    if re.search(r"\b(abre|abrir|cria|criar)\b.*\b(navegador|browser)\b", text):
        args = {}
        url = _extract_url(command)
        if url:
            args["url"] = url
        return ("create_browser", args)
    return None


# ------------------------------------------------------------- Gemini REST
def _gemini_call(payload, transport=None, log_fn=None):
    if transport is not None:
        return transport(payload)
    candidates = _candidate_keys()
    if not candidates:
        raise RuntimeError("Nenhuma chave do Gemini configurada.")
    url = (f"https://generativelanguage.googleapis.com/v1beta/models/"
           f"{GEMINI_MODEL}:generateContent")
    last_error = None
    for label, key in candidates:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json",
                     "x-goog-api-key": key},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=AGENT_TIMEOUT_S) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            if log_fn:
                log_fn("info", f"Agente usou a {label} do Gemini.")
            return data
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                body = json.loads(exc.read().decode("utf-8"))
                detail = (body.get("error") or {}).get("message", "")[:300]
            except Exception:
                pass
            if exc.code == 429:
                last_error = RuntimeError(
                    f"Limite gratuito da {label} atingido (429). " + detail)
            elif exc.code in (400, 401, 403):
                last_error = RuntimeError(
                    f"A API recusou a {label} (chave inválida ou sem "
                    f"permissão para o modelo {GEMINI_MODEL}). " + detail)
            else:
                last_error = RuntimeError(
                    f"Erro da API do Gemini na {label} (HTTP {exc.code}). {detail}")
            if log_fn:
                log_fn("error", f"{label} falhou (HTTP {exc.code}); "
                                "tentando a próxima chave, se houver.")
            continue
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            last_error = RuntimeError(
                f"Falha de rede ao chamar o Gemini ({label}): {reason}")
            continue
    raise last_error or RuntimeError("Falha ao chamar o Gemini.")


def run_agent(command, tools, context_text, log_fn, transport=None):
    """Loop do agente. tools: dict nome -> callable(args)->dict.

    Retorna dict com reply, actions, status ('ok'|'needs_confirmation'|
    'human_handoff'|'error') e pending quando aplicável.
    """
    actions = []

    def execute(name, args):
        fn = tools.get(name)
        if fn is None:
            return {"error": f"Ferramenta desconhecida: {name}"}
        log_fn("info", f"Agente executando {name} {json.dumps(args, ensure_ascii=False)[:200]}")
        result = fn(args or {})
        actions.append({"tool": name, "args": args or {}, "result": result})
        return result

    # Sem chave: só comandos diretos seguros, rotulados sem fingir IA.
    if not _candidate_keys() and transport is None:
        direct = parse_direct_command(command)
        if direct is None:
            return {
                "status": "awaiting_key",
                "mode": "sem-chave",
                "reply": ("O agente de IA ainda está aguardando a chave gratuita "
                          "do Gemini no Render (GEMINI_API_KEY), então não consigo "
                          "interpretar esse comando ainda. Sem a chave, aceito "
                          "comandos diretos simples como 'abre 3 navegadores', "
                          "'listar navegadores' e 'fechar todos' — ou use os "
                          "controles manuais do painel."),
                "actions": [],
            }
        name, args = direct
        try:
            result = execute(name, args)
        except NeedsConfirmation as exc:
            return {"status": "needs_confirmation", "mode": "direto-sem-ia",
                    "reply": exc.description, "actions": actions,
                    "pending": {"tool": exc.tool, "args": exc.args,
                                "description": exc.description}}
        except HumanHandoff as exc:
            return {"status": "human_handoff", "mode": "direto-sem-ia",
                    "reply": str(exc), "actions": actions}
        return {
            "status": "ok", "mode": "direto-sem-ia",
            "reply": ("Comando direto executado (sem IA, aguardando a chave "
                      f"gratuita do Gemini): {name} → "
                      f"{json.dumps(result, ensure_ascii=False)[:500]}"),
            "actions": actions,
        }

    contents = [{
        "role": "user",
        "parts": [{"text": f"Contexto atual:\n{context_text}\n\nComando do usuário: {command}"}],
    }]
    payload_base = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "tools": [{"functionDeclarations": TOOL_DECLARATIONS}],
        "toolConfig": {"functionCallingConfig": {"mode": "AUTO"}},
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 2048},
    }

    for _step in range(AGENT_MAX_STEPS):
        payload = dict(payload_base, contents=contents)
        data = _gemini_call(payload, transport=transport, log_fn=log_fn)
        candidates = data.get("candidates") or []
        if not candidates:
            feedback = (data.get("promptFeedback") or {}).get("blockReason", "")
            return {"status": "error", "mode": "gemini",
                    "reply": ("O Gemini não retornou resposta"
                              + (f" (bloqueio: {feedback})" if feedback else "")
                              + ". Tente reformular o comando."),
                    "actions": actions}
        parts = ((candidates[0].get("content") or {}).get("parts")) or []
        calls = [p["functionCall"] for p in parts if isinstance(p, dict) and p.get("functionCall")]
        if not calls:
            text = "".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()
            return {"status": "ok", "mode": "gemini",
                    "reply": text or "Comando concluído.",
                    "actions": actions}
        contents.append({"role": "model", "parts": parts})
        response_parts = []
        for call in calls:
            name = call.get("name", "")
            args = call.get("args") or {}
            try:
                result = execute(name, args)
            except NeedsConfirmation as exc:
                return {"status": "needs_confirmation", "mode": "gemini",
                        "reply": exc.description, "actions": actions,
                        "pending": {"tool": exc.tool, "args": exc.args,
                                    "description": exc.description}}
            except HumanHandoff as exc:
                return {"status": "human_handoff", "mode": "gemini",
                        "reply": str(exc), "actions": actions}
            except Exception as exc:  # erro real da ferramenta volta ao modelo
                result = {"error": str(exc)[:400]}
                actions.append({"tool": name, "args": args, "result": result})
            response_parts.append({"functionResponse": {
                "name": name, "response": {"result": result}}})
        contents.append({"role": "user", "parts": response_parts})

    return {"status": "error", "mode": "gemini",
            "reply": (f"Parei após {AGENT_MAX_STEPS} passos para não travar o "
                      "servidor. Veja as ações executadas e peça o próximo passo."),
            "actions": actions}
