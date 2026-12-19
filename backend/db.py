"""Persistência SQLite3 do Layon MultiBrowser.

Tabelas: configurações/chaves do agente (criptografadas em repouso),
histórico de comandos/respostas do agente e logs de eventos.

Honestidade operacional: no Render gratuito o disco é efêmero. O banco
sobrevive à hibernação comum do serviço, mas pode zerar em
redeploy/reinício. Persistência definitiva exigiria disco pago ou
banco externo — não prometemos o contrário.

Criptografia das chaves: Fernet (AES) com material derivado de
ENCRYPTION_KEY/APP_SECRET do ambiente quando existir; senão, um segredo
gerado e guardado em arquivo separado do banco, com permissão 0600, no
mesmo diretório de dados. Limite honesto: quem tiver acesso ao disco do
servidor (banco + arquivo de segredo) consegue decifrar; a proteção é
contra vazamento do arquivo do banco isolado e contra texto puro.
"""
import base64
import hashlib
import json
import os
import secrets
import sqlite3
import threading
import time

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB_PATH = os.path.join(BASE_DIR, "..", "data", "multibrowser.db")
DATABASE_PATH = os.path.abspath(os.environ.get("DATABASE_PATH", DEFAULT_DB_PATH))

_lock = threading.Lock()
_conn = None
_fernet = None


def _secret_material():
    env_secret = (os.environ.get("ENCRYPTION_KEY")
                  or os.environ.get("APP_SECRET") or "").strip()
    if env_secret:
        return env_secret, "ambiente"
    secret_path = os.path.join(os.path.dirname(DATABASE_PATH), ".app_secret")
    os.makedirs(os.path.dirname(DATABASE_PATH), exist_ok=True)
    if os.path.exists(secret_path):
        with open(secret_path, "r", encoding="utf-8") as fh:
            value = fh.read().strip()
        if value:
            return value, "arquivo-separado"
    value = secrets.token_urlsafe(48)
    fd = os.open(secret_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(value)
    try:
        os.chmod(secret_path, 0o600)
    except OSError:
        pass
    return value, "arquivo-separado"


def _get_fernet():
    global _fernet
    if _fernet is None:
        from cryptography.fernet import Fernet
        material, _source = _secret_material()
        key = base64.urlsafe_b64encode(
            hashlib.sha256(material.encode("utf-8")).digest())
        _fernet = Fernet(key)
    return _fernet


def encrypt_value(plaintext):
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_value(ciphertext):
    return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")


def connect():
    """Abre (uma vez) e migra o banco sem apagar dados existentes."""
    global _conn
    if _conn is not None:
        return _conn
    os.makedirs(os.path.dirname(DATABASE_PATH), exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value_encrypted TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agent_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts TEXT NOT NULL,
            command TEXT NOT NULL,
            status TEXT NOT NULL,
            mode TEXT,
            reply TEXT,
            actions_json TEXT
        );
        CREATE TABLE IF NOT EXISTS event_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts TEXT NOT NULL,
            level TEXT NOT NULL,
            message TEXT NOT NULL,
            session_id TEXT
        );
    """)
    conn.commit()
    _conn = conn
    return _conn


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


# ------------------------------------------------------------ chaves/config
def set_setting(key, plaintext):
    conn = connect()
    with _lock:
        conn.execute(
            "INSERT INTO settings(key, value_encrypted, updated_at) VALUES(?,?,?) "
            "ON CONFLICT(key) DO UPDATE SET value_encrypted=excluded.value_encrypted, "
            "updated_at=excluded.updated_at",
            (key, encrypt_value(plaintext), _now()))
        conn.commit()


def get_setting(key):
    conn = connect()
    with _lock:
        row = conn.execute(
            "SELECT value_encrypted FROM settings WHERE key=?", (key,)).fetchone()
    if not row:
        return ""
    try:
        return decrypt_value(row["value_encrypted"])
    except Exception:
        # Segredo trocado/banco de outro ambiente: trata como ausente,
        # sem derrubar o app e sem expor nada.
        return ""


def delete_setting(key):
    conn = connect()
    with _lock:
        conn.execute("DELETE FROM settings WHERE key=?", (key,))
        conn.commit()


# ------------------------------------------------------------ histórico/logs
def add_agent_history(command, status, mode, reply, actions):
    conn = connect()
    with _lock:
        conn.execute(
            "INSERT INTO agent_history(ts, command, status, mode, reply, actions_json) "
            "VALUES(?,?,?,?,?,?)",
            (_now(), (command or "")[:2000], status or "", mode or "",
             (reply or "")[:4000],
             json.dumps(actions or [], ensure_ascii=False)[:8000]))
        conn.execute(
            "DELETE FROM agent_history WHERE id NOT IN "
            "(SELECT id FROM agent_history ORDER BY id DESC LIMIT 200)")
        conn.commit()


def list_agent_history(limit=30):
    conn = connect()
    with _lock:
        rows = conn.execute(
            "SELECT ts, command, status, mode, reply FROM agent_history "
            "ORDER BY id DESC LIMIT ?", (max(1, min(limit, 100)),)).fetchall()
    return [dict(r) for r in reversed(rows)]


def add_event_log(level, message, session_id=None):
    conn = connect()
    with _lock:
        conn.execute(
            "INSERT INTO event_logs(ts, level, message, session_id) VALUES(?,?,?,?)",
            (_now(), level, (message or "")[:1000], session_id))
        conn.execute(
            "DELETE FROM event_logs WHERE id NOT IN "
            "(SELECT id FROM event_logs ORDER BY id DESC LIMIT 1000)")
        conn.commit()


def list_event_logs(limit=100):
    conn = connect()
    with _lock:
        rows = conn.execute(
            "SELECT ts, level, message, session_id FROM event_logs "
            "ORDER BY id DESC LIMIT ?", (max(1, min(limit, 500)),)).fetchall()
    return [dict(r) for r in reversed(rows)]


def db_status():
    try:
        connect()
        _material, source = _secret_material()
        return {
            "engine": "sqlite3",
            "path_configured": bool(os.environ.get("DATABASE_PATH")),
            "encryption": "fernet-aes",
            "secret_source": source,
            "notice": ("Banco SQLite3 no disco do serviço. No Render gratuito "
                       "o disco é efêmero: sobrevive à hibernação comum, mas "
                       "pode zerar em redeploy/reinício."),
        }
    except Exception as exc:
        return {"engine": "sqlite3", "error": str(exc)[:200]}
