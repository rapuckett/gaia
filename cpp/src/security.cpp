// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

#include "gaia/security.h"
#include "gaia/json_utils.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <set>
#include <sstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

#include "gaia/clean_console.h"
#include "gaia/process.h"
#include "gaia/secrets.h"
#include "long_option.h"
#include "text_util.h"
#include "path_utils.h"
#include "shell_words.h"

#ifdef _WIN32
#   include <windows.h>
#   include <direct.h>
#   include "win_utf8.h"
#else
#   include <cerrno>
#   include <climits>
#   include <cstdlib>
#   include <fcntl.h>
#   include <sys/stat.h>
#   include <unistd.h>
#endif

#include <nlohmann/json.hpp>

namespace gaia {

using json = nlohmann::json;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

namespace {

/// Create all missing directories along the given path.
void mkdirp(const std::string& path) {
#ifdef _WIN32
    // Folders and user names are UTF-8 here, so create them through the wide API.
    const std::wstring wide = detail::widen(path);
    for (size_t i = 0; i < wide.size(); ++i) {
        if ((wide[i] == L'\\' || wide[i] == L'/') && i > 0) {
            ::CreateDirectoryW(wide.substr(0, i).c_str(), nullptr);
        }
    }
    ::CreateDirectoryW(wide.c_str(), nullptr);
#else
    for (size_t i = 1; i < path.size(); ++i) {
        if (path[i] == '/') {
            std::string sub = path.substr(0, i);
            ::mkdir(sub.c_str(), 0755);
        }
    }
    ::mkdir(path.c_str(), 0755);
#endif
}

std::string canonicalize(const std::string& path) {
#ifdef _WIN32
    const std::wstring wide = detail::widen(path);
    wchar_t buf[MAX_PATH];
    if (::GetFullPathNameW(wide.c_str(), MAX_PATH, buf, nullptr) == 0) {
        return "";
    }
    // Require existence to match realpath() semantics on POSIX.
    if (::GetFileAttributesW(buf) == INVALID_FILE_ATTRIBUTES) {
        return "";
    }
    return detail::narrow(buf);
#else
    char buf[PATH_MAX];
    if (::realpath(path.c_str(), buf) == nullptr) {
        return "";
    }
    return std::string(buf);
#endif
}

} // anonymous namespace

// ---------------------------------------------------------------------------
// validatePath
// ---------------------------------------------------------------------------

bool validatePath(const std::string& basePath, const std::string& requestedPath) {
    if (basePath.empty() || requestedPath.empty()) {
        return false;
    }

    std::string base = canonicalize(basePath);
    std::string req  = canonicalize(requestedPath);

    if (base.empty() || req.empty()) {
        return false;
    }

#ifdef _WIN32
    // GetFullPathNameA returns backslashes; normalize to forward slash so the
    // prefix comparison below works regardless of which separator appears.
    std::replace(base.begin(), base.end(), '\\', '/');
    std::replace(req.begin(),  req.end(),  '\\', '/');
#endif

    // Ensure base ends with separator for prefix comparison
    if (base.back() != '/') {
        base += '/';
    }

    return req.substr(0, base.size()) == base || req == base.substr(0, base.size() - 1);
}

// ---------------------------------------------------------------------------
// isSafeShellArg
// ---------------------------------------------------------------------------

bool isSafeShellArg(const std::string& arg) {
    if (arg.empty()) {
        return false;
    }
    // Reject characters with special meaning in POSIX or Windows shells.
    // Backslash is intentionally excluded: it is a path separator on Windows
    // and must be accepted for paths like "C:\Users\foo". Callers that target
    // POSIX shells exclusively should add their own backslash check.
    static const std::string kUnsafe = " \t\n\r;|&<>$`\"'!{}()[]~*?#^%=";
    return arg.find_first_of(kUnsafe) == std::string::npos;
}

// ---------------------------------------------------------------------------
// makeStdinConfirmCallback
// ---------------------------------------------------------------------------

ToolConfirmResult promptStdinConfirm(const std::string& toolName, bool allowAlways) {
    std::cerr << "\n"
              << "  \"" << toolName << "\" requires confirmation. Allow this tool to run?\n"
              << color::CYAN
              << "  ============================================\n"
              << color::RESET
              << color::YELLOW << "  [1] " << color::RESET << color::WHITE << "Allow once\n" << color::RESET;
    if (allowAlways) {
        std::cerr << color::YELLOW << "  [2] " << color::RESET << color::WHITE << "Always allow\n" << color::RESET
                  << color::YELLOW << "  [3] " << color::RESET << color::WHITE << "Deny\n" << color::RESET;
    } else {
        std::cerr << color::YELLOW << "  [2] " << color::RESET << color::WHITE << "Deny\n" << color::RESET;
    }
    std::cerr << color::CYAN
              << "  ============================================\n"
              << color::RESET
              << "  Choice: " << std::flush;

    std::string input;
    if (!std::getline(std::cin, input)) return ToolConfirmResult::UNATTENDED;
    if (input == "1" || input == "o" || input == "O") return ToolConfirmResult::ALLOW_ONCE;
    if (allowAlways && (input == "2" || input == "a" || input == "A")) return ToolConfirmResult::ALWAYS_ALLOW;
    return ToolConfirmResult::DENY;
}

ToolConfirmCallback makeStdinConfirmCallback() {
    return [](const std::string& toolName, const json& /*args*/) -> ToolConfirmResult {
        return promptStdinConfirm(toolName, true);
    };
}

// ---------------------------------------------------------------------------
// AllowedToolsStore
// ---------------------------------------------------------------------------

std::string gaiaHome() { return paths::gaiaHome(); }

// ---------------------------------------------------------------------------
// Owner-only data (Linux and macOS; Windows profiles are private already)
// ---------------------------------------------------------------------------

namespace {
#ifndef _WIN32
[[noreturn]] void failPrivate(const std::string& path, int err) {
    throw std::runtime_error("Could not make " + path + " private to your account: " + std::strerror(err) +
                             ". Run `chmod -R go-rwx " + path + "` and try again.");
}

// Clears the group and other bits; a link is left alone, never followed.
void dropGroupAndOther(const std::string& path) {
    struct stat st {};
    if (::lstat(path.c_str(), &st) != 0) {
        if (errno == ENOENT) return;
        failPrivate(path, errno);
    }
    if (S_ISLNK(st.st_mode) || (st.st_mode & 077) == 0) return;
    if (::chmod(path.c_str(), st.st_mode & 07700) != 0) failPrivate(path, errno);
}

void tightenTree(const std::string& root) {
    namespace fs = std::filesystem;
    struct stat st {};
    if (::lstat(root.c_str(), &st) != 0 || S_ISLNK(st.st_mode)) return;
    dropGroupAndOther(root);
    if (!S_ISDIR(st.st_mode)) return;
    std::error_code ec;
    for (auto it = fs::recursive_directory_iterator(fs::u8path(root), ec);
         !ec && it != fs::recursive_directory_iterator(); it.increment(ec)) {
        dropGroupAndOther(it->path().u8string());
    }
}
#endif
}  // namespace

void makePrivateDir(const std::string& dir) {
    namespace fs = std::filesystem;
    std::error_code ec;
    fs::create_directories(fs::u8path(dir), ec);
    if (ec && !fs::is_directory(fs::u8path(dir))) {
        throw std::runtime_error("Could not create " + dir + ": " + ec.message());
    }
#ifndef _WIN32
    dropGroupAndOther(dir);
#endif
}

void makePrivateFile(const std::string& path) {
#ifndef _WIN32
    const int fd = ::open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd >= 0) {
        ::close(fd);
        return;
    }
    if (errno != EEXIST) failPrivate(path, errno);
    dropGroupAndOther(path);
#else
    (void)path;
#endif
}

std::vector<std::string> hardenGaiaHome() {
    std::vector<std::string> homes;
#ifndef _WIN32
    for (const std::string& home : {paths::gaiaHome(), paths::defaultGaiaHome()}) {
        if (home.empty() || std::find(homes.begin(), homes.end(), home) != homes.end()) continue;
        struct stat st {};
        if (::lstat(home.c_str(), &st) != 0 || !S_ISDIR(st.st_mode) || st.st_uid != ::getuid()) continue;
        homes.push_back(home);
        dropGroupAndOther(home);
        for (const char* name : {"chat", "documents", "sessions", "logs", "memory.db", "memory.db-wal",
                                 "memory.db-shm", "gaia.log"}) {
            tightenTree((std::filesystem::u8path(home) / name).u8string());
        }
    }
#endif
    return homes;
}

std::optional<std::vector<std::string>> envAllowedPaths() {
    namespace fs = std::filesystem;
    std::string value;
    if (!readEnvVar("GAIA_ALLOWED_PATHS", value)) return std::nullopt;
#ifdef _WIN32
    const char sepChar = ';';
    const char* sepName = ";";
#else
    const char sepChar = ':';
    const char* sepName = ":";
#endif
    std::vector<std::string> roots, problems;
    size_t start = 0;
    for (int position = 1;; ++position) {
        const size_t end = value.find(sepChar, start);
        auto entry = value.substr(start, end == value.npos ? value.npos : end - start);
        while (!entry.empty() && (entry.back() == ' ' || entry.back() == '\t')) entry.pop_back();
        while (!entry.empty() && (entry.front() == ' ' || entry.front() == '\t')) entry.erase(0, 1);
        const fs::path p = fs::u8path(entry);
        std::error_code ec;
        if (entry.empty()) {
            problems.push_back("entry " + std::to_string(position) + " is empty");
        } else if (!p.is_absolute()) {
            problems.push_back("'" + p.u8string() + "' is not an absolute path");
        } else if (!fs::exists(p, ec) || ec) {
            problems.push_back("'" + p.u8string() + "' does not exist");
        } else {
            const fs::path real = fs::weakly_canonical(p, ec);
            if (ec) problems.push_back("'" + p.u8string() + "' cannot be resolved: " + ec.message());
            else roots.push_back(real.u8string());
        }
        if (end == value.npos) break;
        start = end + 1;
    }
    if (!problems.empty()) {
        std::string why;
        for (const auto& p : problems) why += (why.empty() ? "" : "; ") + p;
        throw std::invalid_argument("GAIA_ALLOWED_PATHS cannot be used: " + why +
                                    ". Set it to existing absolute folders separated by '" + sepName +
                                    "', or unset it to use the agent's default scope. See "
                                    "https://amd-gaia.ai/docs/reference/cli#narrowing-file-access");
    }
    return roots;
}

std::string AllowedToolsStore::defaultConfigDir() {
#ifdef _WIN32
    const char* name = "USERPROFILE";
    const char* sep = "\\";
#else
    const char* name = "HOME";
    const char* sep = "/";
#endif
    const std::string home = gaiaHome();
    if (home.empty()) {
        // A shared folder such as /tmp would let another account pre-approve tools.
        throw std::runtime_error(std::string("Neither GAIA_HOME nor ") + name +
                                 " is set, so there is no private folder for saved tool approvals. Set " + name +
                                 " to your home folder, or pass a folder to AllowedToolsStore.");
    }
    return home + sep + "security";
}

AllowedToolsStore::AllowedToolsStore()
    : AllowedToolsStore(defaultConfigDir()) {}

AllowedToolsStore::AllowedToolsStore(const std::string& dir) {
    if (dir.empty()) return;  // memory only: nothing loaded or saved
    mkdirp(dir);
#ifdef _WIN32
    filePath_ = dir + "\\allowed_tools.json";
#else
    filePath_ = dir + "/allowed_tools.json";
#endif
    load();
}

bool AllowedToolsStore::isAlwaysAllowed(const std::string& toolName) const {
    std::lock_guard<std::mutex> lock(mu_);
    return allowed_.count(toolName) > 0;
}

void AllowedToolsStore::addAlwaysAllowed(const std::string& toolName) {
    std::lock_guard<std::mutex> lock(mu_);
    allowed_.insert(toolName);
    save();
}

void AllowedToolsStore::removeAlwaysAllowed(const std::string& toolName) {
    std::lock_guard<std::mutex> lock(mu_);
    allowed_.erase(toolName);
    save();
}

void AllowedToolsStore::clearAll() {
    std::lock_guard<std::mutex> lock(mu_);
    allowed_.clear();
    save();
}

std::vector<std::string> AllowedToolsStore::allAllowed() const {
    std::lock_guard<std::mutex> lock(mu_);
    return std::vector<std::string>(allowed_.begin(), allowed_.end());
}

void AllowedToolsStore::load() {
    if (filePath_.empty()) return;
    std::ifstream f(std::filesystem::u8path(filePath_));
    if (!f.is_open()) {
        return; // File doesn't exist yet — start empty
    }
    try {
        json j = parseBoundedJson(f);
        if (j.contains("allowed_tools") && j["allowed_tools"].is_array()) {
            for (const auto& item : j["allowed_tools"]) {
                if (item.is_string()) {
                    allowed_.insert(item.get<std::string>());
                }
            }
        }
    } catch (const std::exception& e) {
        // An unreadable file means no "always" answers; say so rather than hide it.
        std::cerr << "[gaia] warning: ignoring unreadable " << filePath_ << ": " << e.what() << "\n";
        allowed_.clear();
    }
}

void AllowedToolsStore::save() const {
    if (filePath_.empty()) return;
    json j;
    j["version"] = 1;
    j["allowed_tools"] = json::array();
    for (const auto& name : allowed_) {
        j["allowed_tools"].push_back(name);
    }
    // Write beside the file and rename, so a crash never leaves half a list.
    const std::string tmp = filePath_ + ".tmp";
    try {
        makePrivateFile(tmp);
    } catch (const std::exception& e) {
        std::cerr << "[gaia] warning: could not write allowed_tools store: " << e.what() << "\n";
        return;
    }
    {
        std::ofstream f(std::filesystem::u8path(tmp), std::ios::trunc);
        f << j.dump(2) << "\n";
        if (!f.flush()) {
            std::cerr << "[gaia] warning: could not write allowed_tools store: " << tmp << "\n";
            return;
        }
    }
    std::error_code ec;
    std::filesystem::rename(std::filesystem::u8path(tmp), std::filesystem::u8path(filePath_), ec);
    if (ec) {
        std::cerr << "[gaia] warning: could not replace " << filePath_ << ": " << ec.message() << "\n";
        std::filesystem::remove(std::filesystem::u8path(tmp), ec);
    }
}

using detail::lowerAscii;
using detail::programName;

bool splitShellCommand(const std::string& line, bool posixShell, std::vector<std::vector<std::string>>& segments) {
    segments.assign(1, {});
    std::string word;
    bool inWord = false;
    char quote = 0;
    // cmd.exe's cd and chdir, after an optional /d, take the rest of their command as one path, spaces and all.
    const auto cdRest = [&] {
        const auto& seg = segments.back();
        if (posixShell || seg.empty() || seg.size() > 2) return false;
        const std::string program = lowerAscii(seg[0]);
        if (program != "cd" && program != "chdir") return false;
        return seg.size() == 1 ? lowerAscii(word) != "/d" : lowerAscii(seg[1]) == "/d";
    };
    // cmd.exe also splits words at , ; = and the other blanks below.
    static const std::string kCmdBlanks = " \t\v\f,;=";
    auto endWord = [&] {
        if (inWord && cdRest()) {
            word.erase(word.find_last_not_of(" \t") + 1);
            // Where cmd's cd stops at a , ; or = is not settled, so such a folder is never proven.
            if (word.find_first_of(",;=") != std::string::npos) return false;
        }
        if (inWord) segments.back().push_back(word);
        word.clear();
        inWord = false;
        return true;
    };
    for (size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        if (c == '`' || c == '$' || c == '%' || c == '^' || c == '!' || c == '\n' || c == '\r') return false;
        // cmd.exe reads some control and non-ASCII characters as blanks; only plain ASCII words are proven.
        const unsigned char u = static_cast<unsigned char>(c);
        if (!posixShell && (u >= 0x7f || (u < 0x20 && c != '\t'))) return false;
        // bash removes a backslash outside quotes, and inside "..." before these; cmd.exe keeps it.
        if (posixShell && c == '\\' && quote != '\'') {
            static const std::string kEscapedInDouble = "$`\"\\\n";
            if (!quote || i + 1 == line.size() || kEscapedInDouble.find(line[i + 1]) != std::string::npos) return false;
        }
        if (quote) {
            if (c == quote) quote = 0;
            else word += c;
            continue;
        }
        // cmd.exe has one quote character; ' is an ordinary letter there.
        if (c == '"' || (posixShell && c == '\'')) {
            // A quoted program name is resolved differently by each shell.
            if (segments.back().empty()) return false;
            quote = c;
            inWord = true;
            continue;
        }
        if (c == ' ' || c == '\t' || (!posixShell && kCmdBlanks.find(c) != std::string::npos)) {
            if (inWord && cdRest()) {
                word += c;
                continue;
            }
            if (!endWord()) return false;
            continue;
        }
        const bool dbl = i + 1 < line.size() && line[i + 1] == c;
        if (c == ';' || c == '|' || (c == '&' && dbl)) {
            if (!endWord()) return false;
            if (segments.back().empty()) return false;  // `ls ||`, `; ls`
            segments.emplace_back();
            if (dbl) ++i;
            continue;
        }
        if (c == '&' || c == '>' || c == '<' || c == '(' || c == ')' || c == '{' || c == '}') return false;
        // bash drops the rest of the line after a word that starts with #, so its words aren't what runs.
        if (posixShell && c == '#' && !inWord) return false;
        word += c;
        inWord = true;
    }
    if (quote) return false;
    if (!endWord()) return false;
    return !segments.back().empty();
}

// Throwing away output or merging stderr writes nothing. Each shell has its
// own null device; the other shell's name would be a real file, except that a
// ShellSession sends nul to /dev/null before Git Bash runs the command.
std::string dropQuietRedirects(const std::string& command, bool posixShell) {
#ifdef _WIN32
    std::string cmd = " " + (posixShell ? rewriteCmdNullRedirects(command) : command) + " ";
#else
    std::string cmd = " " + command + " ";
#endif
    if (!posixShell) {
        for (const char* q : {" 2>nul ", " >nul ", " 2>&1 "}) {
            for (size_t at; (at = cmd.find(q)) != std::string::npos;) cmd.replace(at, std::strlen(q), " ");
        }
        return cmd;
    }
    std::string out;
    char quote = 0;
    for (size_t i = 0; i < cmd.size(); ++i) {
        const char c = cmd[i];
        if (!quote && i > 0 && (cmd[i - 1] == ' ' || cmd[i - 1] == '\t')) {
            size_t len = 0;
            for (const std::string q : {"2>/dev/null", ">/dev/null", "2>&1"}) {
                if (cmd.compare(i, q.size(), q) == 0) len = q.size();
            }
            // A blank or a separator ends the word; after anything else it names another file.
            if (len && std::string(" \t;|&").find(cmd[i + len]) != std::string::npos) {
                i += len - 1;
                continue;
            }
        }
        if (quote) {
            if (c == quote) quote = 0;
        } else if (c == '"' || c == '\'') {
            quote = c;
        }
        out += c;
    }
    return out;
}

std::string echoedExitStatusAsNumber(const std::string& command) {
    std::string out, program;
    char quote = 0;
    bool inProgram = true;  // still reading the first word of this command
    for (size_t i = 0; i < command.size(); ++i) {
        const char c = command[i];
        if (c == '$' && quote != '\'' && !inProgram && program == "echo" && i + 1 < command.size() &&
            command[i + 1] == '?' && command[i - 1] != '\\' && command[i - 1] != '$') {
            out += '0';
            ++i;
            continue;
        }
        out += c;
        if (quote) {
            if (c == quote) quote = 0;
        } else if (c == ';' || c == '|' || c == '&') {
            program.clear();
            inProgram = true;
            continue;
        } else if (c == '"' || c == '\'') {
            quote = c;
        }
        if (!inProgram) continue;
        if (!quote && (c == ' ' || c == '\t')) inProgram = program.empty();
        else program += c;
    }
    return out;
}

namespace {
bool onlyFrom(const std::string& text, size_t from, const char* allowed) {
    return text.find_first_not_of(allowed, from) == std::string::npos;
}

// sort, uniq and sed can write a file or run a program, so each runs only in a form known not to.
// `argv` holds the words as bash passes them on, wildcards still unfilled.
bool cannotWrite(const std::vector<std::string>& argv) {
    const std::string& program = argv[0];
    if (program == "uniq") {
        // Its second file is the one it writes, so it takes none here.
        static const std::set<std::string> longFlags = {"--count", "--repeated", "--unique", "--ignore-case"};
        return std::all_of(argv.begin() + 1, argv.end(), [](const std::string& w) {
            if (w.size() < 2 || w[0] != '-') return false;
            const bool counted = w.size() > 2 && std::strchr("fsw", w[1]) && onlyFrom(w, 2, "0123456789");
            return counted || onlyFrom(w, 1, "cduDiz") || longFlags.count(w) != 0;
        });
    }
    const auto isFile = [](const std::string& w) {
        // bash fills a wildcard in with names such as -oout, which the program takes for a flag.
        return !w.empty() && w[0] != '-' && w.find_first_of("*?[") == std::string::npos;
    };
    if (program == "sed") {
        if (argv.size() < 3 || argv[1] != "-n") return false;
        // N or N,M and p, nothing else.
        const std::string& script = argv[2];
        const size_t comma = script.find(',');
        const auto number = [](const std::string& n) { return !n.empty() && onlyFrom(n, 0, "0123456789"); };
        if (script.empty() || script.back() != 'p') return false;
        const std::string lines = script.substr(0, script.size() - 1);
        if (!(comma == std::string::npos ? number(lines)
                                         : number(lines.substr(0, comma)) && number(lines.substr(comma + 1)))) {
            return false;
        }
        return std::all_of(argv.begin() + 3, argv.end(), isFile);
    }
    // sort: ordering flags only. -o writes, -T picks where it writes, --compress-program runs a program.
    static const std::set<std::string> longFlags = {"--reverse", "--numeric-sort", "--unique", "--ignore-case",
                                                    "--human-numeric-sort", "--version-sort", "--stable"};
    return std::all_of(argv.begin() + 1, argv.end(), [&](const std::string& w) {
        if (w.empty() || w[0] != '-') {
#ifdef _WIN32
            // Windows' own sort takes /o for its output file.
            if (!w.empty() && w[0] == '/') return false;
#endif
            return isFile(w);
        }
        if (longFlags.count(w)) return true;
        const size_t value = w.find_first_not_of("bdfghiMnRruVzsc", 1);
        if (value == std::string::npos) return w.size() > 1;
        // What follows -t or -k in its word is the value; a value in the next word is judged like any other word.
        return w[value] == 't' || (w[value] == 'k' && onlyFrom(w, value + 1, "0123456789.,bdfghiMnRrV"));
    });
}

// True when a folder or file name in `word` starts with a dot, `.` itself aside. A name after a
// backslash counts where the program takes a backslash as a folder break (`backslashBreaks`),
// and on Windows, where an escaped dot in a pattern (grep "v1\.2") looks the same, once the
// folder or file it names exists under `cwd`, as written or with ~ expanded.
bool namesDotPath(const std::string& word, bool backslashBreaks, const std::filesystem::path& cwd) {
    namespace fs = std::filesystem;
    bool afterBackslash = false;
    for (size_t from = 0; from < word.size();) {
        const size_t stop = (std::min)(word.find_first_of("/\\", from), word.size());
        if (word[from] == '.' && stop - from > 1) {
            if (!afterBackslash) return true;
#ifdef _WIN32
            if (backslashBreaks) return true;
            const std::string prefix = paths::fromShellPath(word.substr(0, stop));
            for (const std::string& spelled : {prefix, paths::expandUser(prefix)}) {
                std::error_code ec;
                fs::path named = fs::u8path(spelled);
                if (named.is_relative()) named = cwd / named;
                if (fs::exists(named, ec)) return true;
            }
#else
            (void)cwd;
            if (backslashBreaks) return true;
#endif
        }
        afterBackslash = stop < word.size() && word[stop] == '\\';
        from = stop + 1;
    }
    return false;
}

// The file an option word names inside itself (`--file=X`, grep's `-fX` or `-ifX`), or "".
std::string attachedFile(const std::string& program, const std::string& word) {
    if (word.rfind("--file=", 0) == 0) return word.substr(7);
    if (program != "grep" || word.size() < 3 || word[0] != '-' || word[1] == '-') return "";
    for (size_t i = 1; i + 1 < word.size(); ++i) {
        if (word[i] == 'f') return word.substr(i + 1);
        // The rest of the word is this option's value, not more flags.
        if (std::string("eABCmdD").find(word[i]) != std::string::npos) return "";
    }
    return "";
}
}  // namespace

bool isReadOnlyShellCommand(const std::string& command, bool posixShell, const std::string& cwd) {
    if (command.find_first_not_of(" \t") == std::string::npos) return false;
    // An empty base leaves a relative name to the process's own folder.
    const std::filesystem::path base =
        cwd.empty() ? std::filesystem::path() : std::filesystem::u8path(paths::fromShellPath(cwd));
    // After a cd the shell no longer stands in `base`, so what a backslash name reaches is unknown.
    bool moved = false;
    std::string cmd = dropQuietRedirects(command, posixShell);
    if (posixShell) cmd = echoedExitStatusAsNumber(cmd);
    std::vector<std::vector<std::string>> segments;
    if (!splitShellCommand(cmd, posixShell, segments)) return false;
    // bash expands an unquoted * ? or [ into folder entries, so a file named
    // -delete becomes a find action after this check has run.
    bool unquotedGlob = false;
    if (posixShell) {
        char q = 0;
        for (const char c : cmd) {
            if (q) {
                if (c == q) q = 0;
            } else if (c == '"' || c == '\'') {
                q = c;
            } else if (c == '*' || c == '?' || c == '[') {
                unquotedGlob = true;
                break;
            }
        }
    }
    // Only programs with no flag that writes, deletes or runs code, or the forms of
    // one cannotWrite() allows. Under cmd.exe only built-ins: cmd runs a find.bat in
    // the current folder before the real find.
    static const std::set<std::string> posixReaders = {
        "ls", "dir", "cat", "head", "tail", "wc", "find", "grep", "pwd", "echo", "cd",
        "which", "whoami", "hostname", "uname", "stat", "du", "df", "basename", "dirname", "realpath",
        "sort", "uniq", "sed"};
    static const std::set<std::string> cmdReaders = {"dir", "type", "cd", "echo"};
    const auto& readers = posixShell ? posixReaders : cmdReaders;
    for (const auto& argv : segments) {
        // cmd.exe ignores case; bash runs a different program for LS.
        const std::string program = posixShell ? argv[0] : lowerAscii(argv[0]);
        if (!readers.count(program)) return false;
        if ((program == "sort" || program == "uniq" || program == "sed") && !cannotWrite(argv)) return false;
#ifdef _WIN32
        const bool backslashBreaks = !posixShell || moved;
#else
        const bool backslashBreaks = !posixShell;
#endif
        if (program == "cd" || program == "chdir" || program == "pushd") moved = true;
        for (size_t i = 1; i < argv.size(); ++i) {
            const std::string& a = argv[i];
            if (a.empty()) continue;
            // \\host\share and //host/share read from the network.
            if (a.rfind("//", 0) == 0 || a.rfind("\\\\", 0) == 0) return false;
            // A `..` step can climb out of the chat's folders, which the folder check doesn't follow.
            for (size_t dots = a.find(".."); dots != std::string::npos; dots = a.find("..", dots + 1)) {
                const size_t next = dots + 2;
                if (next == a.size() || a[next] == '/' || a[next] == '\\') return false;
                // cmd.exe also ends an argument at a comma, a semicolon, an equals sign or any blank.
                if (!posixShell && std::string(" \t\v\f,;=").find(a[next]) != std::string::npos) return false;
            }
            // cmd.exe finds \x (and /x/y) on the current drive's root and D:x in drive D's own current folder.
            if (!posixShell && program != "echo") {
                for (size_t from = 0; from <= a.size();) {
                    const size_t stop = (std::min)(a.find_first_of(",;=", from), a.size());
                    const std::string piece = a.substr(from, stop - from);
                    from = stop + 1;
                    // type a,b prints both, and only the last name is looked at below.
                    if (stop < a.size()) return false;
                    if (piece.empty()) continue;
                    if (piece[0] == '\\') return false;
                    if (piece[0] == '/' && piece.find_first_of("/\\", 1) != std::string::npos) return false;
                    const bool drive = piece.size() >= 2 && std::isalpha(static_cast<unsigned char>(piece[0])) &&
                                       piece[1] == ':';
                    if (drive && (piece.size() == 2 || (piece[2] != '\\' && piece[2] != '/'))) return false;
                }
            }
            // file_read refuses a key or .env file; reading one through the shell at least asks.
            if (a[0] != '-' && isCredentialFileName(a.substr(a.find_last_of("/\\") + 1))) return false;
            // No list keeps up with dot-files (.env.staging, .git-credentials), so naming one asks.
            if (a[0] != '-' && namesDotPath(a, backslashBreaks, base)) return false;
            const std::string attached = attachedFile(program, a);
            if (!attached.empty() && namesDotPath(attached, backslashBreaks, base)) return false;
            // hostname with a name sets it.
            if (program == "hostname" && a[0] != '-') return false;
            if (program != "find") continue;
            if (unquotedGlob) return false;
            for (const char* bad : {"-exec", "-ok", "-delete", "-fprint", "-fls"}) {
                if (a.rfind(bad, 0) == 0) return false;
            }
        }
    }
    return true;
}

namespace detail {
ShellText withoutCommentsAndHereDocs(const std::string& command, bool asText) {
    struct Pending {
        std::string marker;
        bool tabs, expands;
        HereDoc doc;
    };
    // Code: 'c' the line, '(' a substitution or subshell. Text: 't' the here-document, '"', '{' for ${...}.
    struct Open {
        char kind;
        int nested = 0;
        bool grouped = false, substitution = false, arithmetic = false;
        size_t from = 0;
        std::vector<Pending> pending;
    };
    ShellText out;
    std::vector<Open> open(1);
    open[0].kind = asText ? 't' : 'c';
    const size_t size = command.size();
    const auto next = [&](size_t i) { return i + 1 < size ? command[i + 1] : '\0'; };
    const auto push = [&](char kind) -> Open& {
        Open inner;
        inner.kind = kind;
        inner.nested = open.back().nested;
        inner.grouped = open.back().grouped;
        inner.from = out.code.size();
        open.push_back(inner);
        return open.back();
    };
    const auto pop = [&] {
        out.sure = out.sure && open.back().pending.empty();
        open.pop_back();
    };
    const auto isOneOf = [](char c, const std::string& set) { return set.find(c) != std::string::npos; };
    const auto isPlain = [&](char c) { return std::isalnum(static_cast<unsigned char>(c)) || isOneOf(c, "_-./"); };
    // Text is only dropped in the forms every shell reads alike: anywhere else `sure` is false.
    const auto startsComment = [&] {
        const std::string& code = out.code;
        if (code.empty()) return true;
        bool escaped = false;
        for (size_t k = code.size() - 1; k > 0 && code[k - 1] == '\\'; --k) escaped = !escaped;
        const char before = code.back();
        if (escaped || isPlain(before) || isOneOf(before, ":=,@%+~?*$\"'")) return false;
        const bool redirected = code.size() > 1 && isOneOf(code[code.size() - 2], "<>");
        if (!isOneOf(before, " \t\n;&|") || redirected) {
            out.sure = false;
            return false;
        }
        return true;
    };
    const auto startsHereDoc = [&] {
        const size_t word = out.code.find_last_of(" \t\n;&|()<>\"'`") + 1;
        return out.code.find('[') == std::string::npos &&
               std::all_of(out.code.begin() + static_cast<std::ptrdiff_t>(word), out.code.end(), isPlain);
    };
    bool dollar = false;  // the last character was a `$` that still counts
    for (size_t i = 0; i < size; ++i) {
        Open& top = open.back();
        const char c = command[i];
        const bool afterDollar = dollar;
        dollar = false;
        if (c == '\\') {
            if (next(i) == '\n') {
                ++i;
                // An operator may go on in the next line.
                if (!out.code.empty() && !isPlain(out.code.back()) && !isOneOf(out.code.back(), " \t\n:=,@%+~;|&)}\"'")) out.sure = false;
                continue;
            }
            out.code += c;
            if (i + 1 < size) out.code += command[++i];
            continue;
        }
        if (c == '$') {
            out.code += c;
            // `$$` is a value of its own, and `$[` old arithmetic.
            if ((afterDollar && isOneOf(next(i), "'\"{([")) || next(i) == '[') out.sure = false;
            if (!afterDollar && next(i) == '{') {
                out.code += command[++i];
                // bash 5.3 runs `${ command; }`.
                const char name = next(i);
                if (!std::isalnum(static_cast<unsigned char>(name)) && !isOneOf(name, "_#!@*?$-")) out.sure = false;
                push('{').grouped = true;
            } else {
                dollar = !afterDollar;
            }
            continue;
        }
        if (c == '`') {
            size_t end = i + 1;
            while (end < size && command[end] != '`') end += command[end] == '\\' ? 2 : 1;
            if (end >= size) {
                out.sure = false;
                out.code += command.substr(i);
                break;
            }
            const std::string body = command.substr(i + 1, end - i - 1);
            const ShellText inner = withoutCommentsAndHereDocs(body);
            const bool plain = inner.sure && inner.docs.empty() && body.find('\\') == std::string::npos;
            out.sure = out.sure && plain;
            out.code += "`" + (plain ? inner.code : body) + "`";
            i = end;
            continue;
        }
        if (top.kind != 'c' && top.kind != '(') {
            out.code += c;
            if (c == '(' && afterDollar) {
                Open& inner = push('(');
                ++inner.nested;
                inner.substitution = true;
                inner.arithmetic = next(i) == '(';
            } else if (c == '"' && top.kind == '"') {
                pop();
            } else if (c == '"' && top.kind == '{') {
                push('"');
            } else if (c == '}' && top.kind == '{') {
                pop();
            } else if (c == '\'' && top.kind == '{') {
                out.sure = false;
            }
            continue;
        }
        if (c == '\n') {
            out.code += c;
            for (size_t k = 0; k + 1 < open.size(); ++k) out.sure = out.sure && open[k].pending.empty();
            if (top.pending.empty()) continue;
            size_t line = i + 1;
            for (Pending& want : top.pending) {
                bool closed = false, joined = false;
                while (!closed && line < size) {
                    const size_t end = (std::min)(command.find('\n', line), size);
                    std::string text = command.substr(line, end - line);
                    if (want.tabs) text.erase(0, (std::min)(text.find_first_not_of('\t'), text.size()));
                    closed = !joined && text == want.marker;
                    if (!closed) want.doc.text += text + "\n";
                    const size_t last = text.find_last_not_of('\\');
                    joined = want.expands && (text.size() - (last == std::string::npos ? 0 : last + 1)) % 2 == 1;
                    line = end + 1;
                }
                out.sure = out.sure && closed;
                // bash 3.2, macOS's /bin/sh, ends a substitution at a `)` in its here-document.
                if (want.doc.nested > 0) {
                    int depth = 0;
                    for (size_t k = 0; k < want.doc.text.size() && depth >= 0; ++k) {
                        depth += want.doc.text[k] == '(' ? 1 : want.doc.text[k] == ')' ? -1 : 0;
                        if (depth < 0 && (want.doc.grouped || want.doc.text.find('"', k) != std::string::npos)) out.sure = false;
                    }
                }
                out.docs.push_back(std::move(want.doc));
            }
            top.pending.clear();
            i = line - 1;
        } else if (c == '#') {
            if (!startsComment()) {
                out.code += c;
                continue;
            }
            const size_t end = (std::min)(command.find('\n', i), size);
            // Older shells look for the end of a substitution in its comments too, and a pattern holds none.
            if (top.arithmetic || (top.kind == '(' && !top.substitution) || out.code.find('[') != std::string::npos ||
                (open.size() > 1 && command.substr(i, end - i).find_first_of("'\"`\\()") != std::string::npos)) {
                out.sure = false;
            }
            i = end - 1;
        } else if (c == '\'') {
            size_t end = i + 1;
            while (end < size && command[end] != '\'') {
                if (afterDollar && command[end] == '\\') {
                    out.sure = false;  // dash has no $'...'
                    ++end;
                }
                ++end;
            }
            out.sure = out.sure && end < size && !top.arithmetic;
            out.code += command.substr(i, end - i + 1);
            i = end;
        } else if (c == '"') {
            out.sure = out.sure && !top.arithmetic;
            out.code += c;
            push('"');
        } else if (c == '(') {
            out.code += c;
            const bool within = top.arithmetic;
            Open& inner = push('(');
            inner.nested += afterDollar ? 1 : 0;
            inner.substitution = afterDollar;
            inner.grouped = true;
            inner.arithmetic = within || next(i) == '(';
        } else if (c == ')') {
            if (top.kind == '(') {
                // The `)` of a case pattern closes nothing.
                if (top.substitution && out.code.find("case", top.from) != std::string::npos) out.sure = false;
                pop();
            } else {
                out.sure = false;
            }
            out.code += c;
        } else if (c == '<' && next(i) == '<' && i + 2 < size && command[i + 2] == '<') {
            out.code += "<<<";
            i += 2;
        } else if (c == '<' && next(i) == '<') {
            Pending want{};
            size_t at = i + 2;
            want.tabs = at < size && command[at] == '-';
            at = (std::min)(command.find_first_not_of(" \t", want.tabs ? at + 1 : at), size);
            want.expands = true;
            for (; at < size && !std::strchr(" \t\n|&;<>()", command[at]); ++at) {
                const char m = command[at];
                if (m == '\'' || m == '"') {
                    const size_t close = command.find(m, at + 1);
                    if (close == std::string::npos) break;
                    want.marker += command.substr(at + 1, close - at - 1);
                    want.expands = false;
                    at = close;
                } else if (m == '\\' && at + 1 < size) {
                    want.marker += command[++at];
                    want.expands = false;
                } else {
                    want.marker += m;
                }
            }
            if (top.arithmetic || !startsHereDoc() || want.marker.empty() ||
                !std::all_of(want.marker.begin(), want.marker.end(), [&](char m) { return isPlain(m) || m == '\r'; })) {
                out.sure = false;
                out.code += "<<";
                ++i;
                continue;
            }
            out.code += "<<x ";
            want.doc.at = out.code.size();
            want.doc.nested = top.nested;
            want.doc.expands = want.expands;
            want.doc.grouped = top.grouped;
            top.pending.push_back(std::move(want));
            i = at - 1;
        } else {
            out.code += c;
        }
    }
    out.sure = out.sure && open.size() == 1 && open[0].pending.empty();
    return out;
}

ShellWords splitWords(const std::string& command) {
    ShellWords out;
    std::string word;
    bool inWord = false;
    enum class Next { Word, Input, Output, HereDoc } next = Next::Word;
    char quote = 0;
    bool inBackquote = false;
    const auto endWord = [&] {
        if (inWord) {
            if (next == Next::Input) out.inputs.push_back(word);
            else if (next == Next::Word) out.segments.back().push_back(word);
            next = Next::Word;
        }
        word.clear();
        inWord = false;
    };
    const auto newSegment = [&] {
        endWord();
        next = Next::Word;
        if (!out.segments.back().empty()) out.segments.emplace_back();
    };
    for (size_t i = 0; i < command.size(); ++i) {
        const char c = command[i];
        if (quote) {
            if (c == quote) quote = 0;
            else word += c;
            continue;
        }
        if (c == '\'' || c == '"') {
            quote = c;
            inWord = true;
        } else if (c == ' ' || c == '\t') {
            endWord();
        } else if (c == '$' && i + 1 < command.size() && command[i + 1] == '{' &&
                   command.find('}', i + 2) != std::string::npos &&
                   command.find_first_of("$`(){};|&<>'\" \t\r\n", i + 2) >= command.find('}', i + 2)) {
            // ${NAME} stays in its word, so a check of the word sees the expansion.
            const size_t close = command.find('}', i + 2);
            word += command.substr(i, close - i + 1);
            inWord = true;
            i = close;
        } else if ((c == '$' && i + 1 < command.size() && command[i + 1] == '(') || (c == '`' && !inBackquote)) {
            // A substitution standing as a word leaves a mark there; what it runs is a segment of its own.
            if (!inWord) {
                word = c == '`' ? "`" : "$(";
                inWord = true;
            }
            newSegment();
            if (c == '`') inBackquote = true;
            else ++i;
        } else if (c == ';' || c == '|' || c == '&' || c == '(' || c == ')' || c == '`' || c == '\n' ||
                   c == '\r' || c == '{' || c == '}') {
            if (c == '`') inBackquote = false;
            newSegment();
        } else if (c == '<' || c == '>') {
            // `2>`: the digit is the stream, not a word.
            if (c == '>' && inWord && word.find_first_not_of("0123456789") == std::string::npos) {
                word.clear();
                inWord = false;
            }
            endWord();
            if (c == '<' && i + 1 < command.size() && command[i + 1] == '<') {
                next = Next::HereDoc;  // the marker word is no file
                while (i + 1 < command.size() && command[i + 1] == '<') ++i;
            } else {
                next = c == '<' ? Next::Input : Next::Output;
                while (i + 1 < command.size() && (command[i + 1] == '>' || command[i + 1] == '&')) ++i;
            }
        } else {
            word += c;
            inWord = true;
        }
    }
    endWord();
    return out;
}

size_t programIndex(const std::vector<std::string>& seg) {
    static const std::set<std::string> wrappers = {"sudo", "env", "command", "nohup", "time", "nice", "exec",
                                                   "builtin", "xargs", "busybox", "doas"};
    size_t at = 0;
    bool afterWrapper = false;
    while (at < seg.size()) {
        const std::string& w = seg[at];
        const size_t eq = w.find('=');
        const bool assignment = eq != std::string::npos && eq > 0 && w.find_first_of("/\\") > eq &&
                                (std::isalpha(static_cast<unsigned char>(w[0])) || w[0] == '_');
        if (assignment || wrappers.count(programName(w))) {
            afterWrapper = afterWrapper || !assignment;
            ++at;
        } else if (afterWrapper && !w.empty() && w[0] == '-') {
            ++at;
        } else {
            break;
        }
    }
    return at;
}
}  // namespace detail

namespace {

// Why the file `word` names from `cwd` is a credential file; "" when it isn't one.
std::string credentialWord(const std::string& word, const std::filesystem::path& cwd) {
    namespace fs = std::filesystem;
    if (word.empty() || word.find_first_of("*?[") != std::string::npos) return "";
    fs::path p = fs::u8path(paths::expandUser(word));
    if (p.is_relative()) p = cwd / p;
    // A bare word may be a search pattern or a name: it counts once a file by that name is there.
    if (word.find_first_of("/\\") == std::string::npos && word[0] != '~') {
        std::error_code ec;
        if (!fs::exists(p, ec)) return "";
    }
    return credentialFileReason(p.u8string());
}
}  // namespace

std::string shellCredentialReadRefusal(const std::string& command, const std::string& cwd) {
    namespace fs = std::filesystem;
    // gaiapy's _CREDENTIAL_READERS plus `source` and `.`; test_gaiacpp_credential_readers_parity.py pins it.
    static const std::set<std::string> readers = {
        "cat", "type", "more", "less", "head", "tail", "nl", "tac", "strings", "xxd", "od", "base64", "base32",
        "grep", "egrep", "fgrep", "rg", "findstr", "get-content", "gc", "select-string", "sls", "awk", "gawk",
        "mawk", "sed", "sort", "uniq", "cut", "diff", "jq", "yq", "iconv", "zcat", "bat", "batcat", "hexdump",
        "cp", "copy", "xcopy", "robocopy", "scp", "rsync", "copy-item", "cpi", "certutil", "openssl", "source", "."};
    static const std::set<std::string> copiers = {"cp", "copy", "xcopy", "robocopy", "scp", "rsync", "copy-item", "cpi"};
    static const std::set<std::string> uploaders = {"curl", "wget", "http", "https", "xh", "httpie"};
    std::error_code ec;
    const fs::path base = cwd.empty() ? fs::current_path(ec) : fs::u8path(cwd);
    const auto refusal = [](const std::string& what, const std::string& word, const std::string& why) {
        return "Not run: " + what + " '" + word + "' would put a credential file in the output. " + why +
               " Shell commands may not read it, even after approval.";
    };
    const detail::ShellWords parsed = detail::shellWords(command);
    for (const auto& word : parsed.inputs) {
        const std::string why = credentialWord(word, base);
        if (!why.empty()) return refusal("reading", word, why);
    }
    for (const auto& seg : parsed.segments) {
        // Variable settings, wrappers and their options run nothing of their own.
        const size_t at = detail::programIndex(seg);
        if (at >= seg.size()) continue;
        const std::string program = programName(seg[at]);
        const bool reads = readers.count(program) != 0;
        const bool uploads = uploaders.count(program) != 0;
        if (!reads && !uploads) continue;
        std::vector<std::string> operands;
        for (size_t i = at + 1; i < seg.size(); ++i) {
            const std::string& w = seg[i];
            if (uploads) {
                // curl -F f=@x, -d @x, --data-binary @x, -T x
                const size_t mark = w.find('@');
                if (mark != std::string::npos && mark + 1 < w.size()) operands.push_back(w.substr(mark + 1));
                // curl -T x, wget --post-file=x
                const bool sends = w == "-T" || detail::mayBeLongOption(w, "--upload-file") ||
                                   detail::mayBeLongOption(w, "--post-file") || detail::mayBeLongOption(w, "--body-file");
                const size_t eq = w.find('=');
                if (sends && eq != std::string::npos) operands.push_back(w.substr(eq + 1));
                else if (sends && i + 1 < seg.size()) operands.push_back(seg[i + 1]);
                else if (w.size() > 2 && w.rfind("-T", 0) == 0) operands.push_back(w.substr(2));
                continue;
            }
            if (w == "--") continue;
            if (w[0] == '-') {
                const size_t eq = w.find('=');
                if (eq != std::string::npos && eq + 1 < w.size()) operands.push_back(w.substr(eq + 1));
                continue;
            }
            operands.push_back(w);
        }
        // A copy's last operand is where it writes.
        if (copiers.count(program) && operands.size() > 1) operands.pop_back();
        for (const auto& word : operands) {
            const std::string why = credentialWord(word, base);
            if (!why.empty()) return refusal("`" + seg[at] + "` reading", word, why);
        }
    }
    return "";
}

namespace {
// A word without escapes, edge punctuation, folder or launcher suffix, as gaiapy's _bare_word reads it.
std::string bareWord(const std::string& token) {
    std::string word;
    for (const char c : token) {
        if (c != '^' && c != '`') word += c;
    }
    static const std::string edges = " \t\r\n\"'$(){}[]&;|,";
    const size_t first = word.find_first_not_of(edges);
    if (first == std::string::npos) return "";
    word = lowerAscii(word.substr(first, word.find_last_not_of(edges) - first + 1));
    const size_t slash = word.find_last_of("/\\");
    if (slash != std::string::npos) word = word.substr(slash + 1);
    static const std::set<std::string> gaiaPrograms = {"gaia", "gaia-cli", "gaia.cli"};
    if (word.rfind("-m", 0) == 0 && gaiaPrograms.count(word.substr(2))) return word.substr(2);
    for (const char* suffix : {".exe", ".cmd", ".bat", ".ps1"}) {
        const size_t n = std::strlen(suffix);
        if (word.size() >= n && word.compare(word.size() - n, n, suffix) == 0) return word.substr(0, word.size() - n);
    }
    return word;
}

// The `gaia <subcommand>` among `words` that only the user may run, or "".
std::string humanOnlyGaiaCall(const std::vector<std::string>& words) {
    static const std::set<std::string> gaiaPrograms = {"gaia", "gaia-cli", "gaia.cli"};
    static const std::set<std::string> humanOnly = {"skill", "trust", "project"};
    for (size_t i = 0; i < words.size(); ++i) {
        if (!gaiaPrograms.count(bareWord(words[i]))) continue;
        bool takesValue = false;
        for (size_t k = i + 1; k < words.size(); ++k) {
            const std::string& word = words[k];
            const std::string first = bareWord(word.substr(0, word.find_first_of(" \t\r\n")));
            if (humanOnly.count(first)) return "gaia " + first;
            if (!word.empty() && word[0] == '-') {
                takesValue = word.find('=') == std::string::npos;
                continue;
            }
            if (!takesValue) break;
            takesValue = false;
        }
    }
    return "";
}

// True for a Python module that changes skill or folder trust, or installs agent code, when run.
bool isTrustModule(const std::string& bare) {
    static const std::vector<std::string> modules = {
        "gaia.cli",           "gaia.__main__",        "gaia.project_trust",  "gaia.project_trust_cli",
        "gaia.skills.cli",    "gaia.skills.capture",  "gaia.skills.install", "gaia.skills.signing",
        "gaia.skills.drift",  "gaia.skills.publish",  "gaia.skills.link",    "gaia.skills.migrate",
        "gaia.skills.human_only", "gaia.hub.installer", "gaia.installer.export_import"};
    for (const std::string& module : modules) {
        if (bare.rfind(module, 0) != 0) continue;
        if (bare.size() == module.size()) return true;
        const unsigned char next = static_cast<unsigned char>(bare[module.size()]);
        if (!std::isalnum(next) && next != '_') return true;
    }
    return false;
}

// Programs that run a string they are given as a script.
bool runsGivenScript(const std::vector<std::string>& words) {
    static const std::set<std::string> interpreters = {
        "sh", "bash", "zsh", "dash", "ksh", "fish", "cmd", "powershell", "pwsh", "python", "python3", "py",
        "node", "perl", "ruby", "php", "eval", "ssh", "wsl", "su", "watch", "timeout", "xargs", "env", "sudo"};
    return std::any_of(words.begin(), words.end(),
                       [](const std::string& word) { return interpreters.count(detail::programName(word)) != 0; });
}
}  // namespace

std::string humanOnlyShellCommand(const std::string& command) {
    // Clearing the marker is the one way past the commands' own refusal.
    if (lowerAscii(command).find(lowerAscii(kAgentChildEnvVar)) != std::string::npos) return kAgentChildEnvVar;
    for (const auto& seg : detail::shellWords(command).segments) {
        std::vector<std::string> words = seg;
        if (runsGivenScript(seg)) {
            // A script's strings are read too: one of them may be what it runs.
            for (const std::string& word : seg) {
                for (size_t from = 0; from < word.size();) {
                    const size_t stop = (std::min)(word.find_first_of(" \t\r\n'\",;()[]{}", from), word.size());
                    if (stop > from) {
                        const std::string piece = word.substr(from, stop - from);
                        if (isTrustModule(bareWord(piece))) return "gaia skill";
                        words.push_back(piece);
                    }
                    from = stop + 1;
                }
            }
        }
        const std::string call = humanOnlyGaiaCall(words);
        if (!call.empty()) return call;
    }
    return "";
}

namespace {
// The GAIA program `word` names, or "". `before` is the word it follows, which may be python's -m.
std::string gaiaProgramNamed(const std::string& word, const std::string& before) {
    static const std::set<std::string> programs = {"gaia",   "gaia-cli",   "gaia.cli", "gaiacpp",
                                                   "gaiapy", "gaia-agent", "gaia-mcp"};
    const auto shortOption = [](const std::string& w) { return w.size() > 1 && w[0] == '-' && w[1] != '-'; };
    std::string unescaped;
    for (const char c : word) {
        if (c != '\\') unescaped += c;
    }
    std::vector<std::string> spellings = {word, unescaped};
    if (const size_t eq = word.rfind('='); eq != std::string::npos) spellings.push_back(word.substr(eq + 1));
    // PAGER="gaiacpp -p hi", core.pager="gaiacpp -p hi"
    if (const size_t eq = word.find('='); eq != std::string::npos && word[0] != '-') {
        const std::string value = word.substr(eq + 1);
        spellings.push_back(value.substr(0, value.find_first_of(" \t")));
    }
    if (shortOption(word)) spellings.push_back(word.substr(2));  // rsync -egaiacpp
    // env -S"gaiacpp -p hi"
    if (const size_t split = word.find('S'); shortOption(word) && split != std::string::npos) {
        spellings.push_back(word.substr(split + 1, word.find_first_of(" \t", split) - split - 1));
    }
    bool module = shortOption(before) && before.back() == 'm';
    if (const size_t m = word.find('m'); shortOption(word) && m != std::string::npos) {
        spellings.push_back(word.substr(m + 1));
        module = true;
    }
    for (const std::string& spelling : spellings) {
        const std::string bare = bareWord(spelling);
        if (programs.count(bare)) return bare;
        const std::string package = bare.substr(0, bare.find('.'));
        if (package == "gaiapy" || package == "gaia_reference" || bare.rfind("gaia.cli.", 0) == 0) return bare;
        if (module && package == "gaia") return bare;
    }
    return "";
}

// True for an address git fetches over the web or ssh itself, with nothing in it that another program reads.
bool isPlainAddress(const std::string& address) {
    return (address.rfind("https://", 0) == 0 || address.rfind("http://", 0) == 0 || address.rfind("git@", 0) == 0) &&
           address.find_first_of(" \t\r\n%\\") == std::string::npos;
}

// True when the `git config` or `git remote` at seg[sub] stores a name, a folder or an address, none of which git starts.
// `rewritten`: a setting on the line can turn any address into a program.
bool storesPlainSetting(const std::vector<std::string>& seg, size_t sub, bool rewritten) {
    static const std::set<std::string> leads = {"set", "--global", "--local", "--system", "--worktree", "--add", "--append",
                                                "--replace-all", "--all"};
    static const std::set<std::string> plain = {"user.name", "user.email", "safe.directory"};
    if (sub + 4 == seg.size() && seg[sub] == "remote" && (seg[sub + 1] == "add" || seg[sub + 1] == "set-url")) {
        return !rewritten && seg[sub + 2].rfind('-', 0) != 0 && isPlainAddress(seg[sub + 3]);
    }
    if (sub >= seg.size() || seg[sub] != "config") return false;
    size_t key = sub + 1;
    while (key < seg.size() && leads.count(seg[key])) ++key;
    if (key + 2 != seg.size()) return false;
    const std::string name = lowerAscii(seg[key]);
    if (plain.count(name)) return true;
    const std::string last = name.substr(name.find_last_of('.') + 1);
    return name.rfind("remote.", 0) == 0 && (last == "url" || last == "pushurl") && !rewritten && isPlainAddress(seg[key + 1]);
}

// True when `seg` only reads, lists or searches for what its words name.
bool onlyNamesFiles(const std::vector<std::string>& seg, bool rewritten = false) {
    static const std::set<std::string> readers = {"ls",   "cat",  "head", "tail",  "wc",    "stat", "file", "grep",
                                                  "rg",   "find", "echo", "printf", "mkdir", "touch", "tree", "du"};
    static const std::set<std::string> gitReads = {"add", "clone", "commit", "diff", "log", "show", "status"};
    const std::string program = detail::programName(seg[0]);
    if (program == "git") {
        // gitStarts() has read what its options start.
        size_t sub = 1;
        // A folder with a GAIA program's name is left to isFolderArgument().
        while (sub + 1 < seg.size() && (seg[sub] == "-c" || (seg[sub] == "-C" && gaiaProgramNamed(seg[sub + 1], "").empty()))) sub += 2;
        return sub < seg.size() && (gitReads.count(seg[sub]) != 0 || storesPlainSetting(seg, sub, rewritten));
    }
    return readers.count(program) != 0 && std::none_of(seg.begin(), seg.end(), [](const std::string& word) {
        return word.rfind("-exec", 0) == 0 || word.rfind("-ok", 0) == 0 || word.rfind("--pre", 0) == 0;
    });
}
}  // namespace

namespace {
constexpr int kMaxSubstitutionDepth = 8;
// With more here-documents than this, each is read as commands.
constexpr size_t kMaxTextDocs = 100;

// Past the single-quoted text that opens at `at`: its closing quote, or text.size().
size_t closingSingleQuote(const std::string& text, size_t at, bool escapes) {
    for (++at; at < text.size() && text[at] != '\''; ++at) {
        if (escapes && text[at] == '\\') ++at;
    }
    return (std::min)(at, text.size());
}
size_t closingSingleQuote(const std::string& text, size_t at) {
    return closingSingleQuote(text, at, at > 0 && text[at - 1] == '$');  // $'it\'s'
}

// The `)` that closes the `$(` whose text starts at `at`; text.size() when none does.
size_t closingParen(const std::string& text, size_t at, int depth = 0) {
    if (depth > kMaxSubstitutionDepth) return text.size();
    bool quoted = false;
    for (int open = 1; at < text.size(); ++at) {
        const char c = text[at];
        if (c == '\\') {
            ++at;
        } else if (c == '"') {
            quoted = !quoted;
        } else if (quoted) {
            if (c == '$' && at + 1 < text.size() && text[at + 1] == '(') at = closingParen(text, at + 2, depth + 1);
        } else if (c == '\'') {
            at = closingSingleQuote(text, at);
        } else if (c == '(') {
            ++open;
        } else if (c == ')' && --open == 0) {
            return at;
        }
    }
    return text.size();
}

// What `$(...)` and backquotes in `text` run, in double quotes too. Single quotes hide text unless `literalQuotes`.
std::vector<std::string> substitutedCommands(const std::string& text, bool literalQuotes) {
    std::vector<std::string> bodies;
    bool quoted = false;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '\\' && i + 1 < text.size() && std::strchr("\\\"'", text[i + 1])) {
            ++i;
        } else if (c == '"') {
            quoted = !quoted;
        } else if (c == '\'' && !quoted && !literalQuotes) {
            i = closingSingleQuote(text, i);
        } else if (c == '$' && i + 1 < text.size() && text[i + 1] == '(') {
            size_t end = closingParen(text, i + 2);
            // The `)` of a case pattern closes nothing.
            if (text.substr(i + 2, end - i - 2).find("case") != std::string::npos) end = text.size();
            bodies.push_back(text.substr(i + 2, end - i - 2));
            i = end;
        } else if (c == '`') {
            std::string body;
            for (++i; i < text.size() && text[i] != '`'; ++i) {
                if (text[i] == '\\' && i + 1 < text.size() && text[i + 1] == '`') ++i;
                body += text[i];
            }
            bodies.push_back(body);
        }
    }
    return bodies;
}

// `text` with each \" and \' that opens or closes nothing replaced by a letter.
std::string withoutEscapedQuotes(const std::string& text) {
    std::string out;
    bool quoted = false;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '\\' && i + 1 < text.size() && std::strchr("\\\"'", text[i + 1])) {
            ++i;
            out += text[i] == '\\' ? "\\\\" : "_";
            continue;
        }
        if (c == '"') quoted = !quoted;
        if (c != '\'' || quoted) {
            out += c;
            continue;
        }
        const size_t end = closingSingleQuote(text, i);
        for (const char in : text.substr(i + 1, end - i - 1)) out += in == '\'' ? '_' : in;
        out.insert(out.size() - (end - i - 1), 1, '\'');
        if (end < text.size()) out += '\'';
        i = end;
    }
    return out;
}

// Programs that take a folder and start nothing named in their arguments, with the short options
// whose value they would start.
const std::map<std::string, std::string>& folderPrograms() {
    static const std::map<std::string, std::string> programs = {
        {"cp", ""},     {"mv", ""},    {"rm", ""},    {"ln", ""},     {"chmod", ""}, {"chown", ""},  {"rmdir", ""},
        {"diff", ""},   {"pip", ""},   {"pip3", ""},  {"pytest", ""}, {"black", ""}, {"isort", ""},  {"flake8", ""},
        {"mypy", ""},   {"ruff", ""},  {"pylint", ""}, {"tar", "IF"}, {"zip", "T"},  {"rsync", "e"}, {"git", "cx"}};
    return programs;
}

// True when an option stands before the program, so its value may be what programIndex() took for one.
bool optionBeforeProgram(const std::vector<std::string>& seg, size_t program) {
    return std::any_of(seg.begin(), seg.begin() + static_cast<std::ptrdiff_t>((std::min)(program, seg.size())),
                       [](const std::string& word) { return !word.empty() && word[0] == '-'; });
}

// True when seg[at] is an existing folder given to a program that only works on it. `moves`: the
// command changes folder, so a relative name isn't looked up in `cwd`.
bool isFolderArgument(const std::vector<std::string>& seg, size_t at, const std::string& cwd, bool moves) {
    namespace fs = std::filesystem;
    size_t program = detail::programIndex(seg);
    if (at <= program || cwd.empty() || optionBeforeProgram(seg, program)) return false;
    std::string name = detail::programName(seg[program]);
    if (name.rfind("python", 0) == 0 && program + 2 < at && seg[program + 1] == "-m") {
        program += 2;
        name = seg[program];
    }
    const auto takes = folderPrograms().find(name);
    if (takes == folderPrograms().end()) return false;
    const std::string& before = seg[at - 1];
    if (name == "git" && before != "-C") {
        static const std::set<std::string> onFiles = {"add", "checkout", "clone", "diff", "log",    "mv",
                                                      "restore", "rm",   "show",  "status"};
        size_t sub = program + 1;
        while (sub + 1 < at && seg[sub] == "-C") sub += 2;
        if (sub >= at || !onFiles.count(seg[sub])) return false;
    }
    // tar cfI x.tar PROGRAM: the letters come first, their values after.
    if (name == "tar" && seg[program + 1].rfind("--", 0) != 0 && seg[program + 1].find_first_of("IF") != std::string::npos) {
        return false;
    }
    if (!takes->second.empty() && before.size() > 1 && before[0] == '-' && before != "--" &&
        (before[1] == '-' || takes->second.find(before.back()) != std::string::npos)) {
        return false;
    }
    fs::path folder = fs::u8path(paths::expandUser(seg[at]));
    if (folder.is_relative()) {
        if (moves) return false;
        folder = fs::u8path(cwd) / folder;
    }
    std::error_code ec;
    return fs::is_directory(folder, ec);
}

// True when `seg` may run text it is given: an interpreter, or a program only the shell can name.
bool runsText(const std::vector<std::string>& seg) {
    static const std::set<std::string> takesCommands = {"parallel", "at",    "batch",  "source", "trap",
                                                        "osascript", "tclsh", "expect", "lua"};
    static const std::set<std::string> awks = {"awk", "gawk", "mawk", "nawk"};
    static const std::set<std::string> leads = {"if", "then", "else", "elif", "do", "while", "until", "!"};
    if (runsGivenScript(seg)) return true;
    const size_t program = detail::programIndex(seg);
    if (program < seg.size() && !seg[program].empty() && (seg[program][0] == '$' || seg[program][0] == '`')) return true;
    bool awk = false;
    for (size_t i = 0; i < seg.size(); ++i) {
        if (seg[i] == "." && (i == program || (i > 0 && leads.count(seg[i - 1])))) return true;
        const std::string name = detail::programName(seg[i]);
        if (takesCommands.count(name) || name.rfind("python", 0) == 0) return true;
        awk = awk || awks.count(name) != 0;
    }
    return awk && std::any_of(seg.begin(), seg.end(), [](const std::string& word) {
               return word.find("system") != std::string::npos || word.find_first_of("|@") != std::string::npos;
           });
}

}  // namespace

namespace detail {
namespace {
// `text` with each `\$` and "\`" replaced by a letter where the shell prints it: neither starts a substitution.
// What a substitution runs stays as written, and so does single-quoted text unless `literalQuotes`.
std::string withoutEscapedSubstitutions(const std::string& text, bool literalQuotes) {
    std::string out;
    bool quoted = false;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        size_t end = i;  // the last character to copy as it stands
        if (c == '\\' && i + 1 < text.size()) {
            ++i;
            if (text[i] == '$' || text[i] == '`') out += '_';
            else out.append(text, i - 1, 2);
            continue;
        }
        if (c == '"') {
            quoted = !quoted;
        } else if (c == '\'' && !quoted && !literalQuotes) {
            end = closingSingleQuote(text, i, !out.empty() && out.back() == '$');
        } else if (c == '$' && i + 1 < text.size() && text[i + 1] == '(') {
            end = closingParen(text, i + 2);
            // As substitutedCommands() reads it.
            if (text.substr(i + 2, end - i - 2).find("case") != std::string::npos) end = text.size();
        } else if (c == '`') {
            for (++end; end < text.size() && text[end] != '`'; ++end) {
                if (text[end] == '\\') ++end;
            }
        }
        end = (std::min)(end, text.size() - 1);
        out.append(text, i, end - i + 1);
        i = end;
    }
    return out;
}

// What the substitutions in `text` run, read with its escapes as printed text and, when `escapesRun`, as commands too.
std::vector<std::string> substitutedReadings(const std::string& text, bool literalQuotes, bool escapesRun) {
    std::vector<std::string> bodies = substitutedCommands(withoutEscapedSubstitutions(text, literalQuotes), literalQuotes);
    if (!escapesRun) return bodies;
    for (std::string& body : substitutedCommands(text, literalQuotes)) {
        if (std::find(bodies.begin(), bodies.end(), body) == bodies.end()) bodies.push_back(std::move(body));
    }
    return bodies;
}

// Characters splitWords() acts on, and the control characters that stand for them in asPassed().
constexpr char kActive[] = "\"'\\$` \t\r\n;|&<>(){}";
char standIn(char c) {
    const char* at = c ? std::strchr(kActive, c) : nullptr;
    if (!at) return c;
    const int n = static_cast<int>(at - kActive);
    return static_cast<char>(n < 7 ? 2 + n : 7 + n);
}
std::string withoutStandIns(std::string word) {
    for (char& c : word) {
        const int n = c >= 2 && c <= 8 ? c - 2 : c >= 14 ? c - 7 : -1;
        if (n >= 0 && n < static_cast<int>(sizeof(kActive)) - 1) c = kActive[n];
    }
    return word;
}

// What the escape at text[at], a backslash in $'...', stands for; `at` moves to its last character. '\0' ends the text.
std::string ansiEscape(const std::string& text, size_t& at) {
    if (at + 1 >= text.size()) return "\\";
    const char c = text[++at];
    const auto number = [&](int base, size_t most) {
        unsigned long value = 0;
        for (size_t n = 0; n < most && at + 1 < text.size(); ++n) {
            const char d = lowerAscii(std::string(1, text[at + 1]))[0];
            const int digit = d >= '0' && d <= '9' ? d - '0' : d >= 'a' && d <= 'f' ? d - 'a' + 10 : 99;
            if (digit >= base) break;
            value = value * static_cast<unsigned long>(base) + static_cast<unsigned long>(digit);
            ++at;
        }
        return value;
    };
    if (c == 'x') return std::string(1, static_cast<char>(number(16, 2)));
    if (c >= '0' && c <= '7') {
        --at;
        return std::string(1, static_cast<char>(number(8, c == '0' ? 4 : 3)));
    }
    if (c == 'u' || c == 'U') {
        const unsigned long code = number(16, c == 'u' ? 4 : 8);
        return std::string(1, code < 0x80 ? static_cast<char>(code) : '_');
    }
    static const std::string letters = "nrtabefvE", values = "\n\r\t_______";
    if (const size_t known = letters.find(c); known != std::string::npos) return std::string(1, values[known]);
    if (c == 'c' && at + 1 < text.size()) {
        ++at;
        return "_";
    }
    return std::string(1, c);
}

// `text` so that splitWords() gives each word as the shell passes it on, once withoutStandIns() has read it.
std::string asPassed(const std::string& text) {
    std::string out;
    bool quoted = false;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        const char next = i + 1 < text.size() ? text[i + 1] : '\0';
        if (c == '\\' && next) {
            ++i;
            if (next == '\n') continue;
            if (quoted && !std::strchr("\"\\$`", next)) out += standIn(c);
            out += standIn(next);
        } else if (c == '"') {
            quoted = !quoted;
            out += c;
        } else if (quoted) {
            out += c;
        } else if (c == '$' && next == '$') {
            out += "$$";
            ++i;
        } else if (c == '$' && next == '\'') {
            const size_t end = closingSingleQuote(text, i + 1, true);
            const std::string body = text.substr(i + 2, end > i + 2 ? end - i - 2 : 0);
            out += '\'';
            for (size_t k = 0; k < body.size(); ++k) {
                const std::string one = body[k] == '\\' ? ansiEscape(body, k) : std::string(1, body[k]);
                if (one[0] == '\0') break;
                out += one[0] == '\'' ? standIn('\'') : one[0];
            }
            out += '\'';
            i = end;
        } else if (c == '\'') {
            const size_t end = closingSingleQuote(text, i, false);
            out.append(text, i, end - i + 1);
            i = end;
        } else if (c != '$' || next != '"') {
            out += c;
        }
    }
    return out;
}

// `line` without its line continuations, from its first substitution on; "" when it has none.
std::string fromFirstSubstitution(const std::string& line) {
    std::string text;
    for (size_t i = 0; i < line.size(); ++i) {
        if (line.compare(i, 2, "\\\n") == 0) ++i;
        else text += line[i];
    }
    size_t from = text.size();
    for (const char* opens : {"$(", "`", "${ ", "${\t", "${\n", "${|"}) from = (std::min)(from, text.find(opens));
    return text.substr(from);
}

// `escapesRun`: what is escaped here may be read again as a command; `quotesRun`: and what is quoted. `seen`: what was
// read before, all of which reaches the caller's segments.
ShellWords shellWordsAt(const std::string& command, int depth, bool asText, bool escapesRun, bool quotesRun, std::set<std::string>& seen) {
    const std::string how = std::to_string(depth) + (asText ? "t" : "c") + (escapesRun ? "e" : "-") + (quotesRun ? "q" : "-");
    if (!seen.insert(how + command).second) return {};
    // The line as it stands comes first and stays whole, so what is read below only adds to it.
    ShellWords out;
    if (!asText) out = splitWords(command);
    std::set<std::vector<std::string>> known(out.segments.begin(), out.segments.end());
    const auto add = [&](ShellWords&& more) {
        for (auto& seg : more.segments) {
            if (!seg.empty() && known.insert(seg).second) out.segments.push_back(std::move(seg));
        }
        for (auto& input : more.inputs) out.inputs.push_back(std::move(input));
    };
    // For text that can't be read with certainty: no quote or escape in it hides a word.
    const auto addEveryWord = [&](const std::string& text) {
        std::string bare;
        for (const char c : text) {
            if (!std::strchr("\\\"'", c)) bare += c;
        }
        add(splitWords(text));
        add(splitWords(bare));
    };
    if (depth > kMaxSubstitutionDepth) {
        addEveryWord(command);
        return out;
    }
    const ShellText text = withoutCommentsAndHereDocs(command, asText);
    if (!asText) {
        add(splitWords(text.code));
        add(splitWords(withoutEscapedQuotes(text.code)));
    }
    // Read only for what an interpreter is given.
    ShellWords passed;
    const std::string passedCode = asText ? "" : asPassed(text.code);
    if (!asText) passed = splitWords(passedCode);
    for (const ShellWords* words : {&out, &passed}) {
        quotesRun = quotesRun || std::any_of(words->segments.begin(), words->segments.end(), [](const auto& seg) { return runsText(seg); });
    }
    escapesRun = escapesRun || quotesRun;
    if (!text.sure) addEveryWord(fromFirstSubstitution(command));
    if (quotesRun) {
        // An interpreter may run any text on its line: each quoted word is a script of its own.
        std::set<std::string> scripts;
        const auto collect = [&](const ShellWords& words) {
            for (const auto& seg : words.segments) {
                for (const std::string& read : seg) {
                    for (const std::string& word : {read, withoutStandIns(read)}) {
                        if (word.find_first_of(" \t\r\n;|&<>()`") != std::string::npos) scripts.insert(word);
                    }
                }
            }
        };
        collect(out);
        collect(passed);
        for (std::string given : {text.code, passedCode}) {
            if (given.find("<<<") == std::string::npos) continue;
            for (size_t at = 0; (at = given.find("<<<", at)) != std::string::npos;) given.replace(at, 3, " ");
            collect(splitWords(given));
        }
        for (const std::string& script : scripts) {
            add(shellWordsAt(script, depth + 1, false, true, true, seen));
            if (script.find('\\') != std::string::npos) addEveryWord(script);
        }
    }
    for (const std::string& body : substitutedReadings(text.code, asText, escapesRun)) {
        add(shellWordsAt(body, depth + 1, false, escapesRun, quotesRun, seen));
    }
    for (const HereDoc& doc : text.docs) {
        add(shellWordsAt(doc.text, depth + 1, false, true, quotesRun, seen));
        if (doc.expands) add(shellWordsAt(doc.text, depth + 1, true, true, quotesRun, seen));
    }
    return out;
}
}  // namespace

ShellWords shellWords(const std::string& command) {
    std::set<std::string> seen;
    return shellWordsAt(command, 0, false, false, false, seen);
}
}  // namespace detail

namespace {
// The GAIA program any piece of `text` names, or "".
std::string gaiaProgramInPieces(const std::string& text) {
    std::string last;
    for (size_t from = 0; from < text.size();) {
        const size_t stop = (std::min)(text.find_first_of(" \t\r\n'\",;()[]{}|&`<>=", from), text.size());
        if (stop > from) {
            const std::string piece = text.substr(from, stop - from);
            if (const std::string named = gaiaProgramNamed(piece, last); !named.empty()) return named;
            last = piece;
        }
        from = stop + 1;
    }
    return "";
}

// True when `seg` takes what it is given as text and runs none of it.
bool onlyTakesText(const std::vector<std::string>& seg) {
    static const std::set<std::string> programs = {"cat", "tee", "wc", "head", "tail", "uniq", "grep", "jq", "pbcopy"};
    static const std::set<std::string> gitWrites = {"commit", "tag", "notes", "push"}, ghWrites = {"pr", "issue", "release"};
    const size_t program = detail::programIndex(seg);
    if (program >= seg.size() || optionBeforeProgram(seg, program)) return false;
    const std::string name = detail::programName(seg[program]);
    size_t sub = program + 1;
    while (name == "git" && sub + 1 < seg.size() && seg[sub] == "-C") sub += 2;
    if (name == "git") return sub < seg.size() && gitWrites.count(seg[sub]) != 0;
    if (name == "gh") return sub < seg.size() && ghWrites.count(seg[sub]) != 0;
    return programs.count(name) != 0;
}

// True when nothing in `code` can run the here-document `mark` stands for, `nested` substitutions deep.
bool staysText(const std::string& code, const std::string& mark, int nested) {
    for (const char* unclear : {">(", "()", "{ ", "{\n"}) {
        if (code.find(unclear) != std::string::npos) return false;
    }
    const auto segments = detail::splitWords(withoutEscapedQuotes(code)).segments;
    size_t taker = segments.size(), word = 0;
    for (size_t i = 0; i < segments.size() && taker == segments.size(); ++i) {
        for (word = 0; word < segments[i].size(); ++word) {
            if (segments[i][word].find(mark) == std::string::npos) continue;
            taker = i;
            break;
        }
    }
    if (taker == segments.size() || !onlyTakesText(segments[taker])) return false;
    const auto& seg = segments[taker];
    const size_t program = detail::programIndex(seg);
    const std::string name = detail::programName(seg[program]);
    const size_t at = code.find(mark);
    bool written = false;
    if (nested > 0) {
        // The text is part of a word: only a message or a description may hold it.
        if (seg[word] == mark || word <= program || (name != "git" && name != "gh")) return false;
        const auto bodies = substitutedCommands(code, false);
        if (std::none_of(bodies.begin(), bodies.end(), [&](const std::string& body) {
                return body.find(mark) != std::string::npos && staysText(body, mark, nested - 1);
            })) {
            return false;
        }
    } else {
        if (seg[word] != mark) return false;
        size_t from = code.find_last_of("|;(\n`", at);
        const size_t both = code.rfind("&&", at);
        from = from == std::string::npos ? 0 : from;
        if (both != std::string::npos) from = (std::max)(from, both);
        const size_t to = (std::min)(code.find_first_of("|;)\n`", at), code.size());
        written = name == "tee" || code.substr(from, to - from).find('>') != std::string::npos;
    }
    bool piped = false;
    for (size_t bar = code.find('|', at); bar != std::string::npos; bar = code.find('|', bar + 1)) {
        if (bar + 1 < code.size() && code[bar + 1] == '|') ++bar;
        else piped = true;
    }
    for (size_t i = 0; i < segments.size(); ++i) {
        const auto& other = segments[i];
        if (i == taker || other.empty()) continue;
        if (other[0] == "exec" || other[0] == "alias" || other[0] == "function" || other[0] == "trap") return false;
        if (i > taker && runsText(other)) return false;
        const bool plain = other[0] == "cd" || onlyTakesText(other) || (!runsText(other) && onlyNamesFiles(other));
        if ((written || (piped && i > taker)) && !plain) return false;
    }
    return true;
}

// The host of the first SCHEME://USER@HOST:PORT/PATH in `text`, or "". Git gives it to core.sshCommand.
std::string addressHost(const std::string& text) {
    std::string plain;
    for (size_t i = 0; i < text.size(); ++i) {
        const auto hex = [&](size_t at) { return at < text.size() && std::isxdigit(static_cast<unsigned char>(text[at])); };
        if (text[i] == '%' && hex(i + 1) && hex(i + 2)) {
            plain += static_cast<char>(std::stoi(text.substr(i + 1, 2), nullptr, 16));
            i += 2;
        } else if (text[i] != '\\') {
            plain += text[i];
        }
    }
    const size_t scheme = plain.find("://");
    if (scheme == std::string::npos) return "";
    std::string host = plain.substr(scheme + 3);
    host.resize((std::min)(host.find_first_of("/ \t\r\n'\",;"), host.size()));
    host.erase(0, host.rfind('@') + 1);
    host.resize((std::min)(host.find(':'), host.size()));
    return host;
}

// What the git command at seg[at] may start: the values of the options and settings that can name a program.
std::vector<std::string> gitStarts(const std::vector<std::string>& seg, size_t at, bool rewritten) {
    static const std::set<std::string> valued = {"-C", "--git-dir", "--work-tree", "--namespace", "--config-env"};
    static const std::vector<std::string> longs = {"--upload-pack", "--receive-pack", "--exec", "--config", "--extcmd",
                                                   "--open-files-in-pager"};
    // Each subcommand's short options that start their value, those that only take one, and its own long ones.
    struct Options {
        std::string starts, takes;
        std::vector<std::string> longs;
    };
    static const std::map<std::string, Options> options = {
        {"clone", {"uc", "boj", {}}},
        {"ls-remote", {"u", "o", {}}},
        {"rebase", {"x", "sXC", {}}},
        {"difftool", {"x", "tOSG", {}}},
        {"grep", {"O", "efmABC", {}}},
        {"instaweb", {"db", "mp", {"--httpd", "--browser"}}},
        {"daemon", {"", "", {"--access-hook"}}},
        {"send-email", {"", "", {"--sendmail-cmd", "--smtp-server", "--to-cmd", "--cc-cmd", "--header-cmd"}}},
        {"svn", {"", "", {"--authors-prog"}}},
        {"filter-branch", {"", "", {"--setup", "--env-filter", "--tree-filter", "--index-filter", "--parent-filter",
                                    "--msg-filter", "--commit-filter", "--tag-name-filter"}}}};
    std::vector<std::string> out;
    size_t sub = at + 1;
    for (; sub < seg.size() && !seg[sub].empty() && seg[sub][0] == '-'; ++sub) {
        const std::string& word = seg[sub];
        if (word == "-c") {
            if (++sub < seg.size()) out.push_back(seg[sub]);
        } else if (valued.count(word)) {
            ++sub;
        } else if (word.rfind("-c", 0) == 0 || word.find('=') != std::string::npos) {
            out.push_back(word.substr(word[1] == 'c' ? 2 : word.find('=') + 1));
        }
    }
    if (sub >= seg.size()) return out;
    const std::string& name = seg[sub];
    static const std::set<std::string> takesAddress = {"clone", "fetch", "ls-remote", "pull", "push", "remote", "submodule"};
    const bool addresses = takesAddress.count(name) != 0;
    const auto known = options.find(name);
    const auto startsValue = [&](const std::string& word) {
        const auto named = [&](const std::string& option) { return detail::mayBeLongOption(word, option); };
        return std::any_of(longs.begin(), longs.end(), named) ||
               (known != options.end() && std::any_of(known->second.longs.begin(), known->second.longs.end(), named));
    };
    // What follows is a command, or a setting git may start later.
    bool rest = name == "remote-ext" || ((name == "remote" || name == "config") && !storesPlainSetting(seg, sub, rewritten));
    // Perl reads their long options after one dash too, in any case.
    const bool perl = name == "send-email" || name == "svn";
    for (size_t i = sub + 1; i < seg.size(); ++i) {
        const std::string& word = seg[i];
        if (rest) out.push_back(word);
        // The host of HOST:PATH is given to core.sshCommand, and a setting can make any address start a program.
        if (addresses && rewritten) {
            out.push_back(word);
        } else if (addresses && !word.empty() && !isPlainAddress(word)) {
            if (const std::string host = addressHost(word); !host.empty()) out.push_back(host);
            const size_t colon = word.find(':');
            const bool spaced = word.find_first_of(" \t\r\n%") != std::string::npos;
            if (spaced && (colon != std::string::npos || !std::strchr("/.~-", word[0]))) out.push_back(word);
            else if (colon != std::string::npos) out.push_back(word.substr(0, colon));
        }
        rest = rest || (name == "submodule" && word == "foreach") || (name == "bisect" && word == "run");
        if (word.size() < 2 || word[0] != '-') continue;
        if (word[1] == '-' || perl) {
            const std::string option = lowerAscii(word.substr(0, word.find('=')));
            if (!startsValue(perl && word[1] != '-' ? "-" + option : perl ? option : word)) continue;
            if (const size_t eq = word.find('='); eq != std::string::npos) out.push_back(word.substr(eq + 1));
            else if (i + 1 < seg.size()) out.push_back(seg[i + 1]);
        } else if (known != options.end()) {
            for (size_t k = 1; k < word.size(); ++k) {
                const bool starts = known->second.starts.find(word[k]) != std::string::npos;
                if (!starts && known->second.takes.find(word[k]) == std::string::npos) continue;
                if (starts && k + 1 < word.size()) out.push_back(word.substr(k + 1));
                else if (starts && i + 1 < seg.size()) out.push_back(seg[i + 1]);
                break;
            }
        }
    }
    return out;
}

// The GAIA program any word of `value` names, where git may start it: alias.x=!gaiacpp, ext::gaiacpp% -p. Or "".
std::string gaiaProgramInGitValue(std::string value) {
    std::string plain;
    for (const char c : value) {
        if (c != '\\') plain += c;
    }
    for (size_t at = 0; (at = plain.find("://", at)) != std::string::npos; ++at) {
        if (const std::string named = gaiaProgramNamed(addressHost(plain.substr(at, 4096)), ""); !named.empty()) return named;
    }
    std::replace_if(value.begin(), value.end(), [](char c) { return c == '!' || c == '%' || c == ':'; }, ' ');
    return gaiaProgramInPieces(value);
}

// The GAIA program a git command in `seg` may start through an option, a setting or an address, or "".
std::string gaiaProgramInGit(const std::vector<std::string>& seg, bool rewritten) {
    for (size_t at = 0; at < seg.size(); ++at) {
        const std::string program = detail::programName(seg[at]);
        std::vector<std::string> call;
        if (program == "git") {
            call.assign(seg.begin() + static_cast<std::ptrdiff_t>(at), seg.end());
        } else if (program.size() > 4 && program.rfind("git-", 0) == 0) {
            // git-clone is git clone.
            call = {"git", program.substr(4)};
            call.insert(call.end(), seg.begin() + static_cast<std::ptrdiff_t>(at) + 1, seg.end());
        } else {
            continue;
        }
        std::vector<std::string> texts = gitStarts(call, 0, rewritten);
        for (size_t i = 1; i < call.size(); ++i) {
            std::string word;
            for (const char c : call[i]) {
                if (c != '\\' && c != '$') word += c;
            }
            if (const size_t ext = lowerAscii(word).find("ext::"); ext != std::string::npos) texts.push_back(word.substr(ext + 5));
        }
        for (const std::string& text : texts) {
            if (const std::string named = gaiaProgramInGitValue(text); !named.empty()) return named;
        }
    }
    return "";
}

// The value `word` gives a variable whose program git or a pager's caller starts, or "".
std::string startedVariable(const std::string& word) {
    const size_t eq = word.find('=');
    if (eq == std::string::npos) return "";
    std::string name = lowerAscii(word.substr(0, eq));
    if (!name.empty() && name.back() == '+') name.pop_back();
    if (const size_t colon = name.rfind(':'); colon != std::string::npos) name.erase(0, colon + 1);  // $env:PAGER
    const auto endsWith = [&](const std::string& end) {
        return name.size() >= end.size() && name.compare(name.size() - end.size(), end.size(), end) == 0;
    };
    const bool starts = name.rfind("git_", 0) == 0 || endsWith("pager") || endsWith("editor") || name == "visual";
    return starts ? word.substr(eq + 1) : "";
}

// `code` holds no comments or here-documents.
std::string gaiaProgramInSegments(const std::string& code, const std::string& cwd, bool rewritten) {
    const auto segments = detail::splitWords(code).segments;
    const bool scripted = std::any_of(segments.begin(), segments.end(), runsText);
    // splitWords() leaves the text of a `<<<` out.
    if (const size_t text = code.find("<<<"); scripted && text != std::string::npos) {
        if (const std::string named = gaiaProgramInPieces(code.substr(text)); !named.empty()) return named;
    }
    // After a cd, a relative name is no longer one in `cwd`.
    const bool moves = std::any_of(segments.begin(), segments.end(), [](const auto& seg) {
        return !seg.empty() && (seg[0] == "cd" || seg[0] == "pushd" || seg[0] == "popd");
    });
    for (const auto& seg : segments) {
        if (const std::string named = gaiaProgramInGit(seg, rewritten); !named.empty()) return named;
        if (seg.empty() || seg[0] == "cd" || (!scripted && onlyNamesFiles(seg, rewritten))) continue;
        for (const std::string& word : seg) {
            if (const std::string named = gaiaProgramInGitValue(startedVariable(word)); !named.empty()) return named;
        }
        std::string before;
        for (size_t i = 0; i < seg.size(); ++i) {
            const std::string& word = seg[i];
            if (const std::string named = gaiaProgramNamed(word, before); !named.empty()) {
                if (!isFolderArgument(seg, i, cwd, moves)) return named;
                before = word;
                continue;
            }
            before = word;
            if (!scripted) continue;
            // What an interpreter is given may be what it runs.
            if (const std::string inner = gaiaProgramInPieces(word); !inner.empty()) return inner;
        }
    }
    return "";
}

// `asText`: `command` is the text of a here-document, where only substitutions run. `rewritten`: as above.
std::string gaiaProgramIn(const std::string& command, const std::string& cwd, bool rewritten, int depth, bool asText = false) {
    if (depth > kMaxSubstitutionDepth) return lowerAscii(command).find("gaia") != std::string::npos ? "gaia" : "";
    const detail::ShellText text = detail::withoutCommentsAndHereDocs(command, asText);
    if (!text.sure || command.find('\x01') != std::string::npos) {
        if (const std::string named = gaiaProgramInPieces(command); !named.empty()) return named;
    }
    if (!asText) {
        std::vector<std::string> readings = {text.code, withoutEscapedQuotes(text.code), detail::asPassed(text.code)};
#ifdef _WIN32
        readings.push_back(command);  // cmd.exe has no `#` comments
#endif
        for (const std::string& reading : readings) {
            if (const std::string named = gaiaProgramInSegments(reading, cwd, rewritten); !named.empty()) return named;
        }
    }
    for (const std::string& body : detail::substitutedReadings(text.code, asText, true)) {
        if (const std::string named = gaiaProgramIn(body, cwd, rewritten, depth + 1); !named.empty()) return named;
    }
    for (const detail::HereDoc& doc : text.docs) {
        if (doc.expands) {
            if (const std::string named = gaiaProgramIn(doc.text, cwd, rewritten, depth + 1, true); !named.empty()) return named;
        }
        if (!asText && !doc.grouped && text.docs.size() <= kMaxTextDocs) {
            const std::string mark = "\x01";
            std::string marked = text.code;
            marked.insert(doc.at, mark + " ");
            if (staysText(marked, mark, doc.nested)) continue;
        }
        if (const std::string named = gaiaProgramInPieces(doc.text); !named.empty()) return named;
        if (const std::string named = gaiaProgramIn(doc.text, cwd, rewritten, depth + 1); !named.empty()) return named;
    }
    return "";
}
}  // namespace

std::string gaiaProgramStarted(const std::string& command, const std::string& cwd) {
    // remote.NAME.vcs and url.X.insteadOf give git another program for an address.
    std::string settings;
    for (const char c : lowerAscii(command)) {
        if (!std::strchr("\\\"'\r\n", c)) settings += c;
    }
    const bool rewritten = settings.find(".vcs") != std::string::npos || settings.find("insteadof") != std::string::npos;
    return gaiaProgramIn(command, cwd, rewritten, 0);
}

std::string humanOnlyRefusal(const std::string& command, const std::string& spelled) {
    return "Not offered: `" + command + "` \xE2\x80\x94 '" + spelled +
           "' is not permitted for GAIA: promoting, installing or trusting a skill, and trusting a folder's "
           "guidance, is the user's decision, made from their own terminal, and no approval lets the agent run it.";
}

// internetRefusal and webFetchRefusal are in internet_refusal.cpp.

namespace {
std::string oneCommandScope(const std::string& cmd);

}  // namespace

std::string shellCommandScope(const std::string& command, bool posixShell) {
    const std::string cmd = detail::trim(command);
    if (cmd.empty()) return "exact:";
    // A second line is a second command; checked before the words below are rejoined with spaces.
    if (cmd.find_first_of("\r\n") != std::string::npos) return "exact:" + cmd;
    // `2>&1` as a word of its own only joins the two outputs; it writes nothing.
    std::string plain;
    {
        std::istringstream words(cmd);
        bool merged = false;
        for (std::string w; words >> w;) {
            if (w == "2>&1") merged = true;
            else plain += (plain.empty() ? "" : " ") + w;
        }
        if (!merged) plain = cmd;  // spacing as written
    }
    // Approved only as written: as the user saw it, `2>&1` and all.
    const std::string exact = "exact:" + cmd;
    // Split at && || ; |. A quote, & or anything else oneCommandScope refuses leaves a part it rejects.
    std::vector<std::string> parts(1);
    for (size_t i = 0; i < plain.size(); ++i) {
        const char c = plain[i];
        const bool dbl = i + 1 < plain.size() && plain[i + 1] == c;
        if (c == ';' || c == '|' || (c == '&' && dbl)) {
            parts.emplace_back();
            if (dbl && c != ';') ++i;
        } else {
            parts.back() += c;
        }
    }
    // A line grants every program in it, like Full-featured, and a delete in a line is never granted.
    // cd and a read filter (| head) are left out only where that part would run without asking on its own.
    static const std::set<std::string> filters = {"cd", "head", "tail", "grep", "wc", "cat", "echo"};
    static const std::set<std::string> deletes = {"rm",          "del",           "rmdir",     "git clean",
                                                  "git reset",   "git restore",   "git push",  "git branch",
                                                  "git stash",   "git checkout"};
    std::vector<std::string> families, readers;
    for (const std::string& part : parts) {
        const std::string scope = oneCommandScope(detail::trim(part));
        if (scope.rfind("cmd:", 0) != 0) return exact;
        const std::string family = scope.substr(4);
        if (parts.size() > 1 && deletes.count(family)) return exact;
        const bool quiet = filters.count(family) && isReadOnlyShellCommand(part, posixShell);
        if (quiet && family == "cd") continue;
        auto& list = quiet ? readers : families;
        if (std::find(list.begin(), list.end(), family) == list.end()) list.push_back(family);
    }
    // A line that only reads (`cat a | head`) is granted as its first program.
    if (families.empty()) families.push_back(readers.empty() ? "cd" : readers.front());
    std::string joined;
    for (const auto& family : families) joined += (joined.empty() ? "" : ", ") + family;
    return "cmd:" + joined;
}

namespace {
// The grant one command with no `cd` before it falls under.
std::string oneCommandScope(const std::string& cmd) {
    if (cmd.empty()) return "exact:";
    // Anything that runs a second thing or hides a word is approved only as written.
    // cmd.exe expands %VAR% and !VAR! and drops ^ before the program sees its words.
    for (const char* op : {";", "&", "|", "`", "$", ">", "<", "\n", "(", "\\", "\"", "'", "%", "^", "!"}) {
        if (cmd.find(op) != std::string::npos) return "exact:" + cmd;
    }
    std::istringstream words(cmd);
    std::string program, sub;
    words >> program;
#ifdef _WIN32
    program = lowerAscii(program);
    if (program.size() > 4 && program.compare(program.size() - 4, 4, ".exe") == 0) program.resize(program.size() - 4);
#endif
    // Tools whose subcommands differ in risk: the grant covers one subcommand.
    static const std::set<std::string> withSubcommand = {
        "git", "npm", "pnpm", "yarn", "pip", "pip3", "uv", "cargo", "go", "docker",
        "kubectl", "gh", "make", "dotnet", "brew", "apt", "apt-get", "winget"};
    // Programs that do one thing, whatever their arguments.
    static const std::set<std::string> plain = {
        "ls", "dir", "cat", "type", "head", "tail", "wc", "grep", "rg", "pwd", "echo", "cd", "which",
        "stat", "du", "df", "tree", "diff", "sort", "uniq", "mkdir", "md", "touch", "cp", "copy",
        "mv", "move", "ren", "rm", "del", "rmdir", "chmod", "pytest", "ctest", "cmake", "ninja", "tsc",
        "gcc", "g++", "cc", "c++", "clang", "clang++"};
    // They build what they are given; these flags make them run or load something else.
    static const std::set<std::string> compilers = {"gcc", "g++", "cc", "c++", "clang", "clang++"};
    static const std::vector<std::string> compilerRuns = {
        "-wrapper", "-fplugin", "-specs", "--specs", "-B", "-Wl,", "-Wa,", "-Wp,", "-Xlinker", "-Xclang",
        "-Xassembler", "-Xpreprocessor", "-fuse-ld", "--config", "-load", "-fpass-plugin", "--ld-path"};
    if (withSubcommand.count(program)) {
        // A flag before the subcommand (git -C elsewhere ...) changes what runs.
        if (!(words >> sub) || sub[0] == '-') return "exact:" + cmd;
        // gh's verbs differ in risk too: "always" for `gh issue comment` is not one for `gh issue close`.
        if (program == "gh") {
            std::string action;
            if (!(words >> action) || action[0] == '-') return "exact:" + cmd;
            return "cmd:gh " + sub + " " + action;
        }
        return "cmd:" + program + " " + sub;
    }
    if (plain.count(program)) {
        // A flag that runs another program or writes a file is approved only as written.
        for (std::string w; words >> w;) {
            // A grant for a program covers work in the folder, not a path that climbs out of it or names home.
            if (w[0] == '~') return "exact:" + cmd;
            // A wildcard in an absolute path (/*, /h*/me) can match any folder on the machine.
            const bool absolute = w[0] == '/' || (w.size() > 1 && w[1] == ':');
            if (absolute && w.find_first_of("*?[{") != std::string::npos) return "exact:" + cmd;
            for (size_t dots = w.find(".."); dots != std::string::npos; dots = w.find("..", dots + 1)) {
                // C:..\x climbs from the drive's current folder.
                const bool starts = dots == 0 || w[dots - 1] == '/' || w[dots - 1] == '\\' || w[dots - 1] == '=' ||
                                    w[dots - 1] == ':';
                const size_t next = dots + 2;
                if (starts && (next == w.size() || w[next] == '/' || w[next] == '\\')) return "exact:" + cmd;
            }
            // A response file holds more flags; -o../x climbs without a path of its own.
            if (compilers.count(program) && (w[0] == '@' || w.find("..") != std::string::npos)) return "exact:" + cmd;
            if (w.size() < 2) continue;
#ifdef _WIN32
            if (program == "sort" && w[0] == '/' && (w[1] == 'o' || w[1] == 'O')) return "exact:" + cmd;
#endif
            if (w[0] != '-') continue;
            const bool longOpt = w[1] == '-';
            bool risky = false;
            if (program == "rg") {
                risky = w.rfind("--pre", 0) == 0 || w.rfind("--hostname-bin", 0) == 0;
            } else if (program == "sort") {
                risky = (!longOpt && w.find('o') != std::string::npos) || detail::mayBeLongOption(w, "--output") ||
                        detail::mayBeLongOption(w, "--compress-program");
            } else if (program == "tree") {
                risky = (!longOpt && w.find('o') != std::string::npos) || detail::mayBeLongOption(w, "--output");
            } else if (program == "cmake") {
                risky = !longOpt && (w[1] == 'P' || w[1] == 'E' || w[1] == 'C');
            } else if (compilers.count(program)) {
                risky = std::any_of(compilerRuns.begin(), compilerRuns.end(),
                                    [&](const std::string& flag) { return w.rfind(flag, 0) == 0; });
            }
            if (risky) return "exact:" + cmd;
        }
        return "cmd:" + program;
    }
    // Interpreters, wrappers (env, xargs, sudo), a path to a program, VAR=x cmd.
    return "exact:" + cmd;
}
}  // namespace

} // namespace gaia
