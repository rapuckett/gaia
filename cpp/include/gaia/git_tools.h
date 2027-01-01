// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT
//
// Pre-built read-only git tool callbacks for GAIA agents.
// Provides status, diff, log, and show tools that any agent can register
// to give the LLM git inspection capabilities.

#pragma once

#include <string>

#include "gaia/export.h"
#include "gaia/tool_registry.h"
#include "gaia/types.h"

namespace gaia {

/// Whether git may start a program named by the setting `key`, whatever its value: the one list the
/// repository check below and the once-only `git config` check share.
GAIA_API bool gitConfigKeyRunsProgram(const std::string& key);

/// Whether the repository setting `key` (as `git config --list` names it) set to
/// `value` makes git start a program the repository names. `hasValue` is false
/// for a bare key, which git reads as true. The git tools ask before running in such a repository.
GAIA_API bool gitConfigRunsProgram(const std::string& key, bool hasValue, const std::string& value);

/// Whether the repository at `folder` names, in its own settings (local, worktree and what they
/// include), a program for git to start. Settings that can't be read count as naming one, and so
/// does finding no git, since the shell may still find one.
GAIA_API bool gitRepoSettingsNameAProgram(const std::string& folder);

/// The absolute folder git runs hooks from for the repository holding `folder` (core.hooksPath in any
/// scope, else .git/hooks), or "" when `folder` is in no repository or no git is found.
GAIA_API std::string gitHooksFolder(const std::string& folder);

/// Pre-built read-only git tool callbacks for agents.
/// They run without asking, except in a repository whose own settings name a
/// program for git to start (CONFIRM, never an "always" grant). They never run
/// hooks from core.hooksPath, so that setting alone doesn't make them ask. A ref
/// or path that starts with '-' is refused.
///
/// Each static method returns a ToolInfo ready for ToolRegistry::registerTool().
///
/// Usage:
///   auto& reg = agent.toolRegistry();
///   reg.registerTool(GitTools::gitStatus());
///   reg.registerTool(GitTools::gitDiff());
///   reg.registerTool(GitTools::gitLog());
///   reg.registerTool(GitTools::gitShow());
///
/// Or register all at once:
///   GitTools::registerAll(agent.toolRegistry());
class GAIA_API GitTools {
public:
    /// Register all git tools with the given registry.
    static void registerAll(ToolRegistry& registry);

    /// git_status: Get working tree status.
    /// Args: {} (no args)
    /// Returns: {"status": string, "clean": bool}
    /// On error: {"error": string}
    static ToolInfo gitStatus();

    /// git_diff: Show changes in working tree or between refs.
    /// Args: {"path"?: string, "staged"?: bool, "ref"?: string}
    /// Returns: {"diff": string, "files_changed": int}
    /// On error: {"error": string}
    static ToolInfo gitDiff();

    /// git_log: Show recent commit history.
    /// Args: {"count"?: int (default 10), "oneline"?: bool (default true), "path"?: string}
    /// Returns: {"log": string, "commits": int}
    /// On error: {"error": string}
    static ToolInfo gitLog();

    /// git_show: Show a specific commit or object.
    /// Args: {"ref": string (default "HEAD")}
    /// Returns: {"content": string, "ref": string}
    /// On error: {"error": string}
    static ToolInfo gitShow();

private:
    // Implementation callbacks
    static json doGitStatus(const json& args);
    static json doGitDiff(const json& args);
    static json doGitLog(const json& args);
    static json doGitShow(const json& args);
};

} // namespace gaia
