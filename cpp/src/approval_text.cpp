// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

#include "gaia/approval_text.h"

#include <algorithm>
#include <array>
#include <cctype>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <utility>
#include <vector>

#include "gaia/file_tools.h"
#include "gaia/secrets.h"
#include "gaia/mcp_registry.h"
#include "gaia/media_tools.h"
#include "gaia/process.h"
#include "sha256.h"
#include "text_util.h"
#include "gaia/security.h"
#include "gaia/shell_guard.h"
#include "gaia/tool_access.h"
#include "gaia/utf8.h"
#include "gaia/visible_text.h"
#include "gaia/web_tools.h"

#ifndef _WIN32
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace gaia {

namespace {

std::string dumps(const json& j) { return j.dump(-1, ' ', false, json::error_handler_t::replace); }

std::string clip(const std::string& s, size_t n) { return s.size() <= n ? s : utf8Clip(s, n) + "…"; }

std::string argOf(const json& args, const char* key) {
    if (args.is_object() && args.contains(key) && args[key].is_string()) return args[key].get<std::string>();
    return "";
}

std::string counted(long long n, const char* one, const char* many) {
    return std::to_string(n) + " " + (n == 1 ? one : many);
}

std::string leafOf(const std::string& path) {
    const size_t cut = path.find_last_of("/\\");
    return cut == std::string::npos ? path : path.substr(cut + 1);
}

// What a finished call did, when its result is counts and flags and not text.
std::string outcomeOf(const std::string& tool, const json& r) {
    if (r.contains("error") || argOf(r, "status") == "error") return "";
    const std::string name = r.contains("path") && r["path"].is_string() ? leafOf(r["path"].get<std::string>()) : "the file";
    const auto number = [&r](const char* key) { return r.contains(key) && r[key].is_number_integer(); };
    if (tool == "file_edit" && number("replacements")) {
        return "Changed " + counted(r["replacements"].get<long long>(), "place", "places") + " in " + name;
    }
    if (tool == "file_write" && number("bytes_written") && number("file_bytes")) {
        return "Added " + counted(r["bytes_written"].get<long long>(), "byte", "bytes") + " to " + name;
    }
    if (tool == "file_write" && number("bytes_written")) {
        return "Saved " + name + " (" + counted(r["bytes_written"].get<long long>(), "byte", "bytes") + ")";
    }
    if (tool == "file_read" && number("lines")) {
        return "Read " + counted(r["lines"].get<long long>(), "line", "lines") + " from " + name;
    }
    if (tool == "file_search" && number("total")) {
        return "Found " + counted(r["total"].get<long long>(), "match", "matches");
    }
    if (tool == "file_search" && r.contains("largest_folders")) {
        return "Added up " + counted(r.value("files", 0LL), "file", "files") + ": " + r.value("size", "") +
               (r.contains("incomplete") ? " so far" : "");
    }
    if (tool == "bash_execute" && number("exit_code")) {
        if (r.value("timed_out", false)) return "Timed out";
        std::string said;
        for (const char* key : {"stdout", "stderr"}) {
            if (said.empty() && r.contains(key) && r[key].is_string()) said = r[key].get<std::string>();
        }
        const long long code = r["exit_code"].get<long long>();
        if (code == 0) return said.empty() ? "Finished with no output" : clip(said, 200);
        if (r.contains("expected_exit") && r["expected_exit"].is_string()) {
            return r["expected_exit"].get<std::string>() + " (exit " + std::to_string(code) + ")";
        }
        return "Failed (exit " + std::to_string(code) + ")" + (said.empty() ? "" : ": " + clip(said, 160));
    }
    if (tool == "web_fetch" && number("total_chars")) {
        return "Read " + counted(r["total_chars"].get<long long>(), "character", "characters") + " from the page";
    }
    const auto listed = [&r](const char* key) {
        return r.contains(key) && r[key].is_array() ? static_cast<long long>(r[key].size()) : 0LL;
    };
    if ((tool == "web_search" || tool == "search_skill_hub") && r.contains("results") && r["results"].is_array()) {
        const long long n = listed("results");
        const bool skills = tool == "search_skill_hub";
        if (n == 0) return skills ? "No skills found" : "No results found";
        return "Found " + (skills ? counted(n, "skill", "skills") : counted(n, "result", "results"));
    }
    if (tool == "insert_data" && number("inserted")) {
        return "Added " + counted(r["inserted"].get<long long>(), "row", "rows");
    }
    if (tool == "recall" && number("sensitive_withheld") && r["sensitive_withheld"] > 0) {
        const long long n = listed("memories");
        const auto held = counted(r["sensitive_withheld"].get<long long>(), "private memory", "private memories");
        return (n == 0 ? "" : counted(n, "memory", "memories") + ", ") + held + " not shown";
    }
    if (tool == "search_tools") {
        const long long tools = listed("tools"), skills = listed("skills");
        if (tools + skills == 0) return "Nothing matches";
        std::string found = tools ? counted(tools, "tool", "tools") : "";
        if (skills) found += (tools ? " and " : "") + counted(skills, "skill", "skills");
        return "Found " + found;
    }
    // Its message tells the model what to say next.
    if ((tool == "remember" || tool == "update_memory") && argOf(r, "status") == "skipped") return "Not saved to memory";
    if (argOf(r, "status") != "success") return "";
    static const std::map<std::string, std::string> skillVerbs = {
        {"load_skill", "Loaded"}, {"unload_skill", "Closed"}, {"install_skill", "Installed"}, {"remove_skill", "Removed"}};
    if (const auto verb = skillVerbs.find(tool); verb != skillVerbs.end()) {
        const std::string skill = argOf(r, "name");
        return verb->second + (skill.empty() ? " the skill" : " the " + clip(skill, 120) + " skill");
    }
    // A private memory gets a fixed sentence. The Agent UI words it the same way (event_narration.py).
    if (r.value("sensitive", json()) == true) {
        if (tool == "remember") return "Saved a private memory";
        if (tool == "update_memory") return "Updated a private memory";
        if (tool == "forget") return "Forgot a private memory";
    }
    if (tool == "remember" && argOf(r, "message").empty()) return "Saved to memory";
    if (tool == "update_memory" && argOf(r, "message").empty()) return "Updated the memory";
    if (tool == "forget") {
        const std::string text = argOf(r, "erased");
        return text.empty() ? "Forgot a memory" : "Forgot: " + clip(text, 180);
    }
    return "";
}

// "3 memories" for a result whose only news is a list; "" when it has none a person would know.
std::string countLine(const json& result) {
    static const std::vector<std::array<const char*, 3>> lists = {
        {"results", "result", "results"},       {"memories", "memory", "memories"},
        {"skills", "skill", "skills"},          {"tools", "tool", "tools"},
        {"automations", "automation", "automations"}, {"suggestions", "suggestion", "suggestions"},
        {"documents", "document", "documents"}, {"tables", "table", "tables"},
        {"files", "file", "files"},             {"matches", "match", "matches"},
        {"messages", "message", "messages"},    {"resources", "resource", "resources"},
        {"bookmarks", "bookmark", "bookmarks"}, {"rows", "row", "rows"},
        {"items", "item", "items"},             {"entries", "entry", "entries"}};
    for (const auto& [key, one, many] : lists) {
        if (!result.contains(key) || !result[key].is_array()) continue;
        const auto n = static_cast<long long>(result[key].size());
        return n == 0 ? std::string("No ") + many : counted(n, one, many);
    }
    return "";
}

// Set while building a prompt's uncut copy, which the terminal UI scrolls through.
thread_local bool tUncut = false;

struct UncutPrompt {
    UncutPrompt() { tUncut = true; }
    ~UncutPrompt() { tUncut = false; }
    UncutPrompt(const UncutPrompt&) = delete;
    UncutPrompt& operator=(const UncutPrompt&) = delete;
};

// The uncut copy is bounded too; past this its cut is announced like any other.
constexpr size_t kFullSummaryBytes = 256 * 1024;

// Cut to about n bytes and count what was left out: a bare "…" reads as the whole value.
std::string clipCounted(const std::string& s, size_t n) {
    if (tUncut || s.size() <= n) return s;
    size_t cut = n;
    while (cut > 0 && (static_cast<unsigned char>(s[cut]) & 0xC0) == 0x80) --cut;
    long long hidden = 0;
    for (size_t i = cut; i < s.size(); ++i) hidden += (static_cast<unsigned char>(s[i]) & 0xC0) != 0x80;
    return s.substr(0, cut) + "… [+" + counted(hidden, "more character", "more characters") + " not shown]";
}

// Up to 12 lines of text a call would write, indented, with the rest counted.
std::string shownBlock(const std::string& text) {
    constexpr size_t kLines = 12;
    std::string out;
    size_t lines = 0, start = 0;
    while (start < text.size()) {
        const size_t end = (std::min)(text.find('\n', start), text.size());
        if (++lines <= kLines || tUncut) {
            std::string line = text.substr(start, end - start);
            if (!line.empty() && line.back() == '\r') line.pop_back();
            std::string spaced;
            for (const char ch : line) spaced += ch == '\t' ? std::string("    ") : std::string(1, ch);
            out += "    " + clipCounted(visible(spaced), 200) + "\n";
        }
        start = end + 1;
    }
    if (lines > kLines && !tUncut) {
        out += "    … [+" + counted(static_cast<long long>(lines - kLines), "more line", "more lines") + " not shown]\n";
    }
    if (!out.empty()) out.pop_back();
    return out.empty() ? "    (nothing)" : out;
}

// The body of an approval prompt: what the call will do, with no tool name or JSON.
// The command keeps its line breaks; a path, URL or id is one line, so its
// own text can't add a line that reads as part of the card, and a joiner or
// mark in a name can't make it read as another.
std::string promptSummary(const std::string& tool, const json& args, bool inspectTarget = true) {
    const auto one = [&args](const char* key) { return visible(argOf(args, key), Shown::Name); };
    if (tool == kPathAccessPrompt) {
        const std::string kind = argOf(args, "kind");
        if (kind == "folder") return "Allow GAIA to use the folder " + one("path") + " and everything in it for this session?";
        if (kind == "files" && args.contains("paths") && args["paths"].is_array()) {
            std::string list;
            for (const auto& path : args["paths"]) {
                if (path.is_string()) list += "\n    " + visible(path.get<std::string>(), Shown::Name);
            }
            return "Allow GAIA to use these " + std::to_string(args["paths"].size()) + " files for this session?\n" + list;
        }
        if (kind == "file") return "Allow GAIA to use the file " + one("path") + " for this session?";
        return "Allow GAIA to use " + one("path") + " for this session?";
    }
    if (tool == "browser_login") return "Open " + one("url") + " for you to sign in and save the session encrypted?";
    if (tool == "browser_sessions") return "Read sites and dates of saved browser sign-ins into this chat?";
    if (tool == "browser_open" && args.contains("use_saved_login") && args["use_saved_login"] == true)
        return "Open " + one("url") + " with your saved sign-in and read the page into this chat?";
    if (tool == "browser_open") return "Open and read " + one("url") + "?";
    if (tool.rfind("browser_", 0) == 0 && args.contains("site")) {
        const auto site = one("site");
        if (tool == "browser_type") return "Enter " + one("text") + " in " + one("ref") + " on " + site +
            (args.contains("press_enter") && args["press_enter"] == true ? " and press Enter?" : "?");
        if (tool == "browser_click") return "Click " + one("ref") + " on " + site + "?";
        if (tool == "browser_find") return "Search " + site + " for " + one("text") + "?";
        if (tool == "browser_back") return "Go back from " + site + " and read the previous page?";
        return "Read the current page on " + site + "?";
    }
    if (tool == "sign_in_cli")
        return "Sign in to GitHub CLI on this PC with repository and organization read access? "
               "The repo scope also allows writing to repositories.\n" + visible(argOf(args, "command"), Shown::Command);
    if (isShellTool(tool)) return visible(argOf(args, "command"), Shown::Command);
    if (tool == "add_watch_directory")
        return "Index " + one("directory") + " and its subfolders now and before each turn in this chat? "
               "New and changed documents can be sent to the configured models.";
    if (tool == "download_file")
        return "Download " + one("url") + " to a new file at " + one("path") +
               "? Only save files from sources you trust.";
    if (tool == "file_write") {
        if (args.contains("from_document")) {
            return "Save all indexed text from " + one("from_document") + " to " + one("path") +
                   "? This replaces any existing destination file.";
        }
        const auto append = args.is_object() ? args.find("append") : args.end();
        const bool adds = append != args.end() && append->is_boolean() && append->get<bool>();
        const std::string content = argOf(args, "content");
        if (!adds) return one("path") + "\n\nWhat will be saved:\n" + shownBlock(content);
        const auto newLine = args.find("new_line");
        const bool breaks = newLine != args.end() && newLine->is_boolean() && newLine->get<bool>();
        if (!inspectTarget) {
            return one("path") + (breaks ? "\n\nAppend on a new line:\n" : "\n\nAppend to the end:\n") +
                   shownBlock(content);
        }
        const FileIOTools::AppendLanding landing = FileIOTools::appendLanding(argOf(args, "path"), content, breaks);
        if (!landing.fileHasText) return one("path") + "\n\nWhat will be added to the end:\n" + shownBlock(content);
        return one("path") + "\n\nThe file ends with:\n" + shownBlock(landing.lastLine) +
               (landing.newLine ? "\n\nWhat will be added on a new line:\n"
                                : "\n\nWhat will be added to the end of that line:\n") +
               shownBlock(content);
    }
    if (tool == kWriteFilesPrompt && args.is_object() && args.contains("files") && args["files"].is_array()) {
        std::string out = counted(static_cast<long long>(args["files"].size()), "new file", "new files") + " in " + one("folder");
        for (const auto& file : args["files"]) {
            const bool adds = file.is_object() && file.value("append", false);
            out += "\n\n" + visible(leafOf(argOf(file, "path")), Shown::Name) + (adds ? " (added to the end):\n" : ":\n") +
                   shownBlock(argOf(file, "content"));
        }
        return out;
    }
    if (tool == "file_edit") {
        return one("path") + "\n\nBefore:\n" + shownBlock(argOf(args, "old_string")) + "\n\nAfter:\n" +
               shownBlock(argOf(args, "new_string"));
    }
    if (tool == "web_fetch") {
        const std::string passed = WebTools::forwardedUrl(argOf(args, "url"));
        return passed.empty() ? one("url") : "Send " + visible(passed, Shown::Name) + " to another site: " + one("url");
    }
    if (tool == "bookmark") {
        if (argOf(args, "action") == "remove") return "Remove the saved bookmark for " + one("path") + "?";
        if (argOf(args, "action") == "add")
            return "Save a bookmark across chats for " + one("path") + "?\n" + one("label");
        return "Read saved file and folder bookmarks into this chat?";
    }
    if (argOf(args, "scope") == "saved") {
        const std::string table = one("table_name");
        if (tool == "drop_table") return "Permanently delete saved table " + table + " and all its rows from this PC?";
        if (tool == "create_table") return "Create saved table " + table + " for future chats on this PC?\n" + one("columns");
        if (tool == "insert_data")
            return "Append these rows to saved table " + table + " for future chats on this PC?\n" +
                   shownBlock(argOf(args, "data"));
        if (tool == "query_data" || tool == "list_tables")
            return std::string(tool == "list_tables" ? "List saved tables and columns" : "Read saved tables") +
                   " on this PC? Results go to the chat model, which may run in the cloud." +
                   (tool == "query_data" ? "\n" + one("sql") : "");
    }
    if (tool == "run_skill_tool" && args.contains("_shown")) {
        const CardCall card = cardCall(tool, args);
        // The skill's own text is the decision: the email as it will go out.
        if (const std::string exact = argOf(card.args, "_exact_text"); !exact.empty()) return shownBlock(exact);
        json rest = card.args;
        for (const char* marker : {"_risk_note", "_needs_person", "_site", "_new_files"}) rest.erase(marker);
        const std::string site = argOf(card.args, "_site");
        return "Run " + visible(card.tool, Shown::Name) + (site.empty() ? "" : " on " + visible(site, Shown::Name)) + "?\n" +
               shownBlock(dumps(rest));
    }
    if (tool == "run_skill_tool")
        return "Run Python code from installed skill " + one("skill") + " for tool " + one("tool") +
               "? It runs with your account's access to files and the network. Results go to the chat model.\n" +
               shownBlock(args.contains("arguments") ? dumps(args["arguments"]) : "{}");
    if (tool == "capture_skill")
        return "Save a skill for future chats. Its instructions can influence later answers. Name: " +
               one("name") + "\nSource:\n" + shownBlock(argOf(args, "source"));
    if (tool == "install_skill")
        return "Install this skill for future chats: " + one("name") + " " + one("version");
    if (tool == "remove_skill")
        return "Permanently delete the installed skill and its files: " + one("name");
    if (tool == "open_url") return one("url");
    if (tool == "web_search") return one("query");
    if (tool.rfind("git_", 0) == 0) {
        return "This repository's own git settings name a program for git to start. Run git here anyway?";
    }
    if (tool == "list_connected_mailboxes" || tool == "check_mailbox_access" || tool == "list_inbox" ||
        tool == "search_email" || tool == "read_email" || tool == "get_thread" ||
        tool == "list_mail_folders" || tool == "list_waiting_on_you") {
        std::string action = tool;
        std::replace(action.begin(), action.end(), '_', ' ');
        std::string text = "Use the mailbox to " + action +
                           ". Results go to the chat model, which may run in the cloud.";
        for (const auto& [key, value] : args.items()) {
            text += "\n" + visible(key, Shown::Name) + ": " +
                    visible(value.is_string() ? value.get<std::string>() : dumps(value), Shown::Line);
        }
        return text;
    }
    if (tool == "read_clipboard") return "Share the clipboard text with the chat model. It may contain private data.";
    if (tool == "notify_desktop") return "Show a GAIA desktop notification: " + one("title") + " - " + one("message");
    if (tool == "list_windows") return "Share window titles and process IDs with the chat model.";
    if (tool == "write_clipboard") return "Replace the clipboard contents with " + one("text");
    if (tool == "take_screenshot") {
        const std::string to = one("output_path");
        return to.empty() ? "The whole screen" : "The whole screen, saved to " + to;
    }
    if (tool == "transcribe_media" || tool == "refine_transcript" || tool == "analyze_transcript" ||
        tool == "export_transcript") {
        const auto output = one("output_path");
        if (tool == "transcribe_media" && MediaTools::onlineRecording(argOf(args, "file_path")))
            return "Download this public recording and send its audio to the speech model? " + one("file_path") +
                   ". Save the transcript and timings to " + (output.empty() ? "recording.txt" : output);
        std::string action = tool == "transcribe_media" ? "Send this recording to the speech model: " + one("file_path")
            : tool == "export_transcript" ? "Export subtitles or text from " + one("transcript_path")
            : "Send the full timed transcript to the chat model: " + one("transcript_path");
        return action + (output.empty() ? ". Save beside the source." : ". Save to " + output) +
            (tool == "transcribe_media" || tool == "refine_transcript" ? " Also save segment timings." : "");
    }
    if (tool == "dictate_document") {
        std::string message = "Read aloud " + one("file_path");
        if (one("form") != "as_written") message += ". The chat model may rewrite it for listening";
        if (!one("output_path").empty()) message += ". Save audio and any listening script to " + one("output_path");
        return message;
    }
    if (tool == "text_to_speech") {
        const std::string to = one("output_path");
        return to.empty() ? "Generate speech" : "Save speech to " + to;
    }
    if (tool == "edit_image" || tool == "upscale_image") {
        const bool edit = tool == "edit_image";
        const auto model = one("model");
        const auto n = args.find("n");
        const auto count = n != args.end() && n->is_number_integer() ? n->get<long long>() : 1;
        std::string text = "Read " + one("image_path") + " with local " +
                           (model.empty() ? (edit ? "Flux-2-Klein-4B" : "RealESRGAN-x4plus") : model);
        if (!edit) return text + " and save an upscaled copy";
        return text + " and save " + counted(count, "edited image", "edited images") + "\n" +
               clipCounted(visible(argOf(args, "prompt"), Shown::Line), 600);
    }
    if (tool == "generate_3d_model") {
        const auto model = one("model");
        return "Read " + one("image_path") + " and save a GLB model with local " +
               (model.empty() ? "TRELLIS-3D" : model);
    }
    if (tool == "generate_image" || tool == "generate_music" || tool == "generate_sound_effect") {
        const std::string to = one(tool == "generate_image" ? "output_path" : "save_to");
        const std::string p = clipCounted(visible(argOf(args, "prompt"), Shown::Line), 600);
        return to.empty() ? p : p + "\nSaved to " + to;
    }
    // An MCP server names its own tools, so the name is coded like any other field.
    std::string name = visible(tool, Shown::Name);
    std::replace(name.begin(), name.end(), '_', ' ');
    std::string out = "Use " + name;
    if (args.is_object()) {
        for (const auto& [key, value] : args.items()) {
            if (value.is_string() && value.get<std::string>().find('\n') != std::string::npos) {
                out += "\n" + visible(key, Shown::Name) + ":\n" + shownBlock(value.get<std::string>());
                continue;
            }
            const std::string text = value.is_string() ? value.get<std::string>() : dumps(value);
            out += "\n" + visible(key, Shown::Name) + ": " + clipCounted(visible(text, Shown::Line), 300);
        }
    }
    return out;
}

}  // namespace

CardCall cardCall(const std::string& tool, const json& args) {
    if (tool != "run_skill_tool" || !args.is_object() || !args.contains("_shown") || !args["_shown"].is_object())
        return {tool, args};
    return {argOf(args, "skill") + "/" + argOf(args, "tool"), args["_shown"]};
}

std::string savedFileOf(const CardCall& call) {
    if (call.tool == "file_write" || call.tool == "file_edit") return argOf(call.args, "path");
    if (call.tool.find('/') == std::string::npos) return "";
    const std::string output = argOf(call.args, "output_path");
    const bool changesDeck = call.tool == "slide-decks/add_slide" || call.tool == "slide-decks/update_slide";
    return output.empty() && changesDeck ? argOf(call.args, "deck_path") : output;
}

std::string approvalSummary(const std::string& tool, const json& args, const std::string& shellNote) {
    // The person reads the summary as the card's body, so the warning goes under the command.
    return promptSummary(tool, args) + (shellNote.empty() ? "" : "\n\n" + visible(shellNote, Shown::Line));
}

namespace {

std::pair<std::string, std::string> approvalText(const std::string& tool, const json& args, bool inspectTarget,
                                                 bool* cut = nullptr) {
    std::string body = promptSummary(tool, args, inspectTarget);
    std::string uncut;
    {
        UncutPrompt scope;
        uncut = promptSummary(tool, args, inspectTarget);
    }
    if (cut) *cut = uncut != body && uncut.size() > kFullSummaryBytes;
    std::string full = uncut == body ? "" : clipCounted(uncut, kFullSummaryBytes);
    return {std::move(body), std::move(full)};
}

}  // namespace

std::string approvalFullSummary(const std::string& tool, const json& args, bool* cut) {
    return approvalText(tool, args, true, cut).second;
}

std::pair<std::string, std::string> fileApprovalText(const std::string& tool, const json& args, bool* cut) {
    return approvalText(tool, args, false, cut);
}

std::string forwardingQuestion(const json& args) {
    const std::string url = argOf(args, "url");
    return "Send " + visible(WebTools::forwardedUrl(url), Shown::Name) + " to another site? GAIA would fetch " +
           visible(url, Shown::Name);
}

std::string forwardingNote(const std::string& url) {
    const std::string passed = WebTools::forwardedUrl(url);
    if (passed.empty()) return "";
    const size_t from = url.find("://") + 3;
    std::string site = url.substr(from, url.find_first_of("/?#", from) - from);
    if (const size_t at = site.rfind('@'); at != std::string::npos) site.erase(0, at + 1);
    return "This sends " + visible(passed, Shown::Name) + " to " + visible(site, Shown::Name) + ", another site.";
}

std::string toolRisk(const std::string& tool) {
    if (isShellTool(tool) || tool.rfind("git_", 0) == 0) return "execute";
    return readsOnly(tool) ? "read" : "write";
}

std::string grantLabel(const std::string& key) {
    for (const char* tool : {"bash_execute:", "wait_for_condition:"}) {
        const std::string shell = tool;
        if (key.rfind(shell, 0) != 0) continue;
        const std::string scope = key.substr(shell.size());
        static const std::map<std::string, std::string> languages = {{"python", "Python"}, {"node", "JavaScript"},
            {"perl", "Perl"}, {"ruby", "Ruby"}, {"php", "PHP"}, {"rscript", "R"}};
        if (scope.rfind("chat:", 0) == 0) {
            const auto language = languages.find(scope.substr(5));
            return "Run " + (language != languages.end() ? language->second + " code" : visible(scope.substr(5), Shown::Name) + " commands") +
                   ", which can read and change any file you can, start other programs and use the internet";
        }
        if (scope.rfind("cmd:", 0) == 0) return "Run " + visible(scope.substr(4), Shown::Name) + " commands";
        if (scope.rfind("exact:", 0) == 0) return "Run `" + visible(scope.substr(6), Shown::Name) + "`";
    }
    // A connector tool's chat-only key: mcp:<server>:<tool> (mcpGrantKey in tool_registry.cpp).
    if (key.rfind("mcp:", 0) == 0) {
        const std::string rest = key.substr(4);
        const size_t sep = rest.find(':');
        const std::string server = visible(rest.substr(0, sep), Shown::Name);
        const std::string tool = sep == std::string::npos ? "" : visible(rest.substr(sep + 1), Shown::Name);
        return tool.empty() ? server : tool + " (" + server + ")";
    }
    const std::string family = std::string(FileIOTools::kFileChangeFamily) + ":";
    if (key.rfind(family, 0) == 0 && key.size() >= family.size() + 2) {
        const std::string folder = key.substr(family.size(), key.size() - family.size() - 2);
        return "changes to files in " + visible(std::filesystem::u8path(folder).make_preferred().u8string(), Shown::Name);
    }
    for (const auto& [grant, words] : {std::pair<const char*, const char*>{FileIOTools::kNewFilesFamily, "new files in "},
                                       {FileIOTools::kFileReadsFamily, "reading files in "}}) {
        const std::string start = std::string(grant) + ":";
        if (key.rfind(start, 0) != 0 || key.size() < start.size() + 2) continue;
        const std::string folder = key.substr(start.size(), key.size() - start.size() - 2);
        return words + visible(std::filesystem::u8path(folder).make_preferred().u8string(), Shown::Name);
    }
    // The words the Agent UI saved an "always" under before (_FAMILY_TOOLS in tool_grants.py), so it still counts.
    for (const auto& [tool, words] : {std::pair<const char*, const char*>{"read_clipboard", "reading your clipboard"},
                                      {"write_clipboard", "replacing your clipboard"},
                                      {"list_windows", "listing your open windows"},
                                      {"notify_desktop", "desktop notifications"}}) {
        if (key.substr(0, key.find(':')) == tool) return words;
    }
    if (key == "run_skill_tool:send-email/create_draft") return "new drafts in your mailbox";
    if (key == "run_skill_tool:slide-decks/update_deck_prefs") return "changes to your saved deck style";
    const size_t colon = key.find(':');
    if (colon != std::string::npos) {
        const std::string scope = key.substr(colon + 1);
        if (scope.rfind("site:", 0) == 0) {
            return "Use GAIA Browser on " + visible(scope.substr(5), Shown::Name);
        }
    }
    return "Use " + visible(key.substr(0, colon), Shown::Name);
}

namespace {
// script_preview.py's caps: lines and characters shown, and bytes read at all.
constexpr size_t kScriptShownLines = 400;
constexpr size_t kScriptShownChars = 48000;
constexpr size_t kScriptMaxBytes = 1000000;

json unreadableScript(const char* why) { return {{"unreadable", why}}; }

// Why GAIA can't vouch for a Python run. `environment` is kept to three causes, each with the whole script
// shown or no file at all and no variables changed: a virtual environment, a real Python program (not a
// launcher) GAIA could have changed, with a script, or a file beside the program named after a standard
// module. Every other doubt is `file`, which can never be allowed.
enum class Unsure { File, Environment };

// The one rule for an `environment` card: false keeps it deny-only. True would let one with its whole file
// shown be allowed once (never always), with its warning.
constexpr bool kEnvironmentUnsureAllowsOnce = false;

// The most doubtful paths a card names; more than this and it is a `file` card naming none.
constexpr size_t kMaxUnsurePaths = 5;

json unsureScript(Unsure why, const std::vector<std::filesystem::path>& doubts = {}) {
    json paths = json::array();
    if (doubts.size() <= kMaxUnsurePaths) {
        for (const auto& d : doubts) paths.push_back(d.u8string());
    }
    if (why == Unsure::Environment && !paths.empty()) {
        return {{"unsure", true}, {"unsure_reason", "environment"}, {"unsure_paths", paths}};
    }
    json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    if (!paths.empty()) file["unsure_paths"] = paths;
    return file;
}

// A variable name a card shows: the same rule as the readers' (call_risk.py, permissionPrompts.core.ts).
bool variableName(const std::string& name) {
    return !name.empty() && name.size() <= 64 && !(name[0] >= '0' && name[0] <= '9') &&
           std::all_of(name.begin(), name.end(), [](char c) {
               return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
           });
}

// The variable a `file` card names as why it is in doubt, or "".
std::string unsureVariable(const json& script) {
    const auto reason = script.find("unsure_reason"), name = script.find("unsure_variable");
    if (reason == script.end() || *reason != "file" || name == script.end() || !name->is_string()) return "";
    return variableName(name->get<std::string>()) ? name->get<std::string>() : "";
}

// An `environment` card names 1 to 5 whole paths in `unsure_paths`; any other shape is deny-only.
bool unsurePathsValid(const json& script) {
    const auto it = script.find("unsure_paths");
    if (it == script.end() || !it->is_array() || it->empty() || it->size() > kMaxUnsurePaths) return false;
    for (const auto& p : *it) {
        if (!p.is_string() || p.get<std::string>().empty()) return false;
    }
    return true;
}

// A PEP 263 coding line (first or second line) naming anything but UTF-8 or ASCII: Python would
// decode the file differently from the text shown.
bool foreignCoding(const std::string& data) {
    size_t start = 0;
    for (int n = 0; n < 2 && start < data.size(); ++n) {
        const size_t end = data.find_first_of("\r\n", start);
        const std::string line = data.substr(start, end == std::string::npos ? std::string::npos : end - start);
        const size_t hash = line.find_first_not_of(" \t\f");
        if (hash != std::string::npos && line[hash] == '#') {
            for (size_t at = line.find("coding", hash); at != std::string::npos; at = line.find("coding", at + 1)) {
                size_t i = at + 6;
                if (i >= line.size() || (line[i] != ':' && line[i] != '=')) continue;
                for (++i; i < line.size() && (line[i] == ' ' || line[i] == '\t');) ++i;
                std::string name;
                for (; i < line.size(); ++i) {
                    const unsigned char c = static_cast<unsigned char>(line[i]);
                    if (!std::isalnum(c) && c != '-' && c != '_' && c != '.') break;
                    name += c == '_' ? '-' : static_cast<char>(std::tolower(c));
                }
                if (name.empty()) continue;
                return !(name == "utf-8" || name == "utf8" || name.rfind("utf-8-", 0) == 0 || name == "ascii" ||
                         name == "us-ascii");
            }
        } else if (hash != std::string::npos) {
            return false;  // code on the first line: the second can't declare one
        }
        if (end == std::string::npos) break;
        start = end + (data[end] == '\r' && end + 1 < data.size() && data[end + 1] == '\n' ? 2 : 1);
    }
    return false;
}

// Python runs a file holding a zip archive or compiled bytecode as that, whatever its name.
bool compiledOrZipped(const std::string& data) {
    if (data.find("PK\x05\x06") != std::string::npos || data.rfind("PK\x03\x04", 0) == 0) return true;
    if (data.size() < 4 || data[2] != '\r' || data[3] != '\n') return false;
    const unsigned magic = static_cast<unsigned char>(data[0]) | (static_cast<unsigned char>(data[1]) << 8);
    return magic >= 0x0B00 && magic < 0x1200;  // CPython 3's .pyc magic numbers
}

// Up to kScriptMaxBytes + 1 bytes of a regular file; refuses a FIFO or device without blocking on it.
json readScriptBytes(const std::filesystem::path& path, std::string& data) {
#ifdef _WIN32
    std::error_code ec;
    if (!std::filesystem::exists(path, ec)) return unreadableScript(ec ? "unreadable" : "missing");
    if (!std::filesystem::is_regular_file(path, ec)) return unreadableScript("unreadable");
    std::ifstream in(path, std::ios::binary);
    if (!in) return unreadableScript("unreadable");
    data.assign(kScriptMaxBytes + 1, '\0');
    in.read(data.data(), static_cast<std::streamsize>(data.size()));
    if (in.bad()) return unreadableScript("unreadable");
    data.resize(static_cast<size_t>(in.gcount()));
#else
    const int fd = ::open(path.c_str(), O_RDONLY | O_NONBLOCK | O_NOCTTY | O_CLOEXEC);
    if (fd < 0) return unreadableScript(errno == ENOENT ? "missing" : "unreadable");
    struct stat st {};
    if (::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        ::close(fd);
        return unreadableScript("unreadable");
    }
    data.assign(kScriptMaxBytes + 1, '\0');
    size_t got = 0;
    while (got < data.size()) {
        const ssize_t n = ::read(fd, data.data() + got, data.size() - got);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) {
            ::close(fd);
            return unreadableScript("unreadable");
        }
        if (n == 0) break;
        got += static_cast<size_t>(n);
    }
    ::close(fd);
    data.resize(got);
#endif
    return json();
}

json readScriptPreview(const std::filesystem::path& path, std::string* digest = nullptr) {
    // A credential file stays closed, as script_path_refusal() keeps it on the Python agent.
    if (!credentialFileReason(path.u8string()).empty()) return unreadableScript("unreadable");
    std::string data;
    if (json refused = readScriptBytes(path, data); !refused.is_null()) return refused;
    if (data.size() > kScriptMaxBytes) return unreadableScript("too_large");
    if (digest) {
        Sha256 hash;
        hash.update(data.data(), data.size());
        *digest = hash.hex();
    }
    if (compiledOrZipped(data)) return unreadableScript("not_text");
    if (data.rfind("\xEF\xBB\xBF", 0) == 0) data.erase(0, 3);
    if (foreignCoding(data)) return unreadableScript("not_text");
    std::vector<std::string> lines;
    std::string line;
    for (size_t i = 0; i < data.size();) {
        const auto [cp, len] = decodeUtf8At(data, i);
        if (len == 0 || cp == 0) return unreadableScript("not_text");
        if (cp == '\n' || cp == '\r') {
            lines.push_back(line);
            line.clear();
            i += (cp == '\r' && i + 1 < data.size() && data[i + 1] == '\n') ? 2 : 1;
            continue;
        }
        line.append(data, i, len);
        i += len;
    }
    if (!line.empty()) lines.push_back(line);
    std::vector<std::string> shown;
    size_t chars = 0;
    for (size_t n = 0; n < lines.size() && n < kScriptShownLines; ++n) {
        size_t points = 0;
        for (size_t i = 0; i < lines[n].size(); i += (std::max)(decodeUtf8At(lines[n], i).second, size_t{1})) ++points;
        chars += points + 1;
        if (chars > kScriptShownChars) break;
        shown.push_back(lines[n]);
    }
    if (!lines.empty() && shown.empty()) return unreadableScript("too_large");
    std::string text;
    for (size_t n = 0; n < shown.size(); ++n) text += (n ? "\n" : "") + shown[n];
    return {{"text", text}, {"hidden_lines", lines.size() - shown.size()}};
}

bool pythonProgram(const std::string& word) {
    const std::string name = detail::programName(word);
    if (name == "py") return true;
    size_t i = name.rfind("python", 0) == 0 ? 6 : name.rfind("pypy", 0) == 0 ? 4 : std::string::npos;
    if (i == std::string::npos) return false;
    while (i < name.size() && (std::isdigit(static_cast<unsigned char>(name[i])) || name[i] == '.')) ++i;
    if (i < name.size() && name[i] == 'w') ++i;
    return i == name.size();
}

// `py` picks its interpreter from the script's first line, so which program runs it isn't the card's.
bool pythonLauncher(const std::string& word) {
    const std::string name = detail::programName(word);
    return name == "py" || name == "pyw";
}

// A program named like Python that isn't a plain pythonX.Y, such as python3.13t or python3-dbg: its
// options read as CPython's, but this can't vouch for what the build loads.
bool unfamiliarPython(const std::string& word) {
    const std::string name = detail::programName(word);
    return !pythonLauncher(word) && (name.rfind("python", 0) == 0 || name.rfind("pypy", 0) == 0) &&
           !pythonProgram(word);
}

// Whether a word may name Python or a Python file: a program, a .py file, or a command string holding one.
bool mentionsPython(const std::string& word) {
    const std::string w = detail::lowerAscii(word);
    return pythonProgram(word) || w.find("python") != std::string::npos || w.find("pypy") != std::string::npos ||
           w.find(".py") != std::string::npos;
}

bool assignment(const std::string& w) {
    const size_t eq = w.find('=');
    if (eq == std::string::npos || eq == 0) return false;
    for (size_t i = 0; i < eq; ++i) {
        const unsigned char c = static_cast<unsigned char>(w[i]);
        if (!(std::isalnum(c) || c == '_') || (i == 0 && std::isdigit(c))) return false;
    }
    return true;
}

// Programs that run another program, a command string or a Python file named later on their line.
bool runsOthers(const std::string& program) {
    static const std::vector<std::string> kRunners = {
        "env", "sudo", "doas", "su", "runuser", "timeout", "gtimeout", "nice", "ionice", "nohup", "time", "exec", "command",
        "builtin", "xargs", "stdbuf", "chrt", "taskset", "caffeinate", "arch", "watch", "strace", "ltrace", "gdb",
        "lldb", "valgrind", "perf", "flock", "setsid", "script", "unbuffer", "parallel", "entr", "watchexec",
        "hyperfine", "uv", "uvx", "poetry", "pipenv", "pdm", "hatch", "rye", "conda", "mamba", "micromamba",
        "pixi", "pipx", "pyenv", "tox", "nox", "bash", "sh", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "pwsh",
        "powershell", "cmd", "eval", "source", ".", "ssh", "find", "sg", "chroot", "firejail", "systemd-run",
        "wsl", "start", "call", "pytest", "py.test", "coverage", "ipython", "jupyter", "scons", "invoke"};
    return std::find(kRunners.begin(), kRunners.end(), program) != kRunners.end();
}

// Programs that run what a pipe hands them and that the shell guard doesn't read as shells.
bool readsCommandsFromPipe(const std::string& program) {
    static const std::vector<std::string> kReaders = {"fish", "csh", "tcsh", "pwsh", "powershell", "cmd",
                                                      "parallel", "at", "batch"};
    return std::find(kReaders.begin(), kReaders.end(), detail::programName(program)) != kReaders.end();
}

// Modules `-m` may run on a card: they run no other file and no code handed to them.
bool knownSafeModule(const std::string& module) {
    static const std::vector<std::string> kModules = {"http.server", "json.tool", "base64",
                                                      "calendar",    "uuid",      "platform", "sysconfig"};
    return std::find(kModules.begin(), kModules.end(), module) != kModules.end();
}

bool allDigits(const std::string& s) {
    return !s.empty() && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c); });
}

// The arguments an allowed module may take. http.server only serves files: a port and where to listen,
// what to serve and which protocol; anything else (such as running scripts later) is refused.
bool knownSafeModuleArgs(const std::string& module, const std::vector<std::string>& args) {
    if (module == "json.tool") {
        // At most one file to read, and flags that only shape the output: an outfile would be a write.
        size_t files = 0;
        for (const auto& a : args) {
            if (a == "--sort-keys" || a == "--no-ensure-ascii" || a == "--json-lines" || a == "--tab" ||
                a == "--no-indent" || a == "--compact" || a == "-h" || a == "--help") {
                continue;
            }
            if (a.empty() || a[0] == '-' || ++files > 1) return false;
        }
        return true;
    }
    if (module != "http.server") return true;
    bool port = false;
    for (size_t i = 0; i < args.size(); ++i) {
        const std::string& a = args[i];
        if (allDigits(a) && !port) {
            port = true;
            continue;
        }
        bool matched = false;
        for (const char* opt : {"-b", "--bind", "-d", "--directory", "-p", "--protocol"}) {
            const std::string o = opt;
            if (a == o) {
                if (++i >= args.size()) return false;
                matched = true;
                break;
            }
            if (o.size() > 2 && a.rfind(o + "=", 0) == 0) {
                matched = true;
                break;
            }
        }
        if (!matched) return false;
    }
    return true;
}

// A -X option Python takes without loading anything more: tracing, warnings and limits only.
bool knownSafeXOption(const std::string& value) {
    const size_t eq = value.find('=');
    const std::string name = value.substr(0, eq);
    const std::string arg = eq == std::string::npos ? "" : value.substr(eq + 1);
    static const std::vector<std::string> kBare = {"utf8", "dev", "importtime", "faulthandler", "tracemalloc",
                                                   "warn_default_encoding"};
    static const std::vector<std::string> kNumber = {"utf8", "importtime", "tracemalloc", "int_max_str_digits"};
    if (eq == std::string::npos) return std::find(kBare.begin(), kBare.end(), name) != kBare.end();
    return allDigits(arg) && std::find(kNumber.begin(), kNumber.end(), name) != kNumber.end();
}

// A -W filter that is only an action: a category in the filter is imported by name.
bool knownSafeWarningFilter(const std::string& value) {
    static const std::vector<std::string> kActions = {"default", "error", "ignore", "always", "all", "module", "once"};
    return std::find(kActions.begin(), kActions.end(), value) != kActions.end();
}

bool pythonFileWord(const std::string& word) {
    const std::string w = detail::lowerAscii(word);
    for (const char* ext : {".py", ".pyw", ".pyc", ".pyz", ".zip"}) {
        if (detail::endsWith(w, ext)) return true;
    }
    return false;
}

enum class PyRun { None, File, NoFile, Unsure };

// What one segment's words run: a Python file (`script`), Python with no file (-c, -m `module`, --version),
// something GAIA can't pin to one file, or no Python at all.
struct SegmentRun {
    PyRun kind = PyRun::None;
    std::string script, module;
    std::vector<std::string> moduleArgs;
    std::string interpreter;  // the program word that names Python
    bool assigns = false;     // a `VAR=` ahead of the program
    bool unfamiliar = false;  // a Python build this can't vouch for
    bool safePath = false;    // -P or -I: the program's folder isn't searched for modules
    bool noUserSite = false;  // -s or -I: the user's site-packages aren't read
    std::string program;      // the word the shell runs, past assignments and bare wrappers
    Unsure why = Unsure::File;
};

// Whether a glob in `word` could name a Python program: the shell picks the program as it runs.
bool globMatches(const std::string& pattern, const std::string& name) {
    size_t p = 0, n = 0, star = std::string::npos, mark = 0;
    while (n < name.size()) {
        if (p < pattern.size() && pattern[p] == '[') {
            const size_t close = pattern.find(']', p + 2);
            if (close == std::string::npos) return true;  // unreadable: assume it matches
            bool in = false;
            const bool negate = pattern[p + 1] == '!' || pattern[p + 1] == '^';
            for (size_t q = p + 1 + (negate ? 1 : 0); q < close; ++q) {
                if (q + 2 < close && pattern[q + 1] == '-') {
                    in = in || (name[n] >= pattern[q] && name[n] <= pattern[q + 2]);
                    q += 2;
                } else {
                    in = in || pattern[q] == name[n];
                }
            }
            if (in != negate) {
                p = close + 1;
                ++n;
                continue;
            }
        } else if (p < pattern.size() && (pattern[p] == '?' || pattern[p] == name[n])) {
            ++p;
            ++n;
            continue;
        } else if (p < pattern.size() && pattern[p] == '*') {
            star = p++;
            mark = n;
            continue;
        }
        if (star == std::string::npos) return false;
        p = star + 1;
        n = ++mark;
    }
    while (p < pattern.size() && pattern[p] == '*') ++p;
    return p == pattern.size();
}

bool globCouldNamePython(const std::string& word) {
    if (word.find_first_of("*?[") == std::string::npos) return false;
    const size_t slash = word.find_last_of("/\\");
    const std::string base = slash == std::string::npos ? word : word.substr(slash + 1);
    if (base.find_first_of("*?[") == std::string::npos) return true;  // a folder picked by the glob
    std::vector<std::string> names = {"python", "python2", "python3", "pythonw", "py", "pypy", "pypy3",
                                      "python2.7", "python3-dbg", "python3d"};
    for (int minor = 0; minor <= 30; ++minor) {
        const std::string v = "python3." + std::to_string(minor);
        names.insert(names.end(), {v, v + "t", v + "d", v + "-dbg"});
    }
    for (const auto& n : names) {
        if (globMatches(base, n) || globMatches(base, n + ".exe")) return true;
    }
    return false;
}

SegmentRun classifySegment(const std::vector<std::string>& words) {
    SegmentRun run;
    const auto unsure = [&run] {
        run.kind = PyRun::Unsure;
        return run;
    };
    size_t i = 0;
    const auto skipAssignments = [&] {
        for (; i < words.size() && assignment(words[i]); ++i) run.assigns = true;
    };
    skipAssignments();
    // Bare wrappers that only run the rest, by name and with no options of their own.
    for (bool wrapped = true; wrapped && i < words.size();) {
        wrapped = false;
        const std::string& w = words[i];
        if ((w == "env" || w == "time" || w == "exec" || w == "nohup" || w == "command") && i + 1 < words.size() &&
            words[i + 1][0] != '-') {
            ++i;
            if (w == "env") skipAssignments();
            wrapped = true;
        }
    }
    if (i >= words.size()) return run;
    run.program = words[i];
    // A program word the shell expands picks its program as it runs: never vouched for.
    if (words[i] != "[" && words[i] != "[[" && words[i].find_first_of("*?[") != std::string::npos) return unsure();
    const std::string program = detail::programName(words[i]);
    const auto restMentions = [&] {
        for (size_t j = i + 1; j < words.size(); ++j) {
            if (mentionsPython(words[j])) return true;
        }
        return false;
    };
    if (pythonLauncher(words[i])) return unsure();
    run.unfamiliar = unfamiliarPython(words[i]);
    if (!pythonProgram(words[i]) && !run.unfamiliar) {
        // A .py file run by itself picks its interpreter from its first line.
        if (detail::endsWith(program, ".py") || detail::endsWith(program, ".pyw")) return unsure();
        if (runsOthers(program) || mentionsPython(program)) {
            for (size_t j = i + 1; j < words.size(); ++j) {
                if (globCouldNamePython(words[j])) return unsure();
            }
            if (!restMentions()) return run;
            return unsure();
        }
        return run;
    }
    run.interpreter = words[i];
    // CPython's own option parsing: c and m end it; W and X take the rest of their word or the next.
    bool info = false;
    for (++i; i < words.size(); ++i) {
        const std::string& w = words[i];
        if (w == "-") return unsure();  // the program comes from stdin
        if (w == "--") {
            if (i + 1 >= words.size()) return unsure();
            run.kind = PyRun::File;
            run.script = words[i + 1];
            return run;
        }
        if (w.size() < 2 || w[0] != '-') {
            run.kind = PyRun::File;
            run.script = w;
            return run;
        }
        if (w[1] == '-') {
            if (w == "--help" || w == "--version" || w.rfind("--help-", 0) == 0) {
                info = true;
                continue;
            }
            // `never` would run stale bytecode for a source that changed.
            if (w == "--check-hash-based-pycs" && i + 1 < words.size() &&
                (words[i + 1] == "default" || words[i + 1] == "always")) {
                ++i;
                continue;
            }
            return unsure();
        }
        for (size_t k = 1; k < w.size(); ++k) {
            const char c = w[k];
            if (c == 'c') {
                run.kind = PyRun::NoFile;
                return run;
            }
            if (c == 'm') {
                if (k + 1 < w.size()) {
                    run.module = w.substr(k + 1);
                } else if (++i < words.size()) {
                    run.module = words[i];
                } else {
                    return unsure();
                }
                run.moduleArgs.assign(words.begin() + static_cast<std::ptrdiff_t>(i) + 1, words.end());
                run.kind = PyRun::NoFile;
                return run;
            }
            if (c == 'W' || c == 'X') {
                std::string value = w.substr(k + 1);
                if (value.empty()) {
                    if (++i >= words.size()) return unsure();
                    value = words[i];
                }
                if (c == 'X' ? !knownSafeXOption(value) : !knownSafeWarningFilter(value)) return unsure();
                break;
            }
            if (c == 'I') run.safePath = run.noUserSite = true;
            if (c == 'P') run.safePath = true;
            if (c == 's') run.noUserSite = true;
            if (c == 'h' || c == 'V' || c == '?') {
                info = true;
                continue;
            }
            // -i reads more code from stdin once the script ends; -x skips the line a coding comment would be judged by.
            if (std::strchr("bBdEIOPqRsStuv", c) == nullptr) return unsure();
        }
    }
    if (!info) return unsure();  // no file: the program comes from stdin
    run.kind = PyRun::NoFile;
    return run;
}

// `command` without output redirections to a plain file (`> out.txt`, `2>>log`, `>&2`), so the
// split can read the rest. Input redirections stay, and so does any target with quotes or expansions.
std::string dropOutputRedirects(const std::string& command) {
    std::string out;
    char quote = 0;
    for (size_t i = 0; i < command.size(); ++i) {
        const char c = command[i];
        if (quote) {
            if (c == quote) quote = 0;
            out += c;
            continue;
        }
        if (c == '"' || c == '\'') {
            quote = c;
            out += c;
            continue;
        }
        const bool wordStart = i == 0 || std::string(" \t;|&").find(command[i - 1]) != std::string::npos;
        if (wordStart) {
            size_t j = i;
            while (j < command.size() && std::isdigit(static_cast<unsigned char>(command[j]))) ++j;
            if (j == i && j < command.size() && command[j] == '&' && j + 1 < command.size() && command[j + 1] == '>') ++j;
            if (j < command.size() && command[j] == '>') {
                ++j;
                if (j < command.size() && (command[j] == '>' || command[j] == '|')) ++j;
                size_t target = j;
                if (target < command.size() && command[target] == '&') {
                    ++target;
                    const size_t digits = target;
                    while (target < command.size() && (std::isdigit(static_cast<unsigned char>(command[target])) ||
                                                       command[target] == '-')) {
                        ++target;
                    }
                    if (target > digits) {
                        out += ' ';
                        i = target - 1;
                        continue;
                    }
                } else {
                    while (target < command.size() && (command[target] == ' ' || command[target] == '\t')) ++target;
                    const size_t from = target;
                    static const std::string kSpecial = " \t;|&<>()'\"`$\\{}*?[]~!";
                    while (target < command.size() && kSpecial.find(command[target]) == std::string::npos) ++target;
                    if (target > from) {
                        out += ' ';
                        i = target - 1;
                        continue;
                    }
                }
            }
        }
        out += c;
    }
    return out;
}

// The separators between a split line's segments (";", "|", "&&", "||") and each segment's own text.
// Only for a line splitShellCommand() accepted, so quotes are plain and balanced.
void segmentSeparators(const std::string& line, std::vector<std::string>& seps, std::vector<std::string>& raws) {
    char quote = 0;
    std::string current;
    for (size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        if (quote) {
            if (c == quote) quote = 0;
            current += c;
            continue;
        }
        if (c == '\'' || c == '"') {
            quote = c;
            current += c;
            continue;
        }
        const bool dbl = i + 1 < line.size() && line[i + 1] == c;
        if (c == ';' || c == '|' || (c == '&' && dbl)) {
            seps.push_back(c == ';' ? ";" : dbl ? std::string(2, c) : "|");
            raws.push_back(current);
            current.clear();
            if (dbl) ++i;
            continue;
        }
        current += c;
    }
    raws.push_back(current);
}

// Stands in for a quoted program name while a line is split; its number is its place in the line.
constexpr const char* kQuotedProgram = "gaiaQuotedProgram";

// Whether a quoted program name is that program and nothing more: no character bash or the split reads, and
// no keyword or `NAME=` that reading it unquoted would take for something else.
bool literalProgramName(const std::string& name) {
    if (name.empty()) return false;
    for (const char c : name) {
        const unsigned char u = static_cast<unsigned char>(c);
        if (u < 0x20 || u >= 0x7f || std::strchr("$`\\!*?[]{}~%^;|&<>#'\"", c)) return false;
    }
    const size_t eq = name.find('=');
    if (eq != std::string::npos && eq < name.find('/')) return false;
    static const std::vector<std::string> kKeywords = {"if", "then", "elif", "else", "fi", "for", "select", "while",
                                                       "until", "do", "done", "case", "esac", "in", "function",
                                                       "time", "coproc"};
    return std::find(kKeywords.begin(), kKeywords.end(), name) == kKeywords.end();
}

// `command` with each program name that is one quoted, literal word replaced by its stand-in, `names` getting
// the names in order. Any other quoted program name stays, and splitShellCommand() refuses it.
std::string standInQuotedPrograms(const std::string& command, std::vector<std::string>& names) {
    if (command.find(kQuotedProgram) != std::string::npos) return command;
    std::string out;
    char quote = 0;
    bool starts = true;  // the next word starts a segment
    for (size_t i = 0; i < command.size(); ++i) {
        const char c = command[i];
        if (quote) {
            if (c == quote) quote = 0;
            out += c;
            continue;
        }
        if (c == '"' || c == '\'') {
            const size_t close = command.find(c, i + 1);
            if (starts && close != std::string::npos &&
                (close + 1 == command.size() || command[close + 1] == ' ' || command[close + 1] == '\t')) {
                const std::string name = command.substr(i + 1, close - i - 1);
                if (literalProgramName(name)) {
                    out += kQuotedProgram + std::to_string(names.size());
                    names.push_back(name);
                    i = close;
                    starts = false;
                    continue;
                }
            }
            quote = c;
        }
        if (c == ';' || c == '|' || c == '&') starts = true;
        else if (c != ' ' && c != '\t') starts = false;
        out += c;
    }
    return out;
}

// Puts the names back. False unless each stand-in is the first word of its own segment, in order.
bool restoreQuotedPrograms(const std::vector<std::string>& names, std::vector<std::vector<std::string>>& segments,
                           std::vector<std::string>& raws) {
    if (names.empty()) return true;
    size_t next = 0;
    for (size_t k = 0; k < segments.size(); ++k) {
        for (size_t w = 0; w < segments[k].size(); ++w) {
            std::string& word = segments[k][w];
            if (word.find(kQuotedProgram) == std::string::npos) continue;
            const size_t at = raws[k].find(word);
            if (w != 0 || next >= names.size() || word != kQuotedProgram + std::to_string(next) || at == std::string::npos) {
                return false;
            }
            const std::string& name = names[next++];
            // A name that isn't one plain word keeps its quotes, so a later split can't read it as several.
            const bool plain = std::all_of(name.begin(), name.end(), [](unsigned char c) {
                return std::isalnum(c) || std::strchr("_-./+", c);
            });
            raws[k].replace(at, word.size(), plain ? name : "\"" + name + "\"");
            word = name;
        }
    }
    return next == names.size();
}

bool programIsPythonInDisguise(const std::string& word, const std::string& cwd);

// Whether a program run by path, from a folder the line may have reached by then, is Python under
// another name. One named python is judged elsewhere.
bool runsDisguisedPython(const std::vector<ShellScriptInvocation>& ran) {
    return std::any_of(ran.begin(), ran.end(), [](const ShellScriptInvocation& r) {
        if (r.language != "file" || pythonProgram(r.word) || unfamiliarPython(r.word)) return false;
        // By links as the kernel opens it, and by name for a folder the line makes first.
        return programIsPythonInDisguise(r.word, r.cwd) || programIsPythonInDisguise(r.path, r.cwd);
    });
}

// Whether a program is run by path from a folder worked out while the line runs, so it can't be looked up.
bool runsUnseenProgram(const std::vector<ShellScriptInvocation>& ran) {
    return std::any_of(ran.begin(), ran.end(),
                       [](const ShellScriptInvocation& r) { return r.language == "file" && r.folderUnknown; });
}

std::vector<ShellScriptInvocation> programsRun(const std::string& command, const std::string& cwd,
                                               const std::map<std::string, std::string>& env) {
    std::vector<ShellScriptInvocation> ran;
    judgeShellCommandWithScripts(command, cwd, env, nullptr, &ran);
    return ran;
}

// Whether the shell guard finds Python somewhere on the line: a script handed to it, or an
// interpreter inside find -exec, eval or a variable. `besideRun`: so does anything it can't read.
// `piped`: so does a shell that reads its commands from a file.
bool guardSeesPython(const std::string& command, const std::string& cwd,
                     const std::map<std::string, std::string>& env, bool besideRun = false, bool piped = false) {
    std::vector<ShellScriptInvocation> ran;
    const ShellJudgement judged = judgeShellCommandWithScripts(command, cwd, env, nullptr, &ran);
    if (runsDisguisedPython(ran)) return true;
    if (besideRun && !judged.hidden.empty()) return true;
    for (const auto& [language, path] : judged.scripts) {
        if (language == "python" || (language == "file" && pythonFileWord(path))) return true;
        if (piped && language == "sh") return true;
    }
    for (const auto& line : judged.resolvedLines) {
        for (size_t from = 0; from < line.size();) {
            const size_t to = std::min(line.find_first_of(" \t", from), line.size());
            std::string word = line.substr(from, to - from);
            word.erase(std::remove(word.begin(), word.end(), '\''), word.end());
            word.erase(std::remove(word.begin(), word.end(), '"'), word.end());
            if (pythonProgram(word)) return true;
            from = to + 1;
        }
    }
    return !judged.hidden.empty() && mentionsPython(command);
}

#ifndef _WIN32
// Whether this process may write to `p` or any folder above it.
bool writableAlongPath(const std::filesystem::path& p) {
    for (std::filesystem::path at = p; !at.empty(); at = at.parent_path()) {
        if (::access(at.c_str(), W_OK) == 0) return true;
        if (at == at.parent_path()) break;
    }
    return false;
}
#endif

// Python takes its site-packages from a pyvenv.cfg beside the interpreter or one folder up.
bool inVirtualEnv(const std::filesystem::path& interpreter) {
    std::error_code a, b;
    const std::filesystem::path bin = interpreter.parent_path();
    return std::filesystem::exists(bin / "pyvenv.cfg", a) || std::filesystem::exists(bin.parent_path() / "pyvenv.cfg", b) ||
           a || b;
}

// The folder holding a virtual environment's pyvenv.cfg, for the card to name.
[[maybe_unused]] std::filesystem::path virtualEnvFolder(const std::filesystem::path& interpreter) {
    std::error_code ec;
    const std::filesystem::path bin = interpreter.parent_path();
    return std::filesystem::exists(bin / "pyvenv.cfg", ec) ? bin : bin.parent_path();
}

std::mutex& startupProbeMutex() {
    static std::mutex m;
    return m;
}

PythonStartupProbe& startupProbeSlot() {
    static PythonStartupProbe probe;
    return probe;
}

PythonStartupProbe startupProbe() {
    std::lock_guard<std::mutex> lock(startupProbeMutex());
    return startupProbeSlot();
}

// What GAIA can say of the interpreter a run starts: a plain one it can't have written, one in a virtual
// environment whose real program it can't have written, a real Python program (not a launcher) that GAIA
// could have changed, or one it can't vouch for at all.
enum class Interpreter { Plain, VirtualEnv, Writable, Untrusted };

#ifndef _WIN32
// A launcher script (a pyenv, asdf or mise shim) picks the program it runs itself.
bool startsAsScript(const std::filesystem::path& p) {
    std::ifstream in(p, std::ios::binary);
    char head[2] = {0, 0};
    in.read(head, 2);
    return !in || (head[0] == '#' && head[1] == '!');
}

bool interpreterWritable(const std::filesystem::path& p) {
    const auto check = startupProbe().writable;
    return check ? check(p.u8string()) : writableAlongPath(p);
}

Interpreter judgeInterpreterFile(const std::filesystem::path& named, std::vector<std::filesystem::path>& doubts) {
    namespace fs = std::filesystem;
    std::error_code ec;
    const fs::path real = fs::canonical(named, ec);
    // A launcher picks the program it runs itself: a script (pyenv, asdf), or a link to a program
    // not named python (mise).
    if (ec || startsAsScript(real) || real.filename().u8string().rfind("python", 0) != 0) {
        return Interpreter::Untrusted;
    }
    fs::path program = real;
    bool writable = interpreterWritable(real);
#ifdef __APPLE__
    // /usr/bin/python3 is a shim that runs the developer folder's Python (Xcode, often the user's own).
    if (real.parent_path() == "/usr/bin") {
        if (!getEnvVar("DEVELOPER_DIR").empty()) return Interpreter::Untrusted;
        const fs::path selected = "/var/db/xcode_select_link";
        const fs::path tools = fs::exists(selected, ec) ? selected : fs::path("/Library/Developer/CommandLineTools");
        const fs::path ran = fs::canonical(tools / "usr" / "bin" / real.filename(), ec);
        if (ec || startsAsScript(ran) || ran.filename().u8string().rfind("python", 0) != 0) return Interpreter::Untrusted;
        program = ran;
        writable = writable || interpreterWritable(ran);
    }
#endif
    const fs::path asNamed = named.lexically_normal();
    const bool venvNamed = inVirtualEnv(asNamed);
    const bool venvReal = inVirtualEnv(real);
    // A virtual environment's folder decides what Python loads however the program is judged, and so
    // does the link the command named.
    const auto addEnvironment = [&] {
        doubts.push_back(program);
        if (venvNamed) doubts.push_back(virtualEnvFolder(asNamed));
        if (venvReal && (!venvNamed || virtualEnvFolder(real) != virtualEnvFolder(asNamed))) {
            doubts.push_back(virtualEnvFolder(real));
        }
        std::error_code dirEc;
        const fs::path namedDir = fs::canonical(asNamed.parent_path(), dirEc);
        if (dirEc || namedDir / asNamed.filename() != real) doubts.push_back(asNamed);
    };
    if (writable) {
        addEnvironment();
        return Interpreter::Writable;
    }
    if (venvNamed || venvReal) {
        addEnvironment();
        return Interpreter::VirtualEnv;
    }
    if (interpreterWritable(asNamed)) {
        doubts.push_back(asNamed);
        return Interpreter::Writable;
    }
    return Interpreter::Plain;
}
#endif

// The interpreter `word` names, standing in `folder`, as the shell finds it. `doubts` gets the paths an
// `environment` card would name: the program GAIA could have changed, or a virtual environment.
Interpreter judgeInterpreter(const std::string& word, const std::filesystem::path& folder,
                             std::vector<std::filesystem::path>& doubts) {
    namespace fs = std::filesystem;
#ifdef _WIN32
    // Under Git Bash: a path's owner can't be read here, and a bare name is found as the shell finds it.
    // Only an install under Program Files or Windows is out of the user's reach; any other is in doubt.
    (void)folder;
    if (word.find_first_of("/\\") != std::string::npos) return Interpreter::Untrusted;
    const std::string found = findProgramOnPath(word);
    if (found.empty()) return Interpreter::Plain;  // not found: the shell refuses to run it
    std::error_code ec;
    const fs::path real = fs::weakly_canonical(fs::u8path(found), ec);
    if (ec || inVirtualEnv(real)) return Interpreter::Untrusted;
    const std::string lower = detail::lowerAscii(real.generic_u8string());
    for (const char* var : {"ProgramFiles", "ProgramFiles(x86)", "SystemRoot"}) {
        const std::string root = detail::lowerAscii(fs::u8path(getEnvVar(var)).generic_u8string());
        if (root.size() > 3 && lower.rfind(root + "/", 0) == 0) return Interpreter::Plain;
    }
    doubts.push_back(real);
    return Interpreter::Writable;
#else
    std::error_code ec;
    if (word.find('/') != std::string::npos) {
        if (word[0] == '~') return Interpreter::Untrusted;
        return judgeInterpreterFile(fs::u8path(word).is_absolute() ? fs::u8path(word) : folder / fs::u8path(word), doubts);
    }
    // A bare name is looked up on PATH as GAIA inherited it; a session that changed PATH is refused before this.
    const std::string path = startupProbe().searchPath.value_or(getEnvVar("PATH"));
    size_t from = 0;
    while (true) {
        const size_t to = std::min(path.find(':', from), path.size());
        const std::string dir = path.substr(from, to - from);
        if (dir.empty() || !fs::u8path(dir).is_absolute()) return Interpreter::Untrusted;  // the working folder is searched
        const fs::path candidate = fs::u8path(dir) / fs::u8path(word);
        if (::access(candidate.c_str(), X_OK) == 0 && fs::is_regular_file(candidate, ec)) {
            return judgeInterpreterFile(candidate, doubts);
        }
        if (to >= path.size()) return Interpreter::Plain;  // not found: the shell refuses to run it
        from = to + 1;
    }
#endif
}

// Whether the session changed any exported variable beyond a few that only shape output. Anything
// else may steer which Python runs or what it loads (PYTHON*, PATH, HOME, loader and toolchain variables).
// `named` gets one a card can name, or "": one Python or the loader reads, else the first.
bool sessionChangedVariables(const std::map<std::string, std::string>& env, std::string& named) {
    const auto rank = [](const std::string& name) {
        return name.rfind("PYTHON", 0) == 0  ? 0
               : name == "PATH"              ? 1
               : name.rfind("LD_", 0) == 0   ? 2
               : name.rfind("DYLD_", 0) == 0 ? 3
               : name == "HOME"              ? 4
                                             : 5;
    };
    static const std::vector<std::string> kHarmless = {"TERM",  "COLUMNS",   "LINES", "NO_COLOR", "CLICOLOR",
                                                       "PAGER", "GIT_PAGER", "LESS",  "TZ"};
    bool changed = false;
    for (const auto& [name, value] : env) {
        if (std::find(kHarmless.begin(), kHarmless.end(), name) != kHarmless.end()) continue;
        // The session gives a shell with no HOME the user's profile folder; that one is GAIA's own.
        if (name == "HOME" && getEnvVar("HOME").empty() && !shellHomeFallback().empty() &&
            std::filesystem::u8path(value) == std::filesystem::u8path(shellHomeFallback())) {
            continue;
        }
        changed = true;
        if (variableName(name) && (named.empty() || rank(name) < rank(named))) named = name;
    }
    return changed;
}

// The user's own site-packages folders holding start-up code Python runs before any program: a .pth file,
// usercustomize or sitecustomize. One too big or unreadable counts. GAIA can write there, and the card
// can't show that code.
std::vector<std::filesystem::path> userSitesRunningCode() {
    namespace fs = std::filesystem;
    std::vector<fs::path> bases;
    const std::optional<std::vector<std::string>> forTests = startupProbe().userSiteBases;
    if (forTests) {
        for (const auto& base : *forTests) bases.push_back(fs::u8path(base));
    } else if (const std::string base = getEnvVar("PYTHONUSERBASE"); !base.empty()) {
        bases.push_back(fs::u8path(base));
    }
#ifdef _WIN32
    if (const std::string appdata = getEnvVar("APPDATA"); !forTests && !appdata.empty()) {
        bases.push_back(fs::u8path(appdata) / "Python");
    }
#else
    // A shell started with no HOME gets the profile folder, so Python finds its user site there.
    const std::string home = !getEnvVar("HOME").empty() ? getEnvVar("HOME") : shellHomeFallback();
    if (!forTests && !home.empty()) {
        bases.push_back(fs::u8path(home) / ".local");
        bases.push_back(fs::u8path(home) / "Library" / "Python");
    }
#endif
    std::vector<fs::path> sites;
    std::error_code ec;
    for (const auto& base : bases) {
        sites.push_back(base / "lib" / "python" / "site-packages");
        for (fs::directory_iterator it(base, ec), end; !ec && it != end; it.increment(ec)) {
            const fs::path at = it->path();
            sites.push_back(at / "site-packages");                    // Windows: Python3X\site-packages
            sites.push_back(at / "lib" / "python" / "site-packages");  // macOS framework: X.Y/lib/python
        }
        ec.clear();
        for (fs::directory_iterator it(base / "lib", ec), end; !ec && it != end; it.increment(ec)) {
            sites.push_back(it->path() / "site-packages");  // lib/pythonX.Y/site-packages
        }
        ec.clear();
    }
    std::vector<fs::path> running;
    for (const auto& site : sites) {
        std::error_code e;
        if (!fs::is_directory(site, e) || std::find(running.begin(), running.end(), site) != running.end()) continue;
        size_t seen = 0;
        bool runs = false;
        for (fs::directory_iterator it(site, e), end; !runs && !e && it != end; it.increment(e)) {
            const std::string name = detail::lowerAscii(it->path().filename().u8string());
            runs = ++seen > 20000 || detail::endsWith(name, ".pth") || name.rfind("usercustomize", 0) == 0 ||
                   name.rfind("sitecustomize", 0) == 0;
        }
        if (runs || e) running.push_back(site);
    }
    return running;
}

bool standardModule(const std::string& name) {
    static const std::vector<std::string> kNames = {
#include "python_stdlib_names.inc"
    };
    return std::find(kNames.begin(), kNames.end(), name) != kNames.end();
}

// A file name Python's import system would load as a module: source, bytecode or a compiled extension
// (name.cpython-312-darwin.so and name.abi3.so end in .so too).
bool importableFile(const std::string& name) {
    const std::string lower = detail::lowerAscii(name);
    for (const char* ext : {".py", ".pyc", ".pyo", ".pyw", ".so", ".pyd"}) {
        if (detail::endsWith(lower, ext)) return true;
    }
    return false;
}

// Whether Python could import `dir` as a package: an `__init__` of any kind, or any module file in it.
// Unreadable counts as a package.
bool importablePackage(const std::filesystem::path& dir) {
    namespace fs = std::filesystem;
    std::error_code ec;
    size_t seen = 0;
    for (fs::directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec)) {
        if (++seen > 20000) return true;
        const std::string name = it->path().filename().u8string();
        if (name.rfind("__init__", 0) == 0 || importableFile(name)) return true;
    }
    return static_cast<bool>(ec);
}

// Whether `folder`, first on Python's search path, holds a module or package named after a standard
// module, which Python would import in its place (traceback and warnings load late, on an error).
// `except` is the program's own file, which the card shows. `found` gets up to one more than the most
// paths a card names; a folder GAIA can't read is a shadow with none.
bool folderShadowsStandardModules(const std::filesystem::path& folder, const std::string& except = "",
                                  std::vector<std::filesystem::path>* found = nullptr) {
    namespace fs = std::filesystem;
    std::error_code ec;
    size_t seen = 0;
    bool shadows = false;
    const auto add = [&](const fs::path& p) {
        shadows = true;
        if (found && found->size() <= kMaxUnsurePaths &&
            std::find(found->begin(), found->end(), p) == found->end()) {
            found->push_back(p);
        }
    };
    for (fs::directory_iterator it(folder, ec), end; !ec && it != end; it.increment(ec)) {
        if (++seen > 20000) {
            if (found) found->resize(kMaxUnsurePaths + 1);
            return true;
        }
        const std::string name = it->path().filename().u8string();
        if (name == except) continue;
        const size_t dot = name.find('.');
        const std::string stem = dot == std::string::npos ? name : name.substr(0, dot);
        if (stem.empty() || !standardModule(stem)) continue;
        std::error_code a;
        const bool dir = it->is_directory(a);
        if (a || (dir && dot == std::string::npos && importablePackage(it->path())) || (!dir && importableFile(name))) {
            add(it->path());
        }
    }
    if (ec && found) found->resize(kMaxUnsurePaths + 1);
    return shadows || static_cast<bool>(ec);
}

// Whether `-m` standing in `folder` could import a file from it: Python looks there first, so any
// module, compiled extension or package in the folder may stand in for one the run imports.
bool folderShadowsModules(const std::filesystem::path& folder, const std::string& module,
                          std::vector<std::filesystem::path>* found = nullptr) {
    namespace fs = std::filesystem;
    std::error_code ec;
    bool shadows = false;
    const auto add = [&](const fs::path& p) {
        shadows = true;
        if (found && found->size() <= kMaxUnsurePaths) found->push_back(p);
    };
    const std::string first = module.substr(0, module.find('.'));
    if (first.empty()) return true;
    if (fs::exists(folder / fs::u8path(first), ec) || ec) add(folder / fs::u8path(first));
    size_t seen = 0;
    for (fs::directory_iterator it(folder, ec), end; !ec && it != end; it.increment(ec)) {
        if (++seen > 20000) {
            if (found) found->resize(kMaxUnsurePaths + 1);
            return true;
        }
        const std::string name = it->path().filename().u8string();
        if (name == first) continue;
        std::error_code a;
        if (importableFile(name) || (it->is_directory(a) && importablePackage(it->path())) || a) add(it->path());
    }
    if (ec && found) found->resize(kMaxUnsurePaths + 1);
    return shadows || static_cast<bool>(ec);
}

// A path the kernel resolves inside the process that opens it (/dev/stdin, /dev/fd/N, /proc/self/...),
// so GAIA reading it reads something other than what Python will.
bool processRelativePath(const std::filesystem::path& p) {
    const std::string s = p.generic_u8string();
    return s == "/dev" || s == "/proc" || s.rfind("/dev/", 0) == 0 || s.rfind("/proc/", 0) == 0;
}

struct PythonRun {
    PyRun kind = PyRun::None;
    std::filesystem::path file;  // for File: absolute, links resolved, as the kernel will open it
    Unsure why = Unsure::File;   // for Unsure
    bool environment = false;    // a File whose start-up is in `environment` doubt
    std::vector<std::filesystem::path> doubts;  // the paths in doubt its card names
    std::string variable;                       // for Unsure: the variable the session changed, if that is why
    bool unseenProgram = false;  // for None: runs a program from a folder worked out while the line runs
};

// Whether the program a segment runs is Python under another name: a file whose real name is
// python*, or, for a path, one whose first line is a #! naming python. Unreadable paths count.
bool programIsPythonInDisguise(const std::string& word, const std::string& cwd) {
    namespace fs = std::filesystem;
    if (word.empty() || word == "[" || word == "[[") return false;
    std::error_code ec;
    const auto pythonNamed = [](const fs::path& p) {
        const std::string name = detail::lowerAscii(p.filename().u8string());
        return name.rfind("python", 0) == 0 || name.rfind("pypy", 0) == 0;
    };
    if (word.find_first_of("/\\") == std::string::npos) {
        // A bare name: what PATH finds, by its real name only (a console script such as pip stays itself).
#ifdef _WIN32
        const std::string found = findProgramOnPath(word);
#else
        std::string found;
        const std::string path = startupProbe().searchPath.value_or(getEnvVar("PATH"));
        for (size_t from = 0; found.empty() && from <= path.size();) {
            const size_t to = std::min(path.find(':', from), path.size());
            const fs::path candidate = fs::u8path(path.substr(from, to - from)) / fs::u8path(word);
            if (to > from && ::access(candidate.c_str(), X_OK) == 0 && fs::is_regular_file(candidate, ec)) {
                found = candidate.u8string();
            }
            from = to + 1;
        }
#endif
        if (found.empty()) return false;
        const fs::path real = fs::canonical(fs::u8path(found), ec);
        return !ec && pythonNamed(real);
    }
    if (word[0] == '~') return true;
    fs::path named = fs::u8path(word);
    if (!named.is_absolute()) {
        if (cwd.empty()) return true;
        named = fs::u8path(cwd) / named;
    }
    if (!fs::exists(named, ec)) return static_cast<bool>(ec);
    const fs::path real = fs::canonical(named, ec);
    if (ec) return true;
    if (pythonNamed(real)) return true;
    if (fs::is_directory(real, ec)) return false;
    std::ifstream in(real, std::ios::binary);
    if (!in) return true;
    std::string first(256, '\0');
    in.read(&first[0], static_cast<std::streamsize>(first.size()));
    first.resize(static_cast<size_t>(in.gcount()));
    if (first.rfind("#!", 0) != 0) return false;
    first = detail::lowerAscii(first.substr(0, first.find_first_of("\r\n")));
    return first.find("python") != std::string::npos || first.find("pypy") != std::string::npos;
}

// The one Python file `command` runs, standing in `cwd` with `env` exported. Unsure whenever the
// file, or what Python loads at start, isn't certain: anything but leading `cd x &&` before the run,
// a second Python run, an unread word, a variable on the run or one the session changed, an
// interpreter GAIA could have written, the user's start-up files, a shell that isn't POSIX, or a
// shape this doesn't know.
PythonRun analyzePythonRun(const std::string& command, const std::string& cwd,
                           const std::map<std::string, std::string>& env, bool posixShell) {
    namespace fs = std::filesystem;
    PythonRun none, unsure, environment;
    unsure.kind = environment.kind = PyRun::Unsure;
    environment.why = Unsure::Environment;
    // For a line with no Python run found on it.
    const auto withoutRun = [&]() -> PythonRun {
        if (guardSeesPython(command, cwd, env)) return unsure;
        none.unseenProgram = runsUnseenProgram(programsRun(command, cwd, env));
        return none.unseenProgram && mentionsPython(command) ? unsure : none;
    };
    // cmd.exe reads quotes and `cd` differently and runs a python.bat in the folder first.
    if (!posixShell) return mentionsPython(command) ? unsure : withoutRun();
    std::vector<std::string> quoted;
    const std::string line = dropOutputRedirects(dropQuietRedirects(standInQuotedPrograms(command, quoted), true));
    std::vector<std::vector<std::string>> segments;
    if (!splitShellCommand(line, true, segments)) return mentionsPython(command) ? unsure : withoutRun();
    std::vector<std::string> seps, raws;
    segmentSeparators(line, seps, raws);
    if (raws.size() != segments.size()) return mentionsPython(command) ? unsure : withoutRun();
    if (!restoreQuotedPrograms(quoted, segments, raws)) return mentionsPython(command) ? unsure : withoutRun();

    std::vector<SegmentRun> runs;
    size_t at = segments.size(), count = 0;
    for (size_t k = 0; k < segments.size(); ++k) {
        runs.push_back(classifySegment(segments[k]));
        if (runs.back().kind != PyRun::None) {
            at = k;
            ++count;
        } else if (programIsPythonInDisguise(runs.back().program, cwd)) {
            return unsure;  // ./tool with a python #!, or a link to python under another name
        } else if (!quoted.empty() && segments[k][0] != "cd" &&
                   std::any_of(segments[k].begin(), segments[k].end(), mentionsPython)) {
            return unsure;  // on a line with a quoted name, a program that speaks of Python may run it; cd runs none
        }
    }
    if (count == 0) return withoutRun();
    if (count > 1) return unsure;
    // The card shows one run, so nothing beside it may start Python too, in whichever folder the line has
    // reached. Commands joined by pipes are judged as one; what the run's output is piped to must only read, below.
    const std::vector<ShellScriptInvocation> ran = programsRun(command, cwd, env);
    if (runsDisguisedPython(ran) || runsUnseenProgram(ran)) return unsure;
    for (size_t k = 0; k < segments.size(); ++k) {
        std::string group;
        size_t joined = 0;
        bool shellFromPipe = false;
        for (; k < segments.size() && k != at; ++k) {
            group += (joined ? " | " : "") + detail::trimAllSpace(raws[k]);
            shellFromPipe = shellFromPipe ||
                            (joined && (readsCommandsFromPipe(runs[k].program) ||
                                        // Behind sudo or timeout too; `grep fish` only reads.
                                        (std::any_of(segments[k].begin(), segments[k].end(), readsCommandsFromPipe) &&
                                         !isReadOnlyShellCommand(detail::trimAllSpace(raws[k]), true, cwd))));
            ++joined;
            if (k >= seps.size() || seps[k] != "|") break;
        }
        if (joined && (shellFromPipe || guardSeesPython(group, cwd, env, true, joined > 1))) return unsure;
    }
    const SegmentRun& run = runs[at];
    if (run.kind == PyRun::Unsure) return run.why == Unsure::Environment ? environment : unsure;
    if (cwd.empty()) return unsure;
    // Start-up GAIA can't vouch for and that can never be allowed: a variable on the run or from the
    // session, a build it doesn't know, or the user's own start-up files.
    if (run.assigns || run.unfamiliar || sessionChangedVariables(env, unsure.variable)) return unsure;
    if (!run.noUserSite) {
        const std::vector<fs::path> sites = userSitesRunningCode();
        // A relative PYTHONUSERBASE gives no whole path to name.
        if (std::all_of(sites.begin(), sites.end(), [](const fs::path& p) { return p.is_absolute(); })) {
            unsure.doubts = sites;
        }
        if (!sites.empty()) return unsure;
    }

    // Where the run starts: only `cd <folder> &&` segments ahead of it move there.
    std::error_code ec;
    fs::path folder = fs::absolute(fs::u8path(cwd), ec);  // as the shell spells it, links kept, until every cd is read
    if (ec) return unsure;
    const bool cdPath = !getEnvVar("CDPATH").empty() || env.count("CDPATH");
    for (size_t k = 0; k < segments.size(); ++k) {
        const auto& words = segments[k];
        const std::string program = detail::lowerAscii(words[0]);
        const bool moves = program == "cd" || program == "pushd" || program == "popd" || program == "chdir";
        // On a line with a quoted name, what follows the run must only read; `folder` has every cd by then.
        if (k > at && !quoted.empty() &&
            !isReadOnlyShellCommand(detail::trimAllSpace(raws[k]), true, folder.u8string())) {
            return unsure;
        }
        if (k == at || (!moves && k > at)) continue;
        // Only `cd` itself moves the shell; `CD` is another program.
        if (!moves || words[0] != "cd" || k > at || seps[k] != "&&" || words.size() != 2 || words[1].empty() ||
            words[1][0] == '-' || words[1][0] == '~' || cdPath) {
            return unsure;
        }
        // bash's cd folds `..` by the name written; the kernel by the folder it reaches. They must agree.
        const fs::path target = fs::u8path(words[1]).is_absolute() ? fs::u8path(words[1]) : folder / fs::u8path(words[1]);
        std::error_code a, b;
        const fs::path byName = fs::canonical(target.lexically_normal(), a);
        const fs::path byLinks = fs::canonical(target, b);
        if (a || b || byName != byLinks || !fs::is_directory(byName, a)) return unsure;
        folder = target.lexically_normal();
    }
    folder = fs::weakly_canonical(folder, ec);
    if (ec) return unsure;
    // What the run's output is piped to runs beside it, so it must only read.
    for (size_t k = at; k < seps.size() && seps[k] == "|"; ++k) {
        if (!isReadOnlyShellCommand(detail::trimAllSpace(raws[k + 1]), true, folder.u8string())) return unsure;
    }

    std::vector<fs::path> doubts;
    const Interpreter interpreter = judgeInterpreter(run.interpreter, folder, doubts);
    if (interpreter == Interpreter::Untrusted) return unsure;
    bool loadsOther = interpreter == Interpreter::VirtualEnv || interpreter == Interpreter::Writable;

    if (run.kind == PyRun::NoFile) {
        // With no file to show, nothing on the card speaks for a program GAIA could have changed.
        if (interpreter == Interpreter::Writable) return unsure;
        PythonRun noFile;
        noFile.kind = PyRun::NoFile;
        if (!run.module.empty()) {
            if (!knownSafeModule(run.module) || !knownSafeModuleArgs(run.module, run.moduleArgs)) return unsure;
            for (const auto& arg : run.moduleArgs) {
                if (pythonFileWord(arg)) return unsure;
            }
            if (!run.safePath && folderShadowsModules(folder, run.module, &doubts)) loadsOther = true;
        } else if (!run.safePath && folderShadowsStandardModules(folder, "", &doubts)) {
            loadsOther = true;  // -c, or --version, starts in the folder
        }
        if (!loadsOther) return noFile;
        if (doubts.empty() || doubts.size() > kMaxUnsurePaths) return unsure;
        environment.doubts = doubts;
        return environment;
    }
    const std::string& script = run.script;
    if (script.empty() || script[0] == '~' || script.find_first_of("*?[") != std::string::npos) return unsure;
    const fs::path named = fs::u8path(script).is_absolute() ? fs::u8path(script) : folder / fs::u8path(script);
    if (processRelativePath(named.lexically_normal())) return unsure;
    PythonRun file;
    file.kind = PyRun::File;
    file.file = fs::weakly_canonical(named, ec);
    if (ec || processRelativePath(file.file)) return unsure;
    // Python searches the script's own folder first, by its real path.
    if (!run.safePath) {
        const std::string own = file.file.filename().u8string();
        const bool byReal = folderShadowsStandardModules(file.file.parent_path(), own, &doubts);
        const bool byName = folderShadowsStandardModules(named.lexically_normal().parent_path(),
                                                         named.lexically_normal().filename().u8string(), &doubts);
        loadsOther = loadsOther || byReal || byName;
    }
    if (loadsOther && (doubts.empty() || doubts.size() > kMaxUnsurePaths)) return unsure;
    file.environment = loadsOther;
    file.doubts = doubts;
    return file;
}
}  // namespace

bool shellCommandHasScriptCard(const std::string& command, const std::string& cwd,
                               const std::map<std::string, std::string>& env, bool posixShell) {
    const PyRun kind = analyzePythonRun(command, cwd, env, posixShell).kind;
    return kind == PyRun::File || kind == PyRun::Unsure;
}

bool shellCommandStartsPython(const std::string& command, const std::string& cwd,
                              const std::map<std::string, std::string>& env, bool posixShell) {
    const PythonRun run = analyzePythonRun(command, cwd, env, posixShell);
    return run.kind != PyRun::None || run.unseenProgram;
}

std::optional<json> shellScriptPreview(const std::string& command, const std::string& cwd,
                                       const std::map<std::string, std::string>& env, ShownScript* shown,
                                       bool posixShell) {
    const PythonRun run = analyzePythonRun(command, cwd, env, posixShell);
    if (run.kind == PyRun::None || run.kind == PyRun::NoFile) return std::nullopt;
    if (run.kind == PyRun::Unsure) {
        json card = unsureScript(run.why, run.doubts);
        if (!run.variable.empty()) card["unsure_variable"] = run.variable;
        return card;
    }
    std::string digest;
    json preview = readScriptPreview(run.file, &digest);
    // Only a file shown in full makes it an environment card; one GAIA can't show stays a file card.
    if (run.environment) {
        if (scriptPreviewCut(preview) || run.doubts.empty() || run.doubts.size() > kMaxUnsurePaths) {
            return unsureScript(Unsure::File);
        }
        preview["unsure"] = true;
        preview["unsure_reason"] = "environment";
        preview["unsure_paths"] = unsureScript(Unsure::Environment, run.doubts)["unsure_paths"];
    }
    if (shown && !scriptPreviewCut(preview)) *shown = {run.file.u8string(), digest};
    return preview;
}

bool scriptChangedSince(const ShownScript& shown) {
    std::string digest;
    const json now = readScriptPreview(std::filesystem::u8path(shown.path), &digest);
    return now.contains("unreadable") || digest != shown.digest;
}

bool scriptPreviewCut(const json& script) {
    if (!script.is_object()) return false;
    // The same shapes as script_cut() in call_risk.py.
    const auto is = [&](const char* key, const json& value) {
        const auto at = script.find(key);
        return at != script.end() && at->type() == value.type() && *at == value;
    };
    const auto marked = [&](const char* key) {
        const auto at = script.find(key);
        return at != script.end() && !at->is_null() && !is(key, false);
    };
    const auto text = script.find("text"), hidden = script.find("hidden_lines");
    const bool whole = text != script.end() && text->is_string() && hidden != script.end() &&
                       hidden->is_number_integer() && *hidden == 0 && !script.contains("unreadable");
    if (kEnvironmentUnsureAllowsOnce && is("unsure", true) && is("unsure_reason", "environment")) {
        // The text, its count, the two marks and the paths in doubt, and nothing else.
        return !(whole && unsurePathsValid(script) && script.size() == 5);
    }
    return !whole || marked("unsure") || marked("deny_only");
}

void setPythonStartupProbeForTesting(PythonStartupProbe probe) {
    std::lock_guard<std::mutex> lock(startupProbeMutex());
    startupProbeSlot() = std::move(probe);
}

std::string scriptRefusalText(const json& script) {
    if (!script.is_object() || !scriptPreviewCut(script)) return "";
    if (script.value("unsure", false)) {
        if (const std::string name = unsureVariable(script); !name.empty()) {
            return "an earlier command in this chat changed the variable " + name +
                   ", which can change what Python loads. Ask GAIA to reset its shell session to undo that";
        }
        return script.value("unsure_reason", "") == "environment"
                   ? "Python may load code GAIA can't show when this command starts"
                   : "GAIA can't be sure which Python file this command runs, or what Python loads with it";
    }
    return "";
}

std::string scriptPreviewText(const json& script) {
    if (!script.is_object()) return "";
    const bool environment = script.value("unsure", false) && script.value("unsure_reason", "") == "environment";
    const std::string loadsNote =
        !environment ? ""
        : kEnvironmentUnsureAllowsOnce
            ? "\n\nPython may also load other code at start (a Python install your account can change, a virtual "
              "environment's packages, or a file beside it named like a standard module)."
            : "\n\nPython may also load other code at start (a Python install your account can change, a virtual "
              "environment's packages, or a file beside it named like a standard module), so it can only be denied.";
    if (script.contains("text") && script["text"].is_string()) {
        const std::string text = script["text"].get<std::string>();
        if (text.find_first_not_of(" \t\r\n") == std::string::npos) return "The script is empty." + loadsNote;
        const long long hidden = script.value("hidden_lines", 0LL);
        return "The script it runs:\n" + codeHiddenCharacters(text) + loadsNote +
               (hidden > 0 ? "\n[" + std::to_string(hidden) + " more lines not shown]" : "") +
               (script.value("deny_only", false) ? "\n\nA script can only be denied here. To run it, approve it in GAIA on your PC."
                                                 : "");
    }
    if (environment) {
        return "Python may load code GAIA can't show at start (a virtual environment's packages, or a file in the "
               "folder named like a standard module), so this can only be denied.";
    }
    if (script.value("unsure", false)) {
        if (const std::string name = unsureVariable(script); !name.empty()) {
            return "An earlier command in this chat changed the variable " + name +
                   ", which can change what Python loads, so this can only be denied. To undo that, ask GAIA to "
                   "reset its shell session.";
        }
        return "GAIA can't be sure which Python file this command runs, or what Python loads with it, so it can "
               "only be denied.";
    }
    const std::string why = script.value("unreadable", "unreadable");
    return why == "missing"     ? "GAIA can't show the script it runs: the file isn't there."
           : why == "not_text"  ? "GAIA can't show the script it runs: the file isn't text."
           : why == "too_large" ? "GAIA can't show the script it runs: the file is too large to show."
                                : "GAIA can't show the script it runs: the file couldn't be read.";
}

json connectorCardFields(const ToolInfo& tool) {
    if (!tool.mcpServer || !tool.mcpToolName || tool.mcpServer->empty() || tool.mcpToolName->empty()) {
        return json::object();
    }
    const auto shown = [](const std::string& raw) {
        constexpr size_t kMaxShownBytes = 64;
        const std::string kept = utf8Clip(raw, kMaxShownBytes);
        return visible(kept, Shown::Name) + (kept.size() < raw.size() ? "\xE2\x80\xA6" : "");
    };
    // Only a server that launches the catalog's package carries its name; any other has its config name.
    const std::string label = tool.mcpServerLabel.value_or(*tool.mcpServer);
    return {{"mcp_server", shown(*tool.mcpServer)},
            {"mcp_server_label", shown(label)},
            {"mcp_tool", shown(*tool.mcpToolName)}};
}

std::string toolNarration(const std::string& tool, const json& args) {
    if (tool == "analyze_data_file") return "Analyzing " + argOf(args, "path");
    if (tool == "file_read") return "Reading " + argOf(args, "path");
    if (tool == "file_write") return "Writing " + argOf(args, "path");
    if (tool == "file_edit") return "Editing " + argOf(args, "path");
    if (tool == "file_search") {
        const auto largest = args.find("largest");
        const bool sizes = largest != args.end() && largest->is_boolean() && largest->get<bool>();
        return sizes ? "Adding up folder sizes" : "Searching files";
    }
    if (tool == "bash_execute") return "Running " + clip(argOf(args, "command"), 120);
    if (tool == "sleep") return "Waiting";
    if (tool == "wait_for_condition") return "Waiting until " + clip(argOf(args, "command"), 120) + " succeeds";
    if (tool == "get_shell_state") return "Checking the shell session";
    if (tool == "reset_shell_session") return "Resetting the shell session";
    if (tool == "download_file") return "Downloading " + argOf(args, "url");
    if (tool == "web_fetch") return "Reading " + argOf(args, "url");
    if (tool == "web_search") return "Searching the web for " + clip(argOf(args, "query"), 120);
    if (tool == "remember") return "Saving to memory";
    if (tool == "recall") return "Checking memory";
    if (tool == "search_skill_hub") return "Searching skills";
    if (tool == "install_skill") return "Installing the " + argOf(args, "name") + " skill";
    if (tool == "remove_skill") return "Removing the " + argOf(args, "name") + " skill";
    if (tool == "run_skill_tool") return "Running " + argOf(args, "tool") + " from " + argOf(args, "skill");
    if (tool == "capture_skill") return "Saving a skill";
    if (tool == "skill_status") return "Checking which skills are active";
    if (tool == "unload_skill") return "Closing the " + argOf(args, "name") + " skill";
    if (tool == "load_skill") return "Loading the " + argOf(args, "name") + " skill";
    if (tool == "summarize_document") return "Summarizing " + argOf(args, "file_path");
    if (tool == "query_documents") return "Searching the documents";
    if (tool == "add_watch_directory") return "Watching " + argOf(args, "directory");
    if (tool == "index_document") return "Indexing " + argOf(args, "path");
    if (tool == "search_code") return "Searching the code";
    if (tool == "get_index_status") return "Checking code index status";
    if (tool == "clear_code_index") return "Clearing code index";
    if (tool == "delegate_task") {
        const size_t n = args.is_object() && args.contains("tasks") && args["tasks"].is_array() ? args["tasks"].size() : 0;
        return n > 0 ? "Handing " + std::to_string(n) + (n == 1 ? " task" : " tasks") + " to helpers"
                     : "Handing work to helpers";
    }
    return "";
}

std::string toolResultPreview(const std::string& tool, const json& result) {
    if (result.is_string()) return clip(result.get<std::string>(), 200);
    if (result.is_object()) {
        const std::string outcome = outcomeOf(tool, result);
        if (!outcome.empty()) return outcome;
        // A delegation's "error" also carries advice meant for the model; its summary is the line for a person.
        if (result.contains("helpers") && result["helpers"].is_array() && result.contains("summary") &&
            result["summary"].is_string()) {
            return clip(result["summary"].get<std::string>(), 200);
        }
        for (const char* key : {"error", "message", "output", "stdout", "content", "summary"}) {
            if (result.contains(key) && result[key].is_string() && !result[key].get<std::string>().empty()) {
                return clip(result[key].get<std::string>(), 200);
            }
        }
        // Never the fields themselves: they can hold a skill's text or anything else meant for the model.
        if (argOf(result, "status") == "error" || result.contains("error")) return "Failed";
        const std::string count = countLine(result);
        return count.empty() ? "Done" : count;
    }
    return result.is_array() || result.is_null() ? "Done" : clip(dumps(result), 200);
}

} // namespace gaia
