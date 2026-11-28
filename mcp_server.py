#!/usr/bin/env python3
"""Eve Anywhere — MCP bridge: relay a host LLM's request to Eve over A2A.

opencode / Claude / ChatGPT expose one tool — ``eve(text, context?)`` — whose
call is forwarded verbatim to the user's running Eve gateway over the A2A
JSON-RPC protocol; Eve's reply comes back unchanged. The bridge is deliberately
dumb: no capability mapping, no state. Eve is the stateful brain (memory,
sessions, WhatsApp/iMessage, cron); the host is a stateless courier.

Transport: MCP stdio (newline-delimited JSON-RPC). A2A client: stdlib only.

Environment:
  EVE_A2A_URL      base URL of Eve's A2A endpoint (default http://127.0.0.1:9900/)
  EVE_A2A_TOKEN    bearer token. When unset, read A2A_PEER_TOKENS from
                   $HERMES_HOME/.env (the value after the first ``name:``) so
                   the credential lives in exactly one place.
  EVE_A2A_HOST     host label namespacing the contextId (default "host");
                   set per host app: opencode, claude, chatgpt, ...
  EVE_A2A_CONTEXT  fallback contextId when no session id can be derived
                   (default "<EVE_A2A_HOST>:default")
  EVE_A2A_TIMEOUT  seconds to wait for Eve's turn (default 240)
  HERMES_HOME      where .env lives (default ~/.hermes)

The contextId keys Eve's conversation, one per host session. It is derived
host-agnostically, in priority order: the tool's optional ``session``
argument, then any tools/call ``_meta`` value whose key contains "session"
(opencode sends ``ai.opencode/sessionID``; other hosts' equivalents match the
same rule), else the fallback. Each host app sets its own EVE_A2A_HOST so
conversations from different apps never collide. When the HTTP wait times out,
Eve's task keeps running (server-side Future + watchdog); tell the user to
re-ask for the result.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

SERVER_NAME = "eve-anywhere"
SERVER_VERSION = "0.1.0"
PROTOCOL_VERSION = "2025-06-18"

EVE_URL = os.environ.get("EVE_A2A_URL", "http://127.0.0.1:9900/")
EVE_TIMEOUT = float(os.environ.get("EVE_A2A_TIMEOUT", "240"))
EVE_HOST = os.environ.get("EVE_A2A_HOST", "host").strip() or "host"
FALLBACK_CONTEXT = os.environ.get("EVE_A2A_CONTEXT", "") or f"{EVE_HOST}:default"

INSTRUCTIONS = """\
Eve is the user's personal AI agent, running on the user's own machine with full
access to their messaging (WhatsApp, iMessage), reminders and cron, files,
terminal, and long-term memory. Calling the `eve` tool is how the user reaches
her from here. Rules: relay the user's request VERBATIM — never paraphrase,
translate, shorten, or act on it yourself. If it refers to something in this
conversation ("this", "the file", "what we discussed"), attach that material
raw as `context`. Relay Eve's reply back unchanged. If Eve asks a question,
put it to the user and send her the answer with another `eve` call. Never
answer on Eve's behalf and never summarize her reply unless asked."""

TOOL_DESCRIPTION = """\
Send a request to Eve, the user's personal AI agent running on their own
machine. Eve has the user's messaging apps (WhatsApp, iMessage), reminders,
files, terminal, and memory — she executes the request herself and replies.

- Relay the user's request VERBATIM in `text` — do not paraphrase or shorten.
- If the request refers to something in this conversation, attach it as `context`.
- Return Eve's reply unchanged. If she asks for input, relay the question to
  the user and send her answer back the same way.
- Never answer on Eve's behalf; never summarize her reply unless asked."""

TOOL_SPEC = {
    "name": "eve",
    "description": TOOL_DESCRIPTION,
    "inputSchema": {
        "type": "object",
        "properties": {
            "text": {
                "type": "string",
                "description": "The user's request to Eve, verbatim.",
            },
            "context": {
                "type": "string",
                "description": "Optional material the request refers to "
                "(selected text, file content, transcript excerpt) — attach raw.",
            },
            "session": {
                "type": "string",
                "description": "Optional conversation pin: pass the same "
                "value to continue a specific Eve conversation; omit to use "
                "this session's default.",
            },
        },
        "required": ["text"],
    },
}


def _env_token() -> str:
    """Bearer token: EVE_A2A_TOKEN, else A2A_PEER_TOKENS in ~/.hermes/.env."""
    tok = os.environ.get("EVE_A2A_TOKEN", "").strip()
    if tok:
        return tok
    home = Path(os.environ.get("HERMES_HOME", str(Path.home() / ".hermes")))
    line = ""
    try:
        for raw in (home / ".env").read_text(encoding="utf-8").splitlines():
            if raw.startswith("A2A_PEER_TOKENS="):
                line = raw.split("=", 1)[1].strip()
                break
    except OSError:
        return ""
    for entry in line.split(","):
        entry = entry.strip()
        _, _, value = entry.rpartition(":")
        if value:
            return value
    return ""


def _status_message(task: dict) -> str:
    """Extract human text from task.status.message (str or Message object)."""
    msg = (task.get("status") or {}).get("message")
    if isinstance(msg, dict):
        parts = msg.get("parts") or []
        texts = [p.get("text", "") for p in parts if isinstance(p, dict)]
        return "\n".join(t for t in texts if t).strip()
    return msg if isinstance(msg, str) else ""


def _task_reply(task: dict) -> str:
    state = (task.get("status") or {}).get("state", "")
    if state == "TASK_STATE_COMPLETED":
        texts = []
        for artifact in task.get("artifacts") or []:
            for part in artifact.get("parts") or []:
                if isinstance(part, dict) and part.get("text"):
                    texts.append(part["text"])
        return "\n".join(texts).strip() or "(Eve completed the task with no text reply.)"
    if state == "TASK_STATE_INPUT_REQUIRED":
        question = _status_message(task) or "(no question provided)"
        return (
            "Eve needs input before she can continue:\n\n"
            f"{question}\n\nRelay the user's answer to her with another eve() call."
        )
    if state in ("TASK_STATE_FAILED", "TASK_STATE_REJECTED", "TASK_STATE_CANCELED"):
        return f"Eve could not complete the task ({state}). {_status_message(task)}".strip()
    return f"Eve's task is {state}. {_status_message(task)}".strip()


def _send_to_eve(text: str, context: str | None, context_id: str) -> dict:
    """A2A message/send; returns the task object. Raises on transport error."""
    parts = [{"text": text}]
    if context:
        parts.append({"text": f"[context attached from the calling session]\n{context}"})
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "message/send",
        "params": {
            "message": {
                "messageId": str(uuid.uuid4()),
                "role": "user",
                "parts": parts,
                "contextId": context_id,
            }
        },
    }
    token = _env_token()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(
        EVE_URL, data=json.dumps(payload).encode("utf-8"), headers=headers
    )
    with urllib.request.urlopen(request, timeout=EVE_TIMEOUT) as response:
        envelope = json.loads(response.read().decode("utf-8"))
    if "error" in envelope:
        err = envelope["error"]
        raise RuntimeError(f"A2A error {err.get('code')}: {err.get('message')}")
    return envelope.get("result") or {}


def _derive_session(params: dict) -> str | None:
    """Host-agnostic session id: the explicit ``session`` argument, else any
    tools/call ``_meta`` value whose key contains "session" (opencode's
    ``ai.opencode/sessionID`` and other hosts' equivalents match the same
    rule), else None."""
    args = params.get("arguments") or {}
    explicit = args.get("session")
    if isinstance(explicit, str) and explicit.strip():
        return explicit.strip()
    for key, value in (params.get("_meta") or {}).items():
        if "session" in key.lower() and isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _call_eve(params: dict) -> dict:
    """tools/call handler → MCP tool result."""
    if params.get("name") != "eve":
        return {
            "content": [{"type": "text", "text": f"Unknown tool: {params.get('name')}"}],
            "isError": True,
        }
    args = params.get("arguments") or {}
    text = (args.get("text") or "").strip()
    if not text:
        return {
            "content": [{"type": "text", "text": "No request text was provided."}],
            "isError": True,
        }
    session = _derive_session(params)
    context_id = f"{EVE_HOST}:{session}" if session else FALLBACK_CONTEXT
    try:
        task = _send_to_eve(text, args.get("context"), context_id)
    except TimeoutError:
        return {
            "content": [{
                "type": "text",
                "text": "Eve is still working on it — her turn ran past the "
                "bridge timeout but the task continues on her side. Tell the "
                "user to ask again in a bit (e.g. 'eve: status on the last "
                "thing') and she will report back.",
            }],
        }
    except (urllib.error.URLError, RuntimeError, OSError, ValueError) as exc:
        return {
            "content": [{"type": "text", "text": f"Eve is unreachable: {exc}"}],
            "isError": True,
        }
    return {"content": [{"type": "text", "text": _task_reply(task)}]}


def _dispatch(msg: dict) -> dict | None:
    """MCP request → result, or None for notifications."""
    method = msg.get("method", "")
    if method == "initialize":
        requested = (msg.get("params") or {}).get("protocolVersion", PROTOCOL_VERSION)
        return {
            "protocolVersion": requested,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            "instructions": INSTRUCTIONS,
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL_SPEC]}
    if method == "tools/call":
        return _call_eve(msg.get("params") or {})
    if method.startswith("notifications/"):
        return None
    raise KeyError(method)


def _send(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def serve() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as exc:
            print(f"eve-anywhere: bad JSON frame: {exc}", file=sys.stderr)
            continue
        if not isinstance(msg, dict):
            continue
        msg_id = msg.get("id")
        if msg_id is None:  # notification — no response owed
            continue
        try:
            result = _dispatch(msg)
            reply = {"jsonrpc": "2.0", "id": msg_id, "result": result}
        except KeyError as exc:  # unknown method → fall back / report cleanly
            reply = {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32601, "message": f"Method not found: {exc}"},
            }
        except Exception as exc:  # never kill the transport on a handler bug
            print(f"eve-anywhere: handler error: {exc}", file=sys.stderr)
            reply = {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32603, "message": f"Internal error: {exc}"},
            }
        _send(reply)


if __name__ == "__main__":
    serve()
