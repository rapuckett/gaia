# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""MCP server status endpoints for GAIA Agent UI.

Configuration of MCP servers (add / remove / enable / disable / catalog)
moved to the connectors framework in #927. This module retains only the
read-only runtime-status endpoint used by the UI's MCP status panel.

Mutating operations now route through:
  * Catalog tiles  → POST /api/connectors/{id}/configure
  * Custom servers → an entry in ~/.gaia/mcp_servers.json (CLI and UI in #977)
  * Catalog        → GET  /api/connectors/catalog (filter by type='mcp_server')
"""

from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from gaia.credential_shapes import REDACTED, redact_credentials
from gaia.mcp.client.redaction import secrets_from_launch

from ..models import WireModel
from ..security import is_local_pc, open_to_devices

router = APIRouter(tags=["mcp"])


class MCPServerStatus(BaseModel):
    name: str
    connected: bool
    tool_count: int
    error: Optional[str] = None


class MCPStatusResponse(WireModel):
    """Result of ``GET /api/mcp/status``."""

    servers: List[MCPServerStatus]


def args_for_caller(
    request: Request, args: List[str], env: Optional[Dict[str, str]] = None
) -> List[str]:
    """A server's launch args as the caller may see them.

    Whole on the PC, whose edit form needs them; anywhere else, the values the
    launch marks as secret and anything shaped like a credential are masked.
    """
    if is_local_pc(request):
        return args
    secrets = secrets_from_launch(args, env)
    masked = []
    for arg in args:
        for secret in secrets:
            arg = arg.replace(secret, REDACTED)
        masked.append(redact_credentials(arg))
    return masked


@router.get(
    "/api/mcp/status",
    response_model=MCPStatusResponse,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def get_mcp_runtime_status():
    """Return runtime MCP server connection status from the most recent chat session.

    Only populated after the first chat message is sent.  Returns an empty list
    before any chat has started.
    """
    from gaia.ui._chat_helpers import get_cached_mcp_status

    servers = get_cached_mcp_status()
    return {"servers": [MCPServerStatus(**s).model_dump() for s in servers]}
