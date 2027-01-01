// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// A shell line read loosely, for the checks that must also see what a strict split gives up on.

#pragma once

#include <algorithm>
#include <cctype>
#include <cstddef>
#include <functional>
#include <string>
#include <vector>

#include "gaia/export.h"
#include "text_util.h"

namespace gaia::detail {

struct ShellWords {
    std::vector<std::vector<std::string>> segments{{}};
    std::vector<std::string> inputs;  // words after `<`
};

struct HereDoc {
    std::string text;
    size_t at = 0;         // where it stands in ShellText::code, just past its `<<x `
    int nested = 0;        // how many `$(` it is inside
    bool expands = false;  // the shell runs the substitutions in it
    bool grouped = false;  // in a subshell, or a substitution outside double quotes
};

struct ShellText {
    std::string code;
    std::vector<HereDoc> docs;
    bool sure = true;  // false: some shell may read it another way, so check the original too
};

/// A POSIX shell line without its comments and with its here-documents set aside; each leaves `<<x ` in
/// `code`. `asText`: `command` is the text of a here-document the shell expands.
GAIA_API ShellText withoutCommentsAndHereDocs(const std::string& command, bool asText = false);

/// Words by segment: any shell's operators end a command, `$(` and backquotes open one, and a
/// redirection's target is set aside. Quotes are removed and nothing is expanded. Comments and
/// here-documents are read as part of the line.
GAIA_API ShellWords splitWords(const std::string& command);

/// splitWords() of the line as it stands, and after it the segments that show once comments are left
/// out and each here-document and substitution, in double quotes too, is read as a script of its own,
/// as is each quoted word of a line with an interpreter.
/// Where that can't be done with certainty, its words follow with every quote ignored. For checks that
/// refuse on any segment.
GAIA_API ShellWords shellWords(const std::string& command);

/// How powershell.exe and pwsh read one of their own switches, in any case and by any prefix.
enum class PowerShellSwitch { NotSwitch, Encoded, Command, File, Stdin, Exits, TakesValue, Option };
GAIA_API PowerShellSwitch powershellSwitch(const std::string& word);

/// `tasklist //FI` is Git Bash's spelling of /FI. Only programs that open no file: `ls //name` can reach a host.
inline bool gitBashSwitch(const std::string& program, const std::string& word) {
    return (program == "tasklist" || program == "taskkill") && word.size() > 2 && word.compare(0, 2, "//") == 0 &&
           std::all_of(word.begin() + 2, word.end(), [](unsigned char c) { return std::isalpha(c) != 0; });
}

/// Where the program of `segment` is, past variable settings, wrappers (sudo, env, xargs) and
/// their options; segment.size() when it names none.
GAIA_API size_t programIndex(const std::vector<std::string>& segment);

/// What a read of many files at once takes in.
struct FolderWideRead {
    std::string file;       // the credential file it reaches, "" for none
    std::string folder;     // the folder that could not be checked to its end, "" when it could
    bool search = false;    // a recursive search, not a wildcard
    bool unresolved = false;  // `folder` is a shell expansion ($HOME, $(pwd), %USERPROFILE%) GAIA can't follow
    explicit operator bool() const { return !file.empty() || !folder.empty(); }
};

/// The credential file `words` (program first, spelled as programName() gives it) reaches from
/// `cwd`: through a wildcard given to a program that prints or searches file contents, or
/// through a search down a folder (grep -r, rg, find -exec).
/// Words `outsideShare` is true for are never opened or listed.
FolderWideRead folderWideCredentialRead(const std::vector<std::string>& words, const std::string& cwd,
                                        const std::function<bool(const std::string&)>& outsideShare = nullptr);

}  // namespace gaia::detail
