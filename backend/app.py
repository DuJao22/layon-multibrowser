"""Layon MultiBrowser — MultiBrowser Cloud.

Backend Python (Flask) que gerencia sessões reais de navegador headless
(Chromium via Playwright) com contextos isolados, e serve o painel.

Honestidade operacional:
- Status "online" só existe quando há um contexto Chromium real aberto.
- Limite configurável de sessões simultâneas (MAX_SESSIONS). No Render
  gratuito (512 MB RAM, CPU compartilhada, hibernação), o padrão é 3.
- Sem modo demonstração fingindo navegadores: a grade começa vazia e
  cada card é uma sessão real criada pelo usuário.
- URLs validadas (somente http/https, sem hosts internos/metadata).
- Nenhum cookie/credencial é exposto na API ou nos logs.
"""
import os
import re
import sys
import threading
import time
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse, unquote

from flask import Flask, jsonify, request, send_from_directory, Response

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import agent as ai_agent  # noqa: E402
import db as app_db  # noqa: E402

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# Frontend gerado pelo Google AI Studio fica na raiz do repo; o build
# do Vite gera ../dist. Fallback legado: ../frontend/dist.
FRONTEND_DIR = os.path.join(BASE_DIR, "..", "dist")
FRONTEND_SRC = os.path.join(BASE_DIR, "..", "frontend", "dist")

MAX_SESSIONS = int(os.environ.get("MAX_SESSIONS", "3"))
NAV_TIMEOUT_MS = int(os.environ.get("NAV_TIMEOUT_MS", "30000"))
DEFAULT_URL = os.environ.get("DEFAULT_URL", "https://example.com")
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "")  # opcional; vazio = aberto (dev)

app = Flask(__name__)

# ---------------------------------------------------------------- estado
_lock = threading.Lock()
_sessions = {}          # id -> dict público + objetos playwright privados
_logs = deque(maxlen=300)
_counter = {"next": 1}
_playwright = None
_browser = None
# A API síncrona do Playwright tem afinidade de thread: todas as operações
# de navegador rodam numa única thread dedicada.
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="browser")


def _run(fn, *args):
    return _executor.submit(fn, *args).result()


def log(level, message, session_id=None):
    entry = {
        "ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "level": level,
        "message": message,
        "session_id": session_id,
    }
    with _lock:
        _logs.append(entry)
    try:
        app_db.add_event_log(level, message, session_id)
    except Exception:
        pass  # log em memória continua valendo se o banco falhar
    return entry


# ---------------------------------------------------------------- validação
_BLOCKED_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1",
                  "metadata.google.internal", "169.254.169.254"}


def validate_url(raw):
    """Retorna URL normalizada ou levanta ValueError com mensagem clara."""
    if not raw or not isinstance(raw, str):
        raise ValueError("Informe uma URL.")
    url = raw.strip()
    if len(url) > 2048:
        raise ValueError("URL longa demais.")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Somente URLs http/https são permitidas.")
    host = (parsed.hostname or "").lower()
    if not host or "." not in host:
        raise ValueError("Domínio inválido.")
    if host in _BLOCKED_HOSTS or host.endswith(".local") or host.endswith(".internal"):
        raise ValueError("Endereço interno bloqueado por segurança.")
    if re.match(r"^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)", host):
        raise ValueError("Endereço de rede privada bloqueado por segurança.")
    if parsed.username or parsed.password:
        raise ValueError("URL com credenciais embutidas não é permitida.")
    return url


# ---------------------------------------------------------------- playwright
def _ensure_browser():
    """Sobe um Chromium headless compartilhado; contextos são isolados."""
    global _playwright, _browser
    if _browser is not None:
        try:
            if _browser.is_connected():
                return _browser
        except Exception:
            pass
    from playwright.sync_api import sync_playwright
    if _playwright is None:
        _playwright = sync_playwright().start()
    launch_kwargs = {
        "headless": True,
        "args": ["--no-sandbox", "--disable-dev-shm-usage",
                 "--disable-gpu", "--no-first-run"],
    }
    # Em ambientes com proxy de saída obrigatório, o Chromium precisa dele.
    # Credenciais do proxy nunca são logadas nem expostas na API.
    proxy_url = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy_url:
        parsed = urlparse(proxy_url)
        if parsed.hostname:
            proxy = {"server": f"{parsed.scheme}://{parsed.hostname}:{parsed.port or 8080}"}
            if parsed.username:
                proxy["username"] = unquote(parsed.username)
            if parsed.password:
                proxy["password"] = unquote(parsed.password)
            launch_kwargs["proxy"] = proxy
    _browser = _playwright.chromium.launch(**launch_kwargs)
    log("info", "Chromium headless iniciado no servidor.")
    return _browser


def _public(s):
    return {k: s[k] for k in ("id", "name", "status", "url", "title",
                              "created_at", "last_error")}


def _navigate(session, url):
    page = session["_page"]
    session["status"] = "abrindo"
    try:
        page.goto(url, timeout=NAV_TIMEOUT_MS, wait_until="domcontentloaded")
        session["url"] = page.url
        try:
            session["title"] = page.title() or ""
        except Exception:
            session["title"] = ""
        session["status"] = "online"
        session["last_error"] = None
        log("info", f"{session['name']} abriu {session['url']}", session["id"])
    except Exception as exc:  # erro real, reportado sem inventar status
        session["status"] = "erro"
        session["last_error"] = str(exc)[:300]
        log("error", f"{session['name']} falhou ao abrir {url}: {session['last_error']}",
            session["id"])


def _create_session(url):
    with _lock:
        active = [s for s in _sessions.values() if s["status"] != "encerrado"]
        if len(active) >= MAX_SESSIONS:
            raise RuntimeError(
                f"Limite de {MAX_SESSIONS} navegadores simultâneos atingido "
                f"(configurável via MAX_SESSIONS; no Render gratuito a memória "
                f"é o teto real). Encerre um navegador para abrir outro.")
        number = _counter["next"]
        _counter["next"] += 1
    browser = _ensure_browser()
    context = browser.new_context(
        viewport={"width": 1280, "height": 800},
        user_agent=("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36 "
                    "LayonMultiBrowser/1.0"),
    )
    page = context.new_page()
    session = {
        "id": uuid.uuid4().hex[:12],
        "name": f"Browser {number}",
        "status": "abrindo",
        "url": url,
        "title": "",
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "last_error": None,
        "_context": context,
        "_page": page,
    }
    with _lock:
        _sessions[session["id"]] = session
    log("info", f"{session['name']} criado.", session["id"])
    _navigate(session, url)
    return session


def _close_session(session):
    try:
        session["_context"].close()
    except Exception:
        pass
    session["status"] = "encerrado"
    log("info", f"{session['name']} encerrado.", session["id"])


# ---------------------------------------------------------------- auth opcional
@app.before_request
def _check_token():
    if ADMIN_TOKEN and request.path.startswith("/api/") and request.method != "GET":
        if request.headers.get("X-Admin-Token") != ADMIN_TOKEN:
            return jsonify({"error": "Token de administrador inválido ou ausente."}), 401
    return None


# ---------------------------------------------------------------- API
@app.get("/api/health")
def health():
    with _lock:
        active = sum(1 for s in _sessions.values() if s["status"] != "encerrado")
    return jsonify({
        "ok": True,
        "service": "layon-multibrowser",
        "max_sessions": MAX_SESSIONS,
        "active_sessions": active,
        "browser_running": bool(_browser and _browser.is_connected()),
        "default_url": DEFAULT_URL,
        "agent": ai_agent.agent_status(),
        "database": app_db.db_status(),
    })


@app.get("/api/sessions")
def list_sessions():
    with _lock:
        items = [_public(s) for s in _sessions.values()
                 if s["status"] != "encerrado"]
    return jsonify({"sessions": items, "max_sessions": MAX_SESSIONS,
                    "default_url": DEFAULT_URL})


@app.post("/api/sessions")
def create_session():
    data = request.get_json(silent=True) or {}
    try:
        url = validate_url(data.get("url") or DEFAULT_URL)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    try:
        session = _run(_create_session, url)
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 409
    except Exception as exc:
        log("error", f"Falha ao criar navegador: {exc}")
        return jsonify({"error": f"Falha ao iniciar o navegador no servidor: {str(exc)[:300]}"}), 500
    return jsonify({"session": _public(session)}), 201


@app.post("/api/sessions/open-all")
def open_all():
    """Abre N navegadores de uma vez (padrão: até o limite), na URL inicial."""
    data = request.get_json(silent=True) or {}
    try:
        url = validate_url(data.get("url") or DEFAULT_URL)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    try:
        count = int(data.get("count") or MAX_SESSIONS)
    except (TypeError, ValueError):
        return jsonify({"error": "Quantidade inválida."}), 400
    count = max(1, min(count, MAX_SESSIONS))
    created, errors = [], []
    for _ in range(count):
        try:
            created.append(_public(_run(_create_session, url)))
        except RuntimeError as exc:
            errors.append(str(exc))
            break
        except Exception as exc:
            errors.append(str(exc)[:300])
            break
    status = 201 if created else 409
    return jsonify({"created": created, "errors": errors,
                    "max_sessions": MAX_SESSIONS}), status


@app.post("/api/sessions/<session_id>/navigate")
def navigate(session_id):
    session = _sessions.get(session_id)
    if not session or session["status"] == "encerrado":
        return jsonify({"error": "Navegador não encontrado ou já encerrado."}), 404
    data = request.get_json(silent=True) or {}
    try:
        url = validate_url(data.get("url") or "")
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    _run(_navigate, session, url)
    return jsonify({"session": _public(session)})


@app.get("/api/sessions/<session_id>/screenshot")
def screenshot(session_id):
    session = _sessions.get(session_id)
    if not session or session["status"] == "encerrado":
        return jsonify({"error": "Navegador não encontrado ou já encerrado."}), 404
    try:
        png = _run(lambda: session["_page"].screenshot(type="png"))
    except Exception as exc:
        return jsonify({"error": f"Falha ao capturar tela: {str(exc)[:200]}"}), 500
    return Response(png, mimetype="image/png",
                    headers={"Cache-Control": "no-store"})


@app.delete("/api/sessions/<session_id>")
def close_session(session_id):
    session = _sessions.get(session_id)
    if not session or session["status"] == "encerrado":
        return jsonify({"error": "Navegador não encontrado ou já encerrado."}), 404
    _run(_close_session, session)
    with _lock:
        _sessions.pop(session_id, None)
    return jsonify({"closed": session_id})


@app.post("/api/sessions/close-all")
def close_all():
    with _lock:
        targets = [s for s in _sessions.values() if s["status"] != "encerrado"]
    for session in targets:
        _run(_close_session, session)
        with _lock:
            _sessions.pop(session["id"], None)
    log("info", f"Todos os navegadores encerrados ({len(targets)}).")
    return jsonify({"closed": len(targets)})


@app.get("/api/logs")
def logs():
    try:
        persisted = app_db.list_event_logs(100)
        if persisted:
            return jsonify({"logs": persisted})
    except Exception:
        pass
    with _lock:
        return jsonify({"logs": list(_logs)[-100:]})


@app.get("/api/agent/history")
def agent_history():
    try:
        return jsonify({"history": app_db.list_agent_history(30)})
    except Exception as exc:
        return jsonify({"error": f"Falha ao ler histórico: {str(exc)[:200]}"}), 500


# ---------------------------------------------------------------- agente IA
_agent_lock = threading.Lock()
_agent_running = {"active": False}
_agent_rate = {}          # ip -> deque de timestamps
_pending_actions = {}     # id -> {tool, args, description, expires}

_SENSITIVE_RE = re.compile(
    r"(excluir|deletar|apagar|remover conta|pagar|pagamento|comprar|checkout|"
    r"finalizar compra|publicar|postar|enviar mensagem|enviar e-?mail|"
    r"confirmar compra|assinar|transferir|pix)", re.I)
_HUMAN_RE = re.compile(
    r"(captcha|não sou um robô|nao sou um robo|código de verificação|"
    r"codigo de verificacao|verifique sua identidade|confirme sua identidade|"
    r"autenticação em dois fatores|autenticacao em dois fatores)", re.I)


def _find_session(ref):
    ref = str(ref or "").strip()
    with _lock:
        sessions = [s for s in _sessions.values() if s["status"] != "encerrado"]
    for s in sessions:
        if s["id"] == ref or s["name"].lower() == ref.lower():
            return s
    m = re.search(r"(\d+)$", ref)
    if m:
        for s in sessions:
            if s["name"] == f"Browser {m.group(1)}":
                return s
    raise ValueError(f"Navegador '{ref}' não encontrado. Abertos: "
                     + (", ".join(s["name"] for s in sessions) or "nenhum"))


def _page_snapshot(session):
    """Texto/elementos visíveis resumidos; roda na thread do navegador."""
    page = session["_page"]
    data = page.evaluate("""() => {
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
      };
      const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 6000);
      const links = [...document.querySelectorAll('a[href]')].filter(visible).slice(0, 30)
        .map(a => ({text: (a.innerText || '').trim().slice(0, 80), href: a.href}));
      const buttons = [...document.querySelectorAll('button, [role=button], input[type=submit]')]
        .filter(visible).slice(0, 30)
        .map(b => (b.innerText || b.value || b.getAttribute('aria-label') || '').trim().slice(0, 80))
        .filter(Boolean);
      const fields = [...document.querySelectorAll('input, textarea, select')].filter(visible).slice(0, 20)
        .map(f => ({type: f.type || f.tagName.toLowerCase(),
                    label: (f.getAttribute('aria-label') || f.placeholder || f.name || '').slice(0, 80)}));
      return {text, links, buttons, fields,
              has_password_field: !!document.querySelector('input[type=password]'),
              has_captcha: !!document.querySelector('iframe[src*=\"captcha\"], .g-recaptcha, [class*=\"captcha\"]')};
    }""")
    return {
        "session": session["name"], "status": session["status"],
        "url": page.url, "title": _safe_title(page),
        "text": data.get("text", ""), "links": data.get("links", []),
        "buttons": data.get("buttons", []), "fields": data.get("fields", []),
        "has_password_field": bool(data.get("has_password_field")),
        "has_captcha": bool(data.get("has_captcha")),
    }


def _safe_title(page):
    try:
        return page.title() or ""
    except Exception:
        return ""


def _check_human_gate(snapshot, action_desc):
    if snapshot["has_captcha"] or _HUMAN_RE.search(snapshot["text"][:2000]):
        raise ai_agent.HumanHandoff(
            f"Parei em {snapshot['session']} ({snapshot['url']}): a página pede "
            "CAPTCHA/verificação humana. Isso só você pode concluir na tela; "
            "não burlo verificação. Depois de concluir, peça para continuar.")
    if snapshot["has_password_field"] and action_desc in ("type_text", "click"):
        raise ai_agent.HumanHandoff(
            f"Parei em {snapshot['session']} ({snapshot['url']}): há campo de "
            "senha/login. Digite suas credenciais você mesmo na tela segura; "
            "nunca me passe senha pelo chat. Depois do login, peça para continuar.")


def _tool_list_sessions(_args):
    with _lock:
        items = [_public(s) for s in _sessions.values() if s["status"] != "encerrado"]
    return {"sessions": items, "max_sessions": MAX_SESSIONS}


def _tool_create_browser(args):
    url = validate_url(args.get("url") or DEFAULT_URL)
    return {"session": _public(_run(_create_session, url))}


def _tool_open_all(args):
    url = validate_url(args.get("url") or DEFAULT_URL)
    count = max(1, min(int(args.get("count") or MAX_SESSIONS), MAX_SESSIONS))
    created, errors = [], []
    for _ in range(count):
        try:
            created.append(_public(_run(_create_session, url)))
        except Exception as exc:
            errors.append(str(exc)[:300])
            break
    return {"created": created, "errors": errors, "max_sessions": MAX_SESSIONS}


def _tool_navigate(args):
    session = _find_session(args.get("session"))
    url = validate_url(args.get("url") or "")
    _run(_navigate, session, url)
    return {"session": _public(session)}


def _click_impl(session, text, selector):
    page = session["_page"]
    if selector:
        if re.search(r"javascript:|<|>", selector):
            raise ValueError("Seletor não permitido.")
        page.locator(selector).first.click(timeout=10000)
    elif text:
        try:
            page.get_by_role("button", name=text).first.click(timeout=5000)
        except Exception:
            try:
                page.get_by_role("link", name=text).first.click(timeout=5000)
            except Exception:
                page.get_by_text(text, exact=False).first.click(timeout=5000)
    else:
        raise ValueError("Informe o texto do botão/link ou um seletor.")
    page.wait_for_timeout(1200)
    session["url"] = page.url
    session["title"] = _safe_title(page)
    return {"session": session["name"], "url": session["url"], "title": session["title"]}


def _tool_click(args, confirmed=False):
    session = _find_session(args.get("session"))
    target = str(args.get("text") or args.get("selector") or "")
    snapshot = _run(_page_snapshot, session)
    _check_human_gate(snapshot, "click")
    if not confirmed and _SENSITIVE_RE.search(target):
        raise ai_agent.NeedsConfirmation(
            f"Confirmação necessária: clicar em '{target}' no {session['name']} "
            f"({snapshot['url']}) pode pagar/publicar/enviar/excluir algo. "
            "Confirme no painel para eu executar.", "click", args)
    result = _run(_click_impl, session, args.get("text"), args.get("selector"))
    log("info", f"Agente clicou em '{target[:80]}' no {session['name']}.", session["id"])
    return result


def _type_impl(session, text, label, selector, submit):
    page = session["_page"]
    if selector:
        if re.search(r"javascript:|<|>", selector):
            raise ValueError("Seletor não permitido.")
        field = page.locator(selector).first
    elif label:
        try:
            field = page.get_by_label(label).first
            field.wait_for(timeout=3000)
        except Exception:
            field = page.get_by_placeholder(label).first
    else:
        field = page.locator("input[type=search], input[type=text], textarea").first
    field_type = (field.get_attribute("type") or "").lower()
    if field_type == "password":
        raise ai_agent.HumanHandoff(
            "Campo de senha detectado: digite você mesmo na tela segura. "
            "Nunca me passe senha pelo chat.")
    field.click(timeout=5000)
    field.fill(text, timeout=5000)
    if submit:
        field.press("Enter")
        page.wait_for_timeout(1800)
    session["url"] = page.url
    session["title"] = _safe_title(page)
    return {"session": session["name"], "url": session["url"],
            "title": session["title"], "typed_chars": len(text)}


def _tool_type_text(args, confirmed=False):
    session = _find_session(args.get("session"))
    text = str(args.get("text") or "")
    if not text:
        raise ValueError("Texto vazio.")
    if len(text) > 2000:
        raise ValueError("Texto longo demais para digitar.")
    snapshot = _run(_page_snapshot, session)
    _check_human_gate(snapshot, "type_text")
    label = str(args.get("label") or args.get("selector") or "")
    if not confirmed and _SENSITIVE_RE.search(label):
        raise ai_agent.NeedsConfirmation(
            f"Confirmação necessária: digitar no campo '{label}' do "
            f"{session['name']} pode envolver pagamento/envio. Confirme no painel.",
            "type_text", args)
    result = _run(_type_impl, session, text, args.get("label"),
                  args.get("selector"), bool(args.get("submit")))
    # Nunca logar o texto digitado (pode ser dado pessoal).
    log("info", f"Agente digitou {len(text)} caracteres no {session['name']}.", session["id"])
    return result


def _tool_scroll(args):
    session = _find_session(args.get("session"))
    amount = max(100, min(int(args.get("amount") or 800), 5000))
    delta = amount if str(args.get("direction", "down")).lower() != "up" else -amount
    _run(lambda: session["_page"].evaluate(f"window.scrollBy(0, {delta})"))
    return {"session": session["name"], "scrolled_px": delta, "url": session["url"]}


def _tool_extract(args):
    session = _find_session(args.get("session"))
    snapshot = _run(_page_snapshot, session)
    if snapshot["has_captcha"] or _HUMAN_RE.search(snapshot["text"][:2000]):
        snapshot["human_gate"] = ("Página pede CAPTCHA/verificação humana; "
                                  "o usuário precisa concluir na tela.")
    return snapshot


def _tool_screenshot(args):
    session = _find_session(args.get("session"))
    png = _run(lambda: session["_page"].screenshot(type="png"))
    return {"session": session["name"], "url": session["url"],
            "title": session["title"], "screenshot_bytes": len(png),
            "note": "Captura atualizada no card do painel."}


def _tool_close_browser(args):
    session = _find_session(args.get("session"))
    _run(_close_session, session)
    with _lock:
        _sessions.pop(session["id"], None)
    return {"closed": session["name"]}


def _tool_close_all(_args):
    with _lock:
        targets = [s for s in _sessions.values() if s["status"] != "encerrado"]
    for session in targets:
        _run(_close_session, session)
        with _lock:
            _sessions.pop(session["id"], None)
    return {"closed": len(targets)}


AGENT_TOOLS = {
    "list_sessions": _tool_list_sessions,
    "create_browser": _tool_create_browser,
    "open_all": _tool_open_all,
    "navigate": _tool_navigate,
    "click": _tool_click,
    "type_text": _tool_type_text,
    "scroll": _tool_scroll,
    "extract_page": _tool_extract,
    "screenshot": _tool_screenshot,
    "close_browser": _tool_close_browser,
    "close_all": _tool_close_all,
}


def _agent_context():
    with _lock:
        items = [_public(s) for s in _sessions.values() if s["status"] != "encerrado"]
    lines = [f"Limite de navegadores simultâneos: {MAX_SESSIONS}. "
             f"Abertos agora: {len(items)}."]
    for s in items:
        lines.append(f"- {s['name']} [{s['status']}] {s['url']} título: {s['title']}")
    return "\n".join(lines)


def _rate_limited(ip):
    now = time.time()
    with _lock:
        hits = _agent_rate.setdefault(ip, deque())
        while hits and now - hits[0] > 60:
            hits.popleft()
        if len(hits) >= 6:
            return True
        hits.append(now)
        return False


@app.get("/api/agent/status")
def agent_status():
    status = ai_agent.agent_status()
    status["running"] = _agent_running["active"]
    return jsonify(status)


@app.get("/api/agent/keys")
def agent_keys_status():
    return jsonify(ai_agent.keys_status())


@app.post("/api/agent/keys")
def agent_keys_save():
    """Salva chaves coladas pelo usuário no SQLite3 (criptografadas).

    Aceita lote {"keys": {"1": "...", "2": "..."}} (os dois slots de uma
    vez, campo vazio é ignorado sem apagar o outro slot) e o formato
    antigo {"slot": 1, "key": "..."}. Chave comprovadamente inválida
    não é gravada e volta com erro claro; falha inconclusiva de
    validação (cota/rede/modelo) grava com aviso. A gravação é
    conferida lendo de volta do banco. Valor nunca logado/devolvido.
    """
    if _rate_limited(request.remote_addr or "unknown"):
        return jsonify({"error": "Muitas tentativas. Aguarde 1 minuto."}), 429
    data = request.get_json(silent=True) or {}
    incoming = {}
    raw_keys = data.get("keys")
    if isinstance(raw_keys, dict):
        for raw_slot, raw_key in raw_keys.items():
            try:
                slot = int(raw_slot)
            except (TypeError, ValueError):
                continue
            if slot in (1, 2) and str(raw_key or "").strip():
                incoming[slot] = str(raw_key)
    elif data.get("slot") is not None:
        try:
            slot = int(data.get("slot") or 0)
        except (TypeError, ValueError):
            return jsonify({"error": "Slot inválido (use 1 ou 2)."}), 400
        if slot not in (1, 2):
            return jsonify({"error": "Slot inválido (use 1 ou 2)."}), 400
        incoming[slot] = str(data.get("key") or "")
    if not incoming:
        return jsonify({"error": "Cole pelo menos uma chave para salvar.",
                        "keys": ai_agent.keys_status()}), 400
    results = []
    for slot in sorted(incoming):
        result = ai_agent.save_key_verified(slot, incoming[slot])
        results.append(result)
        if result["saved"]:
            log("info", f"Chave {slot} do Gemini salva pelo usuário "
                        f"(SQLite3 criptografado, validação: "
                        f"{result['validation']}).")
        else:
            log("error", f"Chave {slot} não salva "
                         f"({result['validation']}).")
    saved_any = any(r["saved"] for r in results)
    message = " ".join(r["message"] for r in results)
    payload = {"ok": saved_any, "message": message, "results": results,
               "keys": ai_agent.keys_status(),
               "agent": ai_agent.agent_status()}
    if not saved_any:
        payload["error"] = message
        return jsonify(payload), 400
    return jsonify(payload)


@app.post("/api/agent/keys/test")
def agent_keys_test():
    if _rate_limited(request.remote_addr or "unknown"):
        return jsonify({"error": "Muitas tentativas. Aguarde 1 minuto."}), 429
    data = request.get_json(silent=True) or {}
    key = str(data.get("key") or "")
    if not key and data.get("slot"):
        # Testa a chave já salva no slot, sem devolvê-la ao frontend.
        try:
            slot = int(data["slot"])
        except (TypeError, ValueError):
            return jsonify({"error": "Slot inválido (use 1 ou 2)."}), 400
        key = ai_agent._stored_key(slot)
        if not key:
            return jsonify({"error": f"Nenhuma chave salva no slot {slot}."}), 404
    ok, message, kind = ai_agent.test_gemini_key(key)
    return jsonify({"ok": ok, "message": message, "validation": kind}), (200 if ok else 400)


@app.delete("/api/agent/keys/<int:slot>")
def agent_keys_remove(slot):
    try:
        ai_agent.remove_runtime_key(slot)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    log("info", f"Chave {slot} do Gemini removida pelo usuário.")
    return jsonify({"ok": True, "keys": ai_agent.keys_status(),
                    "agent": ai_agent.agent_status()})


@app.post("/api/agent/command")
def agent_command():
    if _rate_limited(request.remote_addr or "unknown"):
        return jsonify({"error": "Muitos comandos em pouco tempo. Aguarde 1 minuto."}), 429
    data = request.get_json(silent=True) or {}
    command = str(data.get("command") or "").strip()
    if not command:
        return jsonify({"error": "Escreva um comando para o agente."}), 400
    if len(command) > 2000:
        return jsonify({"error": "Comando longo demais (máx. 2000 caracteres)."}), 400
    with _agent_lock:
        if _agent_running["active"]:
            return jsonify({"error": "O agente já está executando um comando. Aguarde terminar."}), 409
        _agent_running["active"] = True
    try:
        log("info", f"Comando ao agente: {command[:160]}")
        result = ai_agent.run_agent(command, AGENT_TOOLS, _agent_context(), log)
    except RuntimeError as exc:
        log("error", f"Agente: {exc}")
        return jsonify({"status": "error", "reply": str(exc), "actions": []}), 502
    except Exception as exc:
        log("error", f"Agente falhou: {exc}")
        return jsonify({"status": "error",
                        "reply": f"Falha ao executar o comando: {str(exc)[:300]}",
                        "actions": []}), 500
    finally:
        with _agent_lock:
            _agent_running["active"] = False
    try:
        app_db.add_agent_history(command, result.get("status", ""),
                                 result.get("mode", ""), result.get("reply", ""),
                                 result.get("actions", []))
    except Exception:
        pass
    if result.get("status") == "needs_confirmation" and result.get("pending"):
        pending_id = uuid.uuid4().hex[:12]
        with _lock:
            _pending_actions[pending_id] = {
                **result["pending"], "expires": time.time() + 600}
        result["pending"] = {"id": pending_id,
                             "description": result["pending"]["description"]}
    result["agent"] = ai_agent.agent_status()
    return jsonify(result)


@app.post("/api/agent/confirm")
def agent_confirm():
    data = request.get_json(silent=True) or {}
    pending_id = str(data.get("pending_id") or "")
    with _lock:
        pending = _pending_actions.pop(pending_id, None)
    if not pending or pending["expires"] < time.time():
        return jsonify({"error": "Confirmação expirada ou não encontrada. Peça o comando de novo."}), 404
    tool, args = pending["tool"], pending["args"]
    try:
        if tool == "click":
            result = _tool_click(args, confirmed=True)
        elif tool == "type_text":
            result = _tool_type_text(args, confirmed=True)
        else:
            result = AGENT_TOOLS[tool](args)
    except ai_agent.HumanHandoff as exc:
        return jsonify({"status": "human_handoff", "reply": str(exc), "actions": []})
    except Exception as exc:
        return jsonify({"status": "error",
                        "reply": f"Falha ao executar a ação confirmada: {str(exc)[:300]}",
                        "actions": []}), 500
    log("info", f"Ação confirmada pelo usuário executada: {tool}.")
    return jsonify({"status": "ok", "mode": "confirmado",
                    "reply": f"Ação confirmada e executada: {tool} → "
                             f"{str(result)[:400]}",
                    "actions": [{"tool": tool, "args": args, "result": result}]})


# ---------------------------------------------------------------- frontend
@app.get("/")
def index():
    for folder in (FRONTEND_DIR, FRONTEND_SRC):
        if os.path.exists(os.path.join(folder, "index.html")):
            return send_from_directory(folder, "index.html")
    return jsonify({"service": "layon-multibrowser",
                    "hint": "Frontend não encontrado; API em /api/health"})


@app.get("/<path:path>")
def static_files(path):
    for folder in (FRONTEND_DIR, FRONTEND_SRC):
        full = os.path.join(folder, path)
        if os.path.isfile(full):
            return send_from_directory(folder, path)
    return jsonify({"error": "Não encontrado."}), 404


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    try:
        app_db.connect()
    except Exception as exc:
        print(f"Aviso: SQLite3 indisponível na subida: {exc}")
    log("info", f"Layon MultiBrowser subindo na porta {port} "
                f"(limite {MAX_SESSIONS} sessões).")
    app.run(host="0.0.0.0", port=port)
