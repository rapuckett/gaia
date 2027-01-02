// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

#include "gaia/git_tools.h"

#include "gaia/process.h"
#include "gaia/secrets.h"
#include "gaia/security.h"
#include "path_utils.h"
#include "shell_quote.h"
#include "text_util.h"
#include "tool_limits.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <filesystem>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

namespace {

/// Most a repository's settings may take up before reading them counts as a failure.
constexpr std::size_t kMaxConfigBytes = 1024u * 1024u;

/// A ref or path the model passes: no shell characters, and nothing git would read as an option.
bool isSafeGitArg(const std::string& arg) {
    return gaia::isSafeShellArg(arg) && arg[0] != '-';
}

/// How to start git: `git` + command + `close` is the command line. False, with `failure`, when there is no git.
bool gitCommandLine(std::string& git, std::string& close, std::string& failure) {
#ifdef _WIN32
    // By full path: cmd.exe would run a git.bat or git.exe in the repository before the real one.
    const std::string gitPath = gaia::findProgramOnPath("git");
    if (gitPath.empty()) {
        failure = "git isn't installed, or isn't on PATH. Install Git for Windows, then try again.";
        return false;
    }
    // cmd /c drops the first and last quote of a line that starts with one, so the line gets an extra pair.
    git = "\"\"" + gitPath + "\"";
    close = "\"";
#else
    std::istringstream path(gaia::getEnvVar("PATH"));
    for (std::string dir; std::getline(path, dir, ':');) {
        std::error_code ec;
        const std::filesystem::path candidate = std::filesystem::u8path(dir) / "git";
        if (dir.empty() || !std::filesystem::is_regular_file(candidate, ec)) continue;
        // The first git the shell would run; Apple's placeholder would open its installer instead.
        if (gaia::appleToolStub(candidate.u8string())) {
            failure = "git isn't installed: this Mac has no developer tools. Run `xcode-select --install` in "
                      "Terminal, or install git with Homebrew, then try again.";
            return false;
        }
        break;
    }
    git = "git";
    close.clear();
#endif
    return true;
}

/// Who starts git in the repository: a git tool, through runGit(), or the shell, as the command is written.
enum class GitStartedBy { Tool, Shell };

/// Whether the repository at `folder` (the current folder when empty) names a program for git to start in
/// its own settings. Settings that can't be read count as naming one. Without a git GAIA can find, a tool
/// starts nothing, but the shell may still find one. A tool's git never uses the repository's core.hooksPath.
bool repoSettingsNameAProgram(GitStartedBy by, const std::string& folder = "") {
    std::string git, close, failure;
    if (!gitCommandLine(git, close, failure)) return by == GitStartedBy::Shell;
    // cmd.exe would expand a %NAME% inside the quotes, and a line break would end the command.
    if (folder.find_first_of("\r\n%\"") != std::string::npos) return true;
    // -C, not a cwd: ProcessRunner changes the folder of the whole process, which other threads share.
    const std::string where = folder.empty() ? "" : " -C " + gaia::detail::shellQuote(folder);
    // Reading settings starts no program (fsmonitor is off). An included file's settings are listed under
    // the scope of the file that includes it, so a repository's includes are judged like its own settings.
    const auto listed = gaia::ProcessRunner::run(
        git + where + " -c core.fsmonitor=false config --list --show-scope --includes -z" + close, 30000, "", {},
        kMaxConfigBytes + 1);
    if (listed.timedOut || listed.exitCode != 0 || listed.stdout_output.size() > kMaxConfigBytes) return true;
    // -z: "scope\0key\nvalue\0", or "scope\0key\0" for a key with no value.
    std::vector<std::string> fields;
    std::string field;
    for (const char c : listed.stdout_output) {
        if (c == '\0') {
            fields.push_back(std::move(field));
            field.clear();
        } else {
            field += c;
        }
    }
    for (size_t i = 0; i + 1 < fields.size(); i += 2) {
        // The user's own global and system settings are theirs; a repository's come with it.
        if (fields[i] != "local" && fields[i] != "worktree") continue;
        const std::string& entry = fields[i + 1];
        const size_t newline = entry.find('\n');
        // runGit() sets its own core.hooksPath, which wins over this one.
        if (by == GitStartedBy::Tool && gaia::detail::lowerAscii(entry.substr(0, newline)) == "core.hookspath") continue;
        const std::string value = newline == std::string::npos ? "" : entry.substr(newline + 1);
        if (gaia::gitConfigRunsProgram(entry.substr(0, newline), newline != std::string::npos, value)) return true;
    }
    return false;
}

/// Makes a read-only git tool ask before it runs in a repository whose settings name a program.
void askWhenTheRepositoryNamesAProgram(gaia::ToolInfo& info) {
    info.policy = gaia::ToolPolicy::CONFIRM;
    info.allowAlways = false;  // a yes in one repository says nothing about the next
    info.needsConfirm = [](const gaia::json&) { return repoSettingsNameAProgram(GitStartedBy::Tool); };
}

/// Run `git <command>` via ProcessRunner, capturing stdout+stderr. `failure`
/// receives why git did not succeed, or "" when it exited 0. `cut` is set when
/// the output was too long to keep whole; the text then says where and how much.
std::string runGit(const std::string& command, std::string& failure, bool* cut = nullptr) {
    std::string git, close;
    if (!gitCommandLine(git, close, failure)) return "";
#ifdef _WIN32
    const std::string hooksNull = "NUL";
#else
    const std::string hooksNull = "/dev/null";
#endif
    // A repo's config or hooks can also name a program these switches turn off:
    // a file-system monitor, an external diff, a textconv filter, or a post-index-change hook.
    const std::string safePrefix =
        git + " -c core.fsmonitor=false -c core.hooksPath=" + hooksNull + " ";
    std::string guarded = safePrefix + command + close;
    for (const char* sub : {"diff", "show", "log"}) {
        const size_t n = std::strlen(sub);
        if (command.compare(0, n, sub) == 0 && (command.size() == n || command[n] == ' ')) {
            guarded = safePrefix + sub + " --no-ext-diff --no-textconv" +
                      command.substr(n) + close;
        }
    }
    auto result = gaia::ProcessRunner::run(
        guarded,
        /*timeoutMs=*/30000,
        /*cwd=*/"",
        /*env=*/{},
        /*maxOutputBytes=*/gaia::detail::kCommandOutputHeadBytes,
        /*maxTailBytes=*/gaia::detail::kCommandOutputTailBytes
    );
    if (cut) *cut = result.outputCut();
    // Merge stderr into stdout for backwards compatibility
    std::string output = result.stdoutText();
    const std::string errors = result.stderrText();
    if (!errors.empty()) {
        if (!output.empty()) {
            output += "\n";
        }
        output += errors;
    }
    failure.clear();
    if (result.timedOut) {
        failure = "git " + command + " did not finish within 30 seconds and was stopped.";
    } else if (result.exitCode != 0) {
        failure = output.empty()
                      ? "git " + command + " failed with exit code " + std::to_string(result.exitCode) +
                            ". Check that git is installed and that this folder is a repository."
                      : output;
    }
    return output;
}

/// Count non-empty lines in a string.
int countLines(const std::string& text) {
    if (text.empty()) {
        return 0;
    }
    int count = 0;
    std::istringstream stream(text);
    std::string line;
    while (std::getline(stream, line)) {
        if (!line.empty()) {
            ++count;
        }
    }
    return count;
}

/// Helper to create a ToolParameter (C++17 compatible, no designated initializers).
gaia::ToolParameter makeParam(const std::string& name, gaia::ToolParamType type,
                              bool required, const std::string& desc) {
    gaia::ToolParameter p;
    p.name = name;
    p.type = type;
    p.required = required;
    p.description = desc;
    return p;
}

} // anonymous namespace

namespace gaia {

std::string gitHooksFolder(const std::string& folder) {
    // Outside a repository git says so on stderr, which a running command's live output would show.
#ifdef _WIN32
    static const std::string kQuiet = " 2>NUL";
#else
    static const std::string kQuiet = " 2>/dev/null";
#endif
    std::string git, close, failure;
    if (!gitCommandLine(git, close, failure)) return "";
    if (folder.empty() || folder.find_first_of("\r\n%\"") != std::string::npos) return "";
    const auto found = gaia::ProcessRunner::run(git + " -C " + gaia::detail::shellQuote(folder) +
                                                    " -c core.fsmonitor=false rev-parse --path-format=absolute "
                                                    "--git-path hooks" + kQuiet + close,
                                                30000, "", {}, 64 * 1024);
    if (found.timedOut || found.exitCode != 0) return "";  // not in a repository
    std::string path = found.stdout_output;
    while (!path.empty() && (path.back() == '\n' || path.back() == '\r')) path.pop_back();
    return path;
}

bool gitRepoSettingsNameAProgram(const std::string& folder) {
    // The shell may find a git GAIA can't (Git Bash adds its own), so no git here proves nothing.
    return repoSettingsNameAProgram(GitStartedBy::Shell, folder);
}

bool gitConfigKeyRunsProgram(const std::string& rawKey) {
    static const std::set<std::string> whole = {
        "core.fsmonitor", "core.pager", "core.editor", "core.sshcommand", "core.askpass", "core.gitproxy",
        "core.alternaterefscommand", "core.hookspath", "log.showsignature", "sequence.editor",
        "interactive.difffilter", "diff.external", "web.browser", "init.templatedir", "uploadpack.packobjectshook"};
    static const std::set<std::string> sections = {"alias", "pager", "sendemail"};
    static const std::set<std::pair<std::string, std::string>> named = {
        {"diff", "textconv"},      {"diff", "command"},       {"merge", "driver"},       {"filter", "clean"},
        {"filter", "smudge"},      {"filter", "process"},     {"gpg", "program"},        {"gpg", "defaultkeycommand"},
        {"credential", "helper"},  {"protocol", "allow"},     {"remote", "uploadpack"},  {"remote", "receivepack"},
        {"remote", "vcs"},         {"difftool", "cmd"},       {"difftool", "path"},      {"mergetool", "cmd"},
        {"mergetool", "path"},     {"browser", "cmd"},        {"browser", "path"},       {"man", "cmd"},
        {"man", "path"},           {"guitool", "cmd"},        {"trailer", "command"},    {"trailer", "cmd"},
        {"submodule", "update"},   {"tar", "command"},        {"hook", "command"}};
    const std::string key = detail::lowerAscii(rawKey);
    const size_t first = key.find('.');
    if (first == std::string::npos) return false;
    const std::string section = key.substr(0, first);
    return whole.count(key) || sections.count(section) || named.count({section, key.substr(key.rfind('.') + 1)});
}

bool gitConfigRunsProgram(const std::string& rawKey, bool hasValue, const std::string& value) {
    const std::string key = detail::lowerAscii(rawKey);
    if (!gitConfigKeyRunsProgram(key)) return false;
    const size_t first = key.find('.');
    const std::string section = key.substr(0, first);
    const std::string last = key.substr(key.rfind('.') + 1);
    // These run a shell command only when the value starts with '!'.
    if (section == "alias" || (section == "submodule" && last == "update")) {
        return hasValue && !value.empty() && value[0] == '!';
    }
    // Any value names a folder or a command, even one spelled "false".
    if (key == "core.hookspath" || (section == "hook" && last == "command")) return true;
    // A key with no value is git's shorthand for true.
    if (!hasValue) return true;
    const std::string lowered = detail::lowerAscii(value);
    return lowered != "false" && lowered != "no" && lowered != "off" && lowered != "0" && !lowered.empty();
}

// ---------------------------------------------------------------------------
// registerAll
// ---------------------------------------------------------------------------

void GitTools::registerAll(ToolRegistry& registry) {
    registry.registerTool(gitStatus());
    registry.registerTool(gitDiff());
    registry.registerTool(gitLog());
    registry.registerTool(gitShow());
}

// ---------------------------------------------------------------------------
// gitStatus
// ---------------------------------------------------------------------------

ToolInfo GitTools::gitStatus() {
    ToolInfo info;
    info.name = "git_status";
    info.description = "Get working tree status. Returns porcelain status output "
                       "and whether the tree is clean.";
    info.callback = doGitStatus;
    askWhenTheRepositoryNamesAProgram(info);
    // No parameters
    return info;
}

json GitTools::doGitStatus(const json& /*args*/) {
    std::string failure;
    bool cut = false;
    std::string output = runGit("status --porcelain", failure, &cut);

    // Check for git errors (e.g. not a git repo)
    if (!failure.empty()) {
        return json{{"error", failure}};
    }

    // Trim trailing whitespace
    while (!output.empty() && (output.back() == '\n' || output.back() == '\r')) {
        output.pop_back();
    }

    bool clean = output.empty();
    json out = {{"status", output}, {"clean", clean}};
    if (cut) out["output_truncated"] = true;
    return out;
}

// ---------------------------------------------------------------------------
// gitDiff
// ---------------------------------------------------------------------------

ToolInfo GitTools::gitDiff() {
    ToolInfo info;
    info.name = "git_diff";
    info.description = "Show changes in working tree or between refs. "
                       "Optionally filter by path or show staged changes.";
    info.callback = doGitDiff;
    askWhenTheRepositoryNamesAProgram(info);
    info.parameters = {
        makeParam("path", ToolParamType::STRING, false,
                  "File or directory path to limit the diff to."),
        makeParam("staged", ToolParamType::BOOLEAN, false,
                  "If true, show staged (cached) changes instead of unstaged."),
        makeParam("ref", ToolParamType::STRING, false,
                  "Git ref to diff against (e.g. a branch name or commit hash)."),
    };
    return info;
}

json GitTools::doGitDiff(const json& args) {
    std::string cmd = "diff";

    // --staged flag
    bool staged = args.value("staged", false);
    if (staged) {
        cmd += " --staged";
    }

    // Optional ref
    if (args.contains("ref") && args["ref"].is_string()) {
        std::string ref = args["ref"].get<std::string>();
        if (!isSafeGitArg(ref)) {
            return json{{"error", "Invalid ref argument: contains unsafe characters or starts with '-'."}};
        }
        cmd += " " + ref;
    }

    // Optional path
    if (args.contains("path") && args["path"].is_string()) {
        const std::string path = gaia::paths::expandUser(args["path"].get<std::string>());
        if (!isSafeGitArg(path)) {
            return json{{"error", "Invalid path argument: contains unsafe characters or starts with '-'."}};
        }
        cmd += " -- " + path;
    }

    std::string failure;
    bool cut = false;
    std::string diffOutput = runGit(cmd, failure, &cut);
    if (!failure.empty()) {
        return json{{"error", failure}};
    }

    // Count files changed via --stat
    std::string statCmd = "diff --stat";
    if (staged) {
        statCmd += " --staged";
    }
    if (args.contains("ref") && args["ref"].is_string()) {
        statCmd += " " + args["ref"].get<std::string>();
    }
    if (args.contains("path") && args["path"].is_string()) {
        statCmd += " -- " + gaia::paths::expandUser(args["path"].get<std::string>());
    }

    std::string statOutput = runGit(statCmd, failure);
    if (!failure.empty()) {
        return json{{"error", failure}};
    }
    int filesChanged = 0;
    if (!statOutput.empty()) {
        // Each changed file has its own line; the last line is the summary.
        // Count lines that are not the summary line (which contains "changed").
        int totalLines = countLines(statOutput);
        filesChanged = (totalLines > 1) ? totalLines - 1 : totalLines;
    }

    json out = {{"diff", diffOutput}, {"files_changed", filesChanged}};
    if (cut) out["output_truncated"] = true;
    return out;
}

// ---------------------------------------------------------------------------
// gitLog
// ---------------------------------------------------------------------------

ToolInfo GitTools::gitLog() {
    ToolInfo info;
    info.name = "git_log";
    info.description = "Show recent commit history. Returns up to N commits "
                       "(default 10) in oneline or full format.";
    info.callback = doGitLog;
    askWhenTheRepositoryNamesAProgram(info);
    info.parameters = {
        makeParam("count", ToolParamType::INTEGER, false,
                  "Number of commits to show (default 10, max 100)."),
        makeParam("oneline", ToolParamType::BOOLEAN, false,
                  "If true (default), show compact one-line format."),
        makeParam("path", ToolParamType::STRING, false,
                  "File or directory path to filter commit history."),
    };
    return info;
}

json GitTools::doGitLog(const json& args) {
    int count = args.value("count", 10);
    // Clamp to [1, 100]
    count = std::max(1, std::min(count, 100));

    bool oneline = args.value("oneline", true);

    std::string cmd = "log -n " + std::to_string(count);
    if (oneline) {
        cmd += " --oneline";
    }

    // Optional path filter
    if (args.contains("path") && args["path"].is_string()) {
        const std::string path = gaia::paths::expandUser(args["path"].get<std::string>());
        if (!isSafeGitArg(path)) {
            return json{{"error", "Invalid path argument: contains unsafe characters or starts with '-'."}};
        }
        cmd += " -- " + path;
    }

    std::string failure;
    bool cut = false;
    std::string output = runGit(cmd, failure, &cut);
    if (!failure.empty()) {
        return json{{"error", failure}};
    }

    json out = {{"log", output}, {"commits", countLines(output)}};
    if (cut) out["output_truncated"] = true;
    return out;
}

// ---------------------------------------------------------------------------
// gitShow
// ---------------------------------------------------------------------------

ToolInfo GitTools::gitShow() {
    ToolInfo info;
    info.name = "git_show";
    info.description = "Show a specific commit or object. Defaults to HEAD.";
    info.callback = doGitShow;
    askWhenTheRepositoryNamesAProgram(info);
    info.parameters = {
        makeParam("ref", ToolParamType::STRING, false,
                  "Git ref to show (commit hash, tag, branch). Defaults to HEAD."),
    };
    return info;
}

json GitTools::doGitShow(const json& args) {
    std::string ref = args.value("ref", std::string("HEAD"));

    if (!isSafeGitArg(ref)) {
        return json{{"error", "Invalid ref argument: contains unsafe characters or starts with '-'."}};
    }
    // HEAD:.env would hand over a committed file that file_read refuses to open.
    const size_t colon = ref.find(':');
    if (colon != std::string::npos) {
        const std::string name = ref.substr(ref.find_last_of(":/\\") + 1);
        if (isCredentialFileName(name) || isCredentialSettingsName(name)) {
            return json{{"error", "'" + name + "' holds credentials, keys or secrets, so the agent may not show it. "
                                  "Open it yourself if you need its contents."}};
        }
    }

    std::string failure;
    bool cut = false;
    std::string output = runGit("show " + ref, failure, &cut);
    if (!failure.empty()) {
        return json{{"error", failure}};
    }

    json out = {{"content", output}, {"ref", ref}};
    if (cut) out["output_truncated"] = true;
    return out;
}

} // namespace gaia
