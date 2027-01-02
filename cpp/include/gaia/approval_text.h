// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT
//
// The words a person reads about a tool call: the approval card, the "always"
// label, and the one-line narration and preview of a call and its result.
// Shared by JsonEventOutputHandler, `gaiacpp --stdio` and the gaiacpp sidecar.

#pragma once

#include <functional>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "gaia/export.h"
#include "gaia/types.h"
#include "gaia/visible_text.h"  // visible(), Shown

namespace gaia {

using json = nlohmann::json;

/// The action name of a prompt to let a path in: its card has no `risk` and no "always".
constexpr const char* kPathAccessPrompt = "allow_path_access";

/// The action name of the prompt to send an image to a model that isn't proven to run on the user's
/// own computer: only a person answers it, and it never offers "always".
constexpr const char* kSendImagePrompt = "send_image_to_cloud";

/// The action name of one prompt for several new files in one folder: `{"folder", "files": [{"path",
/// "content", "append"?, "new_line"?}]}`. Its own name, so a client that can't list them shows them raw.
constexpr const char* kWriteFilesPrompt = "write_files";

/// The call an approval card names. A skill tool that said what its card shows is named as its own
/// (`calendar/create_calendar_event`), with those arguments; any other call is named as it is.
struct CardCall {
    std::string tool;
    json args;
};
GAIA_API CardCall cardCall(const std::string& tool, const json& args);

/// The file a call would save, or "" where its paths name only what it reads.
GAIA_API std::string savedFileOf(const CardCall& call);

/// The body of an approval card: what the call will do, with no tool name or JSON,
/// and `shellNote` (see JsonEventOptions::shellNote) under a command.
GAIA_API std::string approvalSummary(const std::string& tool, const json& args,
                                     const std::string& shellNote = "");

/// The card's body with nothing cut, for a card's `full_summary`: the terminal UI shows this copy
/// and asks for it to be read to the end. "" when approvalSummary() cut nothing. Notes are not in it.
/// `cut`, when given, is set to whether this copy too had to be cut: the card can't show the whole call.
GAIA_API std::string approvalFullSummary(const std::string& tool, const json& args, bool* cut = nullptr);

/// Short and expanded file approval text for HTTP. A chat may have a different
/// working folder from the server, so never open the target for a preview. `cut` as in
/// approvalFullSummary().
GAIA_API std::pair<std::string, std::string> fileApprovalText(const std::string& tool, const json& args,
                                                              bool* cut = nullptr);

/// The Agent UI card's question for a web_fetch that hands another site's address on
/// (WebTools::forwardedUrl): what goes where, with both one line each.
GAIA_API std::string forwardingQuestion(const json& args);

/// The card's risk line for a fetch that hands another address to a site; "" for a plain read.
/// The Agent UI matches this wording (riskNote.ts) to show it in the user's language.
GAIA_API std::string forwardingNote(const std::string& url);

/// A card's `risk`: execute, read or write.
GAIA_API std::string toolRisk(const std::string& tool);

/// What an "always" answer covers, as a card's `always_scope` says it, from its grant key.
GAIA_API std::string grantLabel(const std::string& key);

/// A card's `mcp_server`, `mcp_server_label` (the catalog's name, else the config name) and
/// `mcp_tool` for a connector's tool; {} for any other tool. The server picks its names, so they
/// are coded and cut as names.
GAIA_API json connectorCardFields(const ToolInfo& tool);

/// The shell a command runs in when the caller doesn't say: POSIX outside Windows. In cmd.exe, which
/// looks up programs in the folder first and quotes differently, a Python run can only be denied.
#ifdef _WIN32
inline constexpr bool kPosixShellByDefault = false;
#else
inline constexpr bool kPosixShellByDefault = true;
#endif

/// What a shell command's card shows of the Python file it runs, as the Python agent's
/// execute_python_file prompt does (script_preview.py): `{"text", "hidden_lines"}`, or
/// `{"unreadable": "missing" | "not_text" | "too_large" | "unreadable"}`. When GAIA can't vouch for
/// the run it is `{"unreadable": "unreadable", "unsure": true, "unsure_reason": "file"}`: a wrapper, a
/// second run, an unread word, a `cd` that may not happen, any `VAR=` on the run, a session that
/// set or unset any variable but a few that only shape output, a program word with a glob, Python
/// under another name (a link to it, or a file whose `#!` names it), an interpreter that is a launcher
/// (a script, or a link to a program not named python), one GAIA could have written run with no file
/// to show, start-up files in the user's site-packages, a shell that isn't POSIX, `py`, `-x`, a -X or
/// -W value not known to be harmless, a script under /dev or /proc, or `-m` with a module or arguments
/// not known to run no other file. Three causes are `"unsure_reason": "environment"` instead: a virtual
/// environment, a real Python program the user's account can change running a script shown in full,
/// or a module or package in the folder Python searches first named after a standard module. Such a
/// card names the paths in doubt in `"unsure_paths"`: 1 to 5 whole paths (the program, the virtual
/// environment's folder, each shadowing file); more than 5, or a folder it can't read, makes it a
/// `file` card. It keeps the file's text when it is shown in full (`{"text", "hidden_lines": 0,
/// "unsure", "unsure_reason", "unsure_paths"}`), else it is `{"unsure": true, "unsure_reason":
/// "environment", "unsure_paths"}`. An `environment` card whose `unsure_paths` is missing, empty, not
/// an array, or holds a non-string or empty entry counts as `file`. A `file` card names the 1 to 5
/// site-packages folders holding start-up files in `"unsure_paths"` when those are why, and no paths for
/// any other reason. When a variable the session changed is why, it names one in `"unsure_variable"` (a
/// letter or `_`, then up to 63 letters, digits or `_`), never its value. Both kinds can only be denied.
/// nullopt when the command runs no Python file (`-c`, a known `-m` module, `--version`) in a folder
/// that shadows nothing. In a POSIX shell, a program name that is one quoted word with nothing in it the
/// shell would read is judged as the same name unquoted, but on its line any other program but `cd`
/// with a word that speaks of Python makes a `file` card, and so does anything after the run that does
/// more than read; a command with any other quoted name is a `file` card when it may start Python.
/// Paths resolve from `cwd` with links followed, as the kernel opens them. When the card shows the whole script, `shown` gets that path and the SHA-256 of its bytes.
struct ShownScript {
    std::string path, digest;
};
GAIA_API std::optional<json> shellScriptPreview(const std::string& command, const std::string& cwd,
                                                const std::map<std::string, std::string>& env = {},
                                                ShownScript* shown = nullptr,
                                                bool posixShell = kPosixShellByDefault);

/// Whether shellScriptPreview() would put a script on `command`'s card, without reading the file.
GAIA_API bool shellCommandHasScriptCard(const std::string& command, const std::string& cwd,
                                        const std::map<std::string, std::string>& env = {},
                                        bool posixShell = kPosixShellByDefault);

/// Whether `command` starts Python at all: a file, `-m`, `-c`, or a run GAIA can't pin down. True too
/// for a program run by path from a folder worked out while the command runs, which may be Python and
/// gets no script on its card. Such a command offers no "always", and no standing grant covers it,
/// since what it runs or loads can change.
GAIA_API bool shellCommandStartsPython(const std::string& command, const std::string& cwd,
                                       const std::map<std::string, std::string>& env = {},
                                       bool posixShell = kPosixShellByDefault);

/// Whether the file `shown` names no longer holds the bytes its card showed (or can't be read).
GAIA_API bool scriptChangedSince(const ShownScript& shown);

/// Whether a card shows only part of its script, or none of it, or was marked `deny_only` (a front
/// end that can't show the script, such as a messaging app): such a card can only be denied.
GAIA_API bool scriptPreviewCut(const json& script);

/// The script as a card's `full_summary` shows it under the command.
GAIA_API std::string scriptPreviewText(const json& script);

/// Why a yes to an `unsure` script card was refused, for the status line: the file can't be pinned
/// down, or Python may load code GAIA can't show. Empty for any other card.
GAIA_API std::string scriptRefusalText(const json& script);

/// Tests only: what the Python start-up checks read in place of this machine's. Each one left empty
/// reads the machine: whether GAIA may write to an interpreter or a folder above it, the user's
/// site-packages bases (PYTHONUSERBASE, ~/.local, ~/Library/Python), and the PATH a bare name is found on.
struct PythonStartupProbe {
    std::function<bool(const std::string& path)> writable;
    std::optional<std::vector<std::string>> userSiteBases;
    std::optional<std::string> searchPath;
};
GAIA_API void setPythonStartupProbeForTesting(PythonStartupProbe probe);

/// The one-line `narration` of a tool_call event, "" for a tool with none.
GAIA_API std::string toolNarration(const std::string& tool, const json& args);

/// The `preview` of a tool_result event: one plain line on what the call did.
GAIA_API std::string toolResultPreview(const std::string& tool, const json& result);

} // namespace gaia
