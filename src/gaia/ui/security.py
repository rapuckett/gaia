# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Request defenses for the Agent UI backend.

Every ``/api`` and ``/v1`` request must present the Agent UI API token
(:class:`ApiTokenMiddleware`, :mod:`gaia.ui.api_token`), local callers
included: binding loopback is not access control. Three more layers stop a
web page the user visits from driving the backend through the user's own
browser, all applied in middleware so a route added tomorrow is covered
without its author remembering anything:

1. **CSRF header** -- every mutating (non-GET/HEAD/OPTIONS) request to
   ``/api/*`` or ``/v1/*`` must carry ``X-Gaia-UI: 1``. A page cannot set
   a custom header on a cross-origin request without a CORS preflight,
   and the app's CORS policy approves preflights only from its own
   first-party dev origins.
2. **Origin allowlist** -- a mutating request whose ``Origin`` names
   somewhere other than this server, loopback, or the live tunnel is
   refused outright, so a CORS misconfiguration alone is not enough.
3. **Host allowlist** -- DNS rebinding needs a *hostname* that resolves
   to loopback, so a ``Host`` that is neither an IP literal, nor
   loopback, nor the live tunnel is refused.

``Origin: null`` and a missing ``Origin`` are accepted: the packaged
Electron shell serves the SPA from ``file://`` (an opaque origin) and
non-browser callers send no ``Origin`` at all. Neither can be produced by
a cross-site page that *also* carries ``X-Gaia-UI`` -- layer 1 stops
those, and a sandboxed iframe's ``null``-origin preflight is refused by
CORS before the real request is ever sent.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import os
import re
from dataclasses import dataclass
from typing import Any, Callable, List, Optional
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from starlette.datastructures import Headers
from starlette.requests import cookie_parser
from starlette.types import ASGIApp, Receive, Scope, Send

from gaia.ui import api_token
from gaia.ui.devices import DEVICE_TOKEN_PREFIX

logger = logging.getLogger(__name__)

# ── Constants ───────────────────────────────────────────────────────────────

#: Header every first-party Agent UI client sends on mutating requests.
UI_HEADER_NAME = "x-gaia-ui"
UI_HEADER_VALUE = "1"

#: Sent by the Agent UI frontend itself, which talks to the flagship only.
#: Other clients (eval harness, MCP bridge) may still pick any registered agent.
CLIENT_HEADER_NAME = "x-gaia-client"
AGENT_UI_CLIENT = "agent-ui"
FLAGSHIP_AGENT_ID = "gaia"

#: Path prefixes the guards apply to -- everything a client calls.
GUARDED_PREFIXES = ("/api/", "/v1/")

#: Methods a cross-site page can trigger without a preflight but that do
#: not change state. ``OPTIONS`` must pass through so ``CORSMiddleware``
#: can answer preflights.
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

#: Mutating paths exempt from the CSRF header.
#:
#: Deliberately empty. The OAuth loopback callback -- the one flow that
#: cannot send a custom header, because the provider redirects the
#: browser to it -- is a ``GET`` served by its own aiohttp server in
#: ``gaia.connectors.flow``, not by this app. An entry here is a hole, so
#: ``tests/unit/chat/ui/test_ui_request_guard.py`` asserts it stays empty.
CSRF_EXEMPT_PATHS: frozenset = frozenset()

#: Paths that need no token: a liveness probe that returns no user data.
TOKEN_EXEMPT_PATHS: frozenset = frozenset({"/api/health"})

#: Cookie a phone carries after opening the mobile-access QR link.
TUNNEL_COOKIE_NAME = "gaia_tunnel_token"

#: Hostnames that always denote this machine.
_LOOPBACK_NAMES = frozenset({"localhost", "::1"})

#: Explicit opt-in for deployments behind a proxy or a named host.
#: Comma-separated. Never populated by default.
ENV_ALLOWED_ORIGINS = "GAIA_UI_ALLOWED_ORIGINS"
ENV_ALLOWED_HOSTS = "GAIA_UI_ALLOWED_HOSTS"


# ── Helpers ─────────────────────────────────────────────────────────────────


def _env_values(name: str) -> tuple:
    """Comma-separated, lowercased values of an allowlist env var."""
    return tuple(
        v.strip().lower() for v in os.environ.get(name, "").split(",") if v.strip()
    )


def _hostname(authority: str) -> str:
    """Lowercased hostname of a ``host[:port]`` authority.

    IPv6 authorities keep their brackets in ``Host``/``Origin``; strip
    them so the result compares equal to ``ipaddress`` output.
    """
    host = authority.strip().lower()
    if host.startswith("["):
        end = host.find("]")
        if end != -1:
            return host[1:end]
    if host.count(":") > 1:
        # Bare IPv6 with no brackets. RFC 3986 requires them, so nothing
        # correct sends this -- but splitting on the last colon would turn
        # "::1" into ":" and quietly fail the loopback check.
        return host
    return host.rsplit(":", 1)[0] if ":" in host else host


def _is_ip_literal(hostname: str) -> bool:
    try:
        ipaddress.ip_address(hostname)
        return True
    except ValueError:
        return False


def _is_loopback_name(hostname: str) -> bool:
    if hostname in _LOOPBACK_NAMES or hostname.endswith(".localhost"):
        return True
    try:
        return ipaddress.ip_address(hostname).is_loopback
    except ValueError:
        return False


def _tunnel_host(app) -> Optional[str]:
    """Hostname of the live tunnel, or ``None`` when no tunnel is up."""
    tunnel = getattr(getattr(app, "state", None), "tunnel", None)
    if tunnel is None or not getattr(tunnel, "active", False):
        return None
    url = (tunnel.get_status() or {}).get("url")
    # A tunnel can be flagged active a beat before its URL is minted.
    if not isinstance(url, str) or not url:
        return None
    return _hostname(urlsplit(url).netloc)


def is_allowed_host(host_header: str, app) -> bool:
    """Whether ``Host`` may address this server.

    Any IP literal passes: DNS rebinding needs a *name* to re-point, so a
    literal cannot be used for it, and rejecting literals would break
    ``--host 0.0.0.0`` LAN access. Names must be loopback, the live
    tunnel, or listed in ``GAIA_UI_ALLOWED_HOSTS``.
    """
    if not host_header:
        # HTTP/1.0 and some local probes omit Host entirely; with no name
        # there is nothing to rebind.
        return True
    hostname = _hostname(host_header)
    if _is_ip_literal(hostname) or _is_loopback_name(hostname):
        return True
    if hostname == _tunnel_host(app):
        return True
    allowed = _env_values(ENV_ALLOWED_HOSTS)
    return hostname in allowed or host_header.strip().lower() in allowed


def cors_origins(port: int) -> List[str]:
    """Origins granted credentialed CORS: this server's own, plus ``GAIA_UI_ALLOWED_ORIGINS``.

    A Vite dev server reaches the backend through its proxy, same-origin, so
    no other local port is trusted by default.
    """
    own = [f"http://localhost:{port}", f"http://127.0.0.1:{port}"]
    return list(dict.fromkeys([*own, *_env_values(ENV_ALLOWED_ORIGINS)]))


def is_allowed_origin(origin: str, host_header: str, app) -> bool:
    """Whether a mutating request's ``Origin`` is first-party.

    ``null`` and absent origins pass -- see the module docstring. Anything
    else must be same-origin with the request's own ``Host``, loopback,
    the live tunnel, or listed in ``GAIA_UI_ALLOWED_ORIGINS``.
    """
    if not origin or origin.strip().lower() == "null":
        return True
    if origin.strip().lower() in _env_values(ENV_ALLOWED_ORIGINS):
        return True
    hostname = _hostname(urlsplit(origin).netloc)
    if not hostname:
        return False
    if host_header and hostname == _hostname(host_header):
        return True
    if _is_loopback_name(hostname):
        return True
    return hostname == _tunnel_host(app)


def require_ui_header(request: Request) -> None:
    """Require ``X-Gaia-UI: 1`` -- the single copy of the route-level guard.

    Kept as a dependency so a *read* route can opt into it explicitly.
    Every mutating route is covered by :class:`UIRequestGuardMiddleware`
    whether or not its decorator names this.
    """
    if request.headers.get(UI_HEADER_NAME) != UI_HEADER_VALUE:
        raise HTTPException(status_code=403, detail="missing X-Gaia-UI header")


_FORWARDED_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-forwarded-proto")

#: Scope key a listener other than the main one stamps on every request it
#: serves. ASGI scope keys come from the server and middleware, never from a
#: client, so a request cannot claim or shed it.
LISTENER_SCOPE_KEY = "gaia.listener"
#: ``scope[LISTENER_SCOPE_KEY]`` on the listener paired devices reach.
LAN_LISTENER = "lan"
#: Scope key device auth sets on the listener to a :class:`DevicePrincipal`.
DEVICE_SCOPE_KEY = "gaia.device"
#: Set by device auth once it has checked a listener request, so the main
#: app's own auth can refuse one that skipped it.
DEVICE_AUTH_SCOPE_KEY = "gaia.device_auth"
#: Set by device auth to how the device reached the listener: ``home``, or
#: the kind of the away route that carried it.
ROUTE_SCOPE_KEY = "gaia.route"

PRINCIPAL_PC = "pc"
PRINCIPAL_TUNNEL = "tunnel"
DEVICE_PRINCIPAL_PREFIX = "device:"


@dataclass(frozen=True)
class DevicePrincipal:
    """The paired device whose token a listener request carried."""

    device_id: str
    allowed: bool


class ListenerScopeMiddleware:
    """Mark every request a second listener serves, websockets included.

    Pure ASGI and outermost on that listener, so no route, middleware or
    relay in front of it can make one of its requests look like the PC.
    """

    def __init__(self, app: ASGIApp, listener: str = LAN_LISTENER) -> None:
        self.app = app
        self.listener = listener

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            scope = {**scope, LISTENER_SCOPE_KEY: self.listener}
        await self.app(scope, receive, send)


def _has_forwarded_headers(request: Request) -> bool:
    """ngrok adds ``X-Forwarded-*`` to every request it carries."""
    return any(h in request.headers for h in _FORWARDED_HEADERS)


def on_device_listener(request: Request) -> bool:
    """Whether the request reached a listener other than the main one."""
    return request.scope.get(LISTENER_SCOPE_KEY) is not None


def reached_over_network(request: Request) -> bool:
    """Whether the request reached this server on a network interface.

    ``scope["server"]`` is the local address the connection arrived at, read
    from the socket, so it is a non-loopback IP only when the server is bound
    beyond loopback (``--host 0.0.0.0``) and the peer came over the network.
    """
    return _server_is_network(request.scope)


def _server_is_network(scope: Scope) -> bool:
    server = scope.get("server")
    host = str(server[0]) if server else ""
    return _is_ip_literal(host) and not _is_loopback_name(host)


def principal(request: Request) -> str:
    """Who sent the request: ``pc``, ``device:<id>`` or ``tunnel``.

    Decided by the listener the request reached, never by its peer address
    alone: ngrok's TLS passthrough, ``tailscale serve``, ``ssh -L`` and socat
    all reach a listener from loopback without forwarded headers. Nothing on
    the device listener is the PC. On the main listener only a loopback peer
    with no ``X-Forwarded-*`` header is. Everyone else is ``tunnel``: mobile
    access, another computer, or a device listener request with no device.
    """
    if on_device_listener(request):
        device = request.scope.get(DEVICE_SCOPE_KEY)
        if isinstance(device, DevicePrincipal):
            return DEVICE_PRINCIPAL_PREFIX + device.device_id
        return PRINCIPAL_TUNNEL
    host = request.client.host if request.client else ""
    if _is_loopback_name(host) and not _has_forwarded_headers(request):
        return PRINCIPAL_PC
    return PRINCIPAL_TUNNEL


def is_local_pc(request: Request) -> bool:
    """Whether the request came from the PC running GAIA."""
    return principal(request) == PRINCIPAL_PC


def from_local_pc(request: Request) -> bool:
    """Upstream's name for ``is_local_pc``."""
    return is_local_pc(request)


def allowed_device(request: Request) -> Optional[DevicePrincipal]:
    """The allowed paired device a listener request came from, if any."""
    device = (
        request.scope.get(DEVICE_SCOPE_KEY) if on_device_listener(request) else None
    )
    if isinstance(device, DevicePrincipal) and device.allowed:
        return device
    return None


def require_local_pc(request: Request) -> None:
    """Refuse a request that did not come from the PC running GAIA."""
    if not is_local_pc(request):
        raise HTTPException(
            status_code=403,
            detail="Do this on the PC running GAIA. It isn't allowed over mobile "
            "access, from a paired device or from another computer.",
        )


def require_pc_or_device(request: Request) -> None:
    """First-run setup: the PC, or a paired device the PC allowed; never the tunnel."""
    if not is_local_pc(request) and allowed_device(request) is None:
        raise HTTPException(
            status_code=403,
            detail="Set GAIA up on the PC running GAIA or on a paired device the "
            "PC allowed. It isn't allowed over mobile access or from another "
            "computer.",
        )


def require_pc_or_allowed_device(request: Request) -> None:
    """The PC, or a paired device the PC allowed; never the tunnel or a pending device."""
    if not is_local_pc(request) and allowed_device(request) is None:
        raise HTTPException(
            status_code=403,
            detail="Do this on the PC running GAIA or on a paired device the PC "
            "allowed. It isn't allowed over mobile access or from another computer.",
        )


def require_device_listener(request: Request) -> None:
    """A route that exists only on the device listener: a 404 anywhere else."""
    if not on_device_listener(request):
        raise HTTPException(status_code=404, detail="Not Found")


def require_allowed_device(request: Request) -> str:
    """A paired device the PC allowed, acting on itself; its id."""
    device = allowed_device(request)
    if device is None:
        raise HTTPException(
            status_code=403,
            detail="Only a paired device the PC allowed can do this, with its own "
            "token.",
        )
    return device.device_id


def require_device(request: Request) -> str:
    """A paired device acting on itself; its id."""
    device = (
        request.scope.get(DEVICE_SCOPE_KEY) if on_device_listener(request) else None
    )
    if not isinstance(device, DevicePrincipal):
        raise HTTPException(
            status_code=403,
            detail="Only a paired device can do this, with its own token. On the "
            "PC, unpair it from the device list.",
        )
    return device.device_id


def refuse_on_device_listener(request: Request) -> None:
    """For a read with side effects on the PC that a paired device may not cause."""
    if on_device_listener(request):
        raise HTTPException(
            status_code=403,
            detail="Do this on the PC running GAIA. It isn't allowed from a "
            "paired device.",
        )


def open_to_devices() -> None:
    """Opens a route to allowed paired devices; it checks nothing itself.

    The device listener refuses a route unless it carries this or a guard in
    :data:`DEVICE_OPENING_GUARDS`, so a route nobody opened stays on the PC.
    """


#: Guards that let a paired device in. With :func:`open_to_devices`, the only
#: dependencies that open a route on the device listener.
DEVICE_OPENING_GUARDS = (
    require_pc_or_device,
    require_pc_or_allowed_device,
    require_allowed_device,
    require_device,
)

#: Guards that refuse a paired device; one of them wins over any opening.
DEVICE_REFUSING_GUARDS = (require_local_pc, refuse_on_device_listener)

#: The attribute :func:`open_mount_to_devices` sets on a mounted app.
_MOUNT_OPEN_ATTR = "gaia_open_to_devices"


def opens_to_devices(calls) -> bool:
    """Whether a route with dependency callables *calls* lets a paired device in."""
    if any(guard in calls for guard in DEVICE_REFUSING_GUARDS):
        return False
    return open_to_devices in calls or any(
        guard in calls for guard in DEVICE_OPENING_GUARDS
    )


def open_mount_to_devices(app):
    """*app*, marked so the device listener serves the mount it is mounted at.

    A mount has no dependencies, so it opens here, where it is mounted.
    """
    setattr(app, _MOUNT_OPEN_ATTR, True)
    return app


def mount_opens_to_devices(app) -> bool:
    """Whether a mounted *app* was opened with :func:`open_mount_to_devices`."""
    return getattr(app, _MOUNT_OPEN_ATTR, False) is True


def hide_pc_folders(text: str) -> str:
    """*text* with GAIA's folder and the user's home folder named, not spelled out.

    For text sent to a paired device, which has no use for the PC's paths. Each
    stand-in is bracketed, like ``[redacted]``, so it can't pass for a real folder.
    """
    return pc_folder_hider()(text)


#: A folder separator as text writes it: ``/``, ``\``, or ``\\`` (JSON-escaped).
_SEP = r"(?:\\\\|[\\/])"
#: Any user's home folder (``/Users/x``, ``/home/x``, ``C:\Users\x``), not in a URL.
_ANY_HOME = re.compile(
    r"(?<![\w.~/\\-])(?:[a-z]:)?[\\/]+(?:users|home)" + _SEP + r"+"
    r"[^\\/\s\"'<>|:*?,;()\[\]{}]+",
    re.IGNORECASE,
)


def _folder_pattern(folder: str) -> "re.Pattern[str]":
    """*folder* in any separator style and case, ending where its last name ends."""
    parts = [re.escape(p) for p in re.split(r"[\\/]+", folder) if p]
    lead = _SEP + "+" if folder[:1] in "/\\" else ""
    return re.compile(lead + (_SEP + "+").join(parts) + r"(?![\w.-])", re.IGNORECASE)


def pc_folder_hider() -> Callable[[str], str]:
    """A function hiding GAIA's folder, the home folder and any user's home in text.

    Built once per read, so a log of thousands of lines resolves the folders once.
    Each stand-in is bracketed (``[your home folder]``), like ``[redacted]``.
    """
    from pathlib import Path

    from gaia.home import gaia_home

    folders = [
        (_folder_pattern(str(folder)), f"[{name}]")
        for folder, name in (
            (gaia_home(), "GAIA's folder"),
            (Path.home(), "your home folder"),
        )
        if str(folder).strip("/\\")
    ]
    any_home = "[a home folder]"

    def hide(text: str) -> str:
        for pattern, stand_in in folders:
            text = pattern.sub(stand_in, text)
        return _ANY_HOME.sub(any_home, text)

    return hide


def device_display_path(path: str) -> str:
    """*path* as a paired device sees it: ``~/…`` inside home, else the file name."""
    from pathlib import Path

    if not path:
        return ""
    resolved = Path(path).resolve()
    try:
        inside = resolved.relative_to(Path.home().resolve())
    except ValueError:
        return resolved.name or Path(path).name
    return "~/" + inside.as_posix() if inside.parts else "~"


MEDIA_CARD_PATH_KEYS = ("path", "saved_to", "script_path")
MEDIA_CARD_KINDS = ("image", "audio")


def device_media_data(data: Any) -> Any:
    """A media card's ``data`` with its PC paths shown as a paired device sees them."""
    if not isinstance(data, dict):
        return data
    return {
        key: (
            device_display_path(value)
            if key in MEDIA_CARD_PATH_KEYS and isinstance(value, str)
            else value
        )
        for key, value in data.items()
    }


def steps_for_device(steps: Any) -> Any:
    """Persisted agent steps with each image or audio card's PC paths hidden."""
    if not isinstance(steps, list):
        return steps
    return [
        (
            {**step, "data": device_media_data(step.get("data"))}
            if isinstance(step, dict) and step.get("render") in MEDIA_CARD_KINDS
            else step
        )
        for step in steps
    ]


def detail_for(request: Request, text: str) -> str:
    """*text* as the PC sees it; anyone else gets it with PC folders hidden."""
    return text if is_local_pc(request) else hide_pc_folders(text)


def audit_approval(request: Request, what: str) -> None:
    """Record a decision that lets GAIA act, and who made it, in the audit log.

    A paired device is named by its id; its token never reaches a log.
    """
    from gaia.security import audit_logger, ensure_audit_log_handler, escape_control

    ensure_audit_log_handler()
    audit_logger.info(
        "APPROVAL | %s | by %s",
        escape_control(what),
        escape_control(principal(request)),
    )


def flagship_only(
    request: Request, agent_type: Optional[str], stored: Optional[str] = None
) -> Optional[str]:
    """Hold Agent UI requests to the flagship; return the agent type to use.

    Requests from other clients pass through unchanged. From the Agent UI, a
    requested non-flagship agent is a 422, and a chat stored under a retired
    agent is a 409 that says to start a new chat -- never a silent reroute.
    """
    if request.headers.get(CLIENT_HEADER_NAME) != AGENT_UI_CLIENT:
        return agent_type
    if agent_type and agent_type != FLAGSHIP_AGENT_ID:
        raise HTTPException(
            status_code=422,
            detail=(
                f"The Agent UI runs the GAIA agent only; agent_type {agent_type!r} "
                "is not available here. Use `gaia eval agent --agent-type` or the "
                "CLI to run another agent."
            ),
        )
    if stored is not None and stored != FLAGSHIP_AGENT_ID:
        raise HTTPException(
            status_code=409,
            detail=(
                f"This chat was made with the retired {stored!r} agent, so it is "
                "read-only. Start a new chat; GAIA covers what that agent did."
            ),
        )
    return FLAGSHIP_AGENT_ID


# ── Middleware ──────────────────────────────────────────────────────────────


async def _send_rejection(
    send: Send,
    status: int,
    detail: str,
    code: Optional[str] = None,
    www_authenticate: bool = False,
) -> None:
    payload = {"detail": detail} if code is None else {"detail": detail, "code": code}
    body = json.dumps(payload).encode()
    headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode()),
    ]
    if www_authenticate:
        headers.append((b"www-authenticate", b"Bearer"))
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class UIRequestGuardMiddleware:
    """Enforce the Host, Origin, and ``X-Gaia-UI`` rules for the whole app.

    Pure ASGI rather than ``BaseHTTPMiddleware`` so it adds no task-group
    hop around the SSE streams it sits in front of.

    Registered last in ``create_app`` so it is the *outermost* middleware:
    a rejection then carries no CORS headers, and no route or auth
    shortcut downstream can skip it.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        app = scope.get("app")
        host_header = headers.get("host", "")
        method = scope.get("method", "")
        path = scope.get("path", "")

        if not is_allowed_host(host_header, app):
            logger.warning(
                "Rejecting %s %s: untrusted Host %r (possible DNS rebinding)",
                method,
                path,
                host_header,
            )
            await _send_rejection(
                send,
                400,
                f"Invalid Host header: {host_header!r} is not a name this "
                f"server answers to. Reach the Agent UI on localhost or its "
                f"IP address, or set {ENV_ALLOWED_HOSTS} to a comma-separated "
                f"list of hostnames to allow.",
            )
            return

        if (
            method not in SAFE_METHODS
            and path.startswith(GUARDED_PREFIXES)
            and path not in CSRF_EXEMPT_PATHS
        ):
            origin = headers.get("origin", "")
            if not is_allowed_origin(origin, host_header, app):
                logger.warning(
                    "Rejecting %s %s: cross-origin request from %r",
                    method,
                    path,
                    origin,
                )
                await _send_rejection(send, 403, "Cross-origin request rejected")
                return
            if headers.get(UI_HEADER_NAME) != UI_HEADER_VALUE:
                logger.warning(
                    "Rejecting %s %s: missing %s header (origin=%r)",
                    method,
                    path,
                    UI_HEADER_NAME,
                    origin,
                )
                await _send_rejection(send, 403, "missing X-Gaia-UI header")
                return

        await self.app(scope, receive, send)


class ApiTokenMiddleware:
    """Require the Agent UI API token on every ``/api`` and ``/v1`` request.

    Accepted from ``Authorization: Bearer`` or the ``gaia_ui_token`` cookie.
    While mobile access is on, a request that came through the tunnel may
    present the tunnel's own token instead, so a paired phone works without
    the install's token; :func:`require_local_pc` still refuses such requests.
    ``OPTIONS`` passes so CORS can answer preflights, which carry no
    credentials.

    The device listener's requests are left to its own device auth, and one
    that skipped it is refused on any path. A paired device's token is refused
    off that listener. A server bound beyond loopback serves other computers
    only through mobile access: the install's token admits no network peer.
    A websocket on those paths passes the same checks before it is accepted.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        kind = scope["type"]
        path = scope.get("path", "")
        method = scope.get("method", "WEBSOCKET")
        # Whatever the path or protocol: the web UI, the docs, websockets too.
        if kind in ("http", "websocket") and scope.get(LISTENER_SCOPE_KEY) is not None:
            if scope.get(DEVICE_AUTH_SCOPE_KEY) is not True:
                logger.error(
                    "Device listener served %s %s without device auth; refused",
                    method,
                    path,
                )
                if kind == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                else:
                    await _send_rejection(
                        send, 401, "This request skipped device auth."
                    )
                return
            await self.app(scope, receive, send)
            return
        if kind not in ("http", "websocket") or not path.startswith(GUARDED_PREFIXES):
            await self.app(scope, receive, send)
            return
        if kind == "websocket":
            # Refused before accept: the client sees a 403 handshake answer.
            async def refuse(status: int, detail: str, **_: Any) -> None:
                del status, detail  # a websocket refusal carries only the close code
                await send({"type": "websocket.close", "code": 1008})

        else:

            async def refuse(status: int, detail: str, **extra: Any) -> None:
                await _send_rejection(send, status, detail, **extra)

        headers = Headers(scope=scope)
        presented = api_token.bearer(headers.get("authorization", ""))
        if presented and presented.startswith(DEVICE_TOKEN_PREFIX):
            logger.warning(
                "Refused %s %s: a paired device's token over plain http",
                method,
                path,
            )
            await refuse(
                401,
                "A paired device's token works only on GAIA's TLS listener for "
                "devices, never over plain http.",
            )
            return
        if path in TOKEN_EXEMPT_PATHS or method == "OPTIONS":
            await self.app(scope, receive, send)
            return

        app = scope.get("app")
        expected = getattr(getattr(app, "state", None), "ui_api_token", None)
        if not expected:
            raise RuntimeError(
                "ApiTokenMiddleware is installed but app.state.ui_api_token is "
                "unset; build the app with gaia.ui.server.create_app()."
            )
        cookies = cookie_parser(headers.get("cookie", ""))
        tunnel = getattr(app.state, "tunnel", None)
        tunnel_active = tunnel is not None and tunnel.active
        network_peer = _server_is_network(scope)
        if network_peer and not tunnel_active:
            client = scope.get("client")
            logger.warning(
                "Network auth: rejecting %s %s from %s (mobile access is off)",
                method,
                path,
                client[0] if client else "unknown",
            )
            await refuse(
                401,
                "This GAIA server answers other computers only through mobile "
                "access. Start mobile access on the PC running GAIA and use its "
                "link, or open GAIA on the PC.",
            )
            return
        if not network_peer and (
            api_token.token_matches(expected, presented)
            or api_token.token_matches(expected, cookies.get(api_token.COOKIE_NAME))
        ):
            await self.app(scope, receive, send)
            return

        forwarded = any(h in headers for h in _FORWARDED_HEADERS)
        if tunnel_active and (forwarded or network_peer):
            tunnel_token = presented or cookies.get(TUNNEL_COOKIE_NAME)
            if tunnel_token and tunnel.validate_token(tunnel_token):
                tunnel.note_device(headers.get("user-agent", ""))
                await self.app(scope, receive, send)
                return

        client = scope.get("client")
        logger.warning(
            "Rejecting %s %s from %s: no valid Agent UI API token",
            method,
            path,
            client[0] if client else "unknown",
        )
        await refuse(
            401,
            "This request has no valid GAIA Agent UI token. Open the Agent UI "
            "from the GAIA desktop app, or from the sign-in link printed when it "
            "started. Scripts send 'Authorization: Bearer <token>' with the token "
            f"in the {api_token.TOKEN_FILE_NAME} file in GAIA's home folder.",
            code=api_token.REJECTION_CODE,
            www_authenticate=True,
        )
