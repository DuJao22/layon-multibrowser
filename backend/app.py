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
import threading
import time
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse, unquote

from flask import Flask, jsonify, request, send_from_directory, Response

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
    with _lock:
        return jsonify({"logs": list(_logs)[-100:]})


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
    log("info", f"Layon MultiBrowser subindo na porta {port} "
                f"(limite {MAX_SESSIONS} sessões).")
    app.run(host="0.0.0.0", port=port)
