# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Hand the app a request as the device listener does once device auth passed."""

from __future__ import annotations

from gaia.ui.security import (
    DEVICE_AUTH_SCOPE_KEY,
    DEVICE_SCOPE_KEY,
    DevicePrincipal,
    ListenerScopeMiddleware,
)

PC = ("127.0.0.1", 50000)
ALLOWED = DevicePrincipal(device_id="d0a1", allowed=True)
PENDING = DevicePrincipal(device_id="d0a2", allowed=False)


def on_listener(app, device=None):
    """*app* behind the listener's stamp, as *device* (or no device)."""

    async def authenticated(scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            scope = {**scope, DEVICE_AUTH_SCOPE_KEY: True}
            if device is not None:
                scope[DEVICE_SCOPE_KEY] = device
        await app(scope, receive, send)

    return ListenerScopeMiddleware(authenticated)


def without_lifespan(app):
    """*app* with its startup and shutdown skipped.

    ``with TestClient(...)`` keeps the client's event loop alive between
    requests, which background jobs need, but would also run the app's
    shutdown, which closes the shared test database.
    """

    async def wrapped(scope, receive, send):
        if scope["type"] == "lifespan":
            while True:
                message = await receive()
                if message["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif message["type"] == "lifespan.shutdown":
                    await send({"type": "lifespan.shutdown.complete"})
                    return
        await app(scope, receive, send)

    # TestClient reads the API token from the app it is given.
    wrapped.state = app.state
    return wrapped
