// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT
//
// Commands a yes covers one time only, from lists shared with the Python agent's test.

#include <gtest/gtest.h>

#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include <gaia/git_tools.h>
#include <gaia/process.h>
#include <gaia/security.h>
#include <gaia/tool_registry.h>
#include <gaia/types.h>

#include "bash_tools.h"

using namespace gaia;

namespace {

// Outside any repository, so the settings of the one the tests run in can't change a git command's grant.
ToolInfo shellOutsideRepositories() {
    static const auto session =
        std::make_shared<ShellSession>(std::filesystem::temp_directory_path().u8string(), BashTools::detectShell());
    return BashTools::bashExecute(session);
}

std::vector<std::string> commands(const char* list) {
    std::ifstream in(std::string(GAIA_REPO_FIXTURES_DIR) + "/one_time_commands.json");
    return json::parse(in).at(list).get<std::vector<std::string>>();
}

// bash_execute with a callback that runs nothing.
struct Shell {
    ToolRegistry registry;
    std::shared_ptr<AllowedToolsStore> grants = std::make_shared<AllowedToolsStore>("");
    int asked = 0;
    int ran = 0;

    explicit Shell(ToolConfirmResult answer) {
        ToolInfo tool = shellOutsideRepositories();
        tool.callback = [this](const json&) {
            ++ran;
            return json{{"status", "success"}};
        };
        registry.registerTool(std::move(tool));
        registry.setAllowedToolsStore(grants);
        registry.setConfirmCallback([this, answer](const std::string&, const json&) {
            ++asked;
            return answer;
        });
    }
    void run(const std::string& command) { registry.executeTool("bash_execute", {{"command", command}}); }
};

}  // namespace

TEST(OneTimeCommandTest, TheSharedListsAreJudgedAsWritten) {
    for (const auto& command : commands("once")) EXPECT_TRUE(approvedOneTimeOnly(command)) << command;
    for (const auto& command : commands("covered")) EXPECT_FALSE(approvedOneTimeOnly(command)) << command;
}

TEST(OneTimeCommandTest, RoutineCallsThePythonAgentAsksOnceForKeepTheirAlways) {
    const ToolInfo tool = shellOutsideRepositories();
    for (const auto& command : commands("only_gaiapy_asks_once")) {
        EXPECT_FALSE(approvedOneTimeOnly(command)) << command;
        EXPECT_TRUE(offersAlways(tool, {{"command", command}})) << command;
    }
}

TEST(OneTimeCommandTest, AnotherSpellingOrPlaceOnTheLineChangesNothing) {
    for (const auto& command : commands("spelled")) EXPECT_TRUE(approvedOneTimeOnly(command)) << command;
    EXPECT_TRUE(approvedOneTimeOnly("g^h auth token", /*posixShell=*/false));
    EXPECT_TRUE(approvedOneTimeOnly("C:\\tools\\gh.exe auth token", /*posixShell=*/false));
    EXPECT_TRUE(approvedOneTimeOnly("dir & gh auth token", /*posixShell=*/false));
}

TEST(OneTimeCommandTest, OtherCommandsAreNot) {
    for (const auto& command : commands("ordinary")) EXPECT_FALSE(approvedOneTimeOnly(command)) << command;
}

TEST(OneTimeCommandTest, NoPromptOffersAlwaysForThem) {
    const ToolInfo tool = shellOutsideRepositories();
    for (const char* list : {"once", "spelled"}) {
        for (const auto& command : commands(list)) {
            EXPECT_FALSE(offersAlways(tool, {{"command", command}})) << command;
            EXPECT_EQ(grantKeyOf(tool, {{"command", command}}), "") << command;
        }
    }
    for (const auto& command : commands("covered")) {
        EXPECT_EQ(grantKeyOf(tool, {{"command", command}}),
                  "bash_execute:" + shellCommandScope(command, !BashTools::detectShell().empty()))
            << command;
    }
}

// Only git's own options before its subcommand can point it elsewhere; a value word doesn't end them.
TEST(OneTimeCommandTest, GitsOwnOptionsBeforeItsSubcommandDropTheGrant) {
    const ToolInfo tool = shellOutsideRepositories();
    for (const char* kept : {"git switch -c x", "git --no-pager log -1", "git --namespace foo log"}) {
        EXPECT_NE(grantKeyOf(tool, {{"command", kept}}), "") << kept;
    }
    for (const char* dropped : {"git --namespace foo -c core.pager=x status", "git --super-prefix p/ -c core.pager=x status",
                                "git -c core.pager=x status", "git -C /tmp status", "git --git-dir=/tmp/x status",
                                "git --some-new-option status", "git --bare status"}) {
        EXPECT_EQ(grantKeyOf(tool, {{"command", dropped}}), "") << dropped;
    }
}

// Quoted text is read as commands only where something on the line runs it.
TEST(OneTimeCommandTest, OnlyTextTheLineRunsCanDropTheGrant) {
    if (BashTools::detectShell().empty()) GTEST_SKIP() << "needs a POSIX shell";
    const ToolInfo tool = shellOutsideRepositories();
    for (const char* kept : {"git status", "git log --oneline -5", "gh pr list", "npm test", "npm run build -- 'a b'",
                             "git commit -m 'cd into the folder, then git push'", "git commit -m \"use git -C, not cd\"",
                             "git commit -m \"say \\\"cd\\\" once\"", "gh issue comment 1 --body 'run git -c core.pager=x log'",
                             "bash -c 'git status'", "bash -c 'npm test'"}) {
        EXPECT_NE(grantKeyOf(tool, {{"command", kept}}), "") << kept;
    }
    for (const char* dropped : {"bash -c 'cd /tmp && git status'", "bash -c 'git -C /tmp status'",
                                "sh -c \"GIT_DIR=/tmp/x git log\"", "bash <<'EOF'\ncd /tmp\ngit status\nEOF",
                                "env -S 'git --git-dir=/tmp/x status'"}) {
        EXPECT_EQ(grantKeyOf(tool, {{"command", dropped}}), "") << dropped;
    }
}

TEST(OneTimeCommandTest, AnAlwaysAnswerCountsForThatCallOnly) {
    Shell shell(ToolConfirmResult::ALWAYS_ALLOW);
    shell.run("gh auth token");
    shell.run("gh auth token");
    EXPECT_EQ(shell.asked, 2) << "the first answer was kept";
    EXPECT_EQ(shell.ran, 2);
    EXPECT_TRUE(shell.grants->allAllowed().empty());

    shell.run("git commit -m one");
    shell.run("git commit -m two");
    EXPECT_EQ(shell.asked, 3) << "an ordinary command keeps its always";
}

TEST(OneTimeCommandTest, AGrantSavedEarlierDoesNotCoverThem) {
    Shell shell(ToolConfirmResult::DENY);
    for (const char* key : {"bash_execute", "bash_execute:cmd:gh auth token", "bash_execute:exact:gh auth token",
                            "bash_execute:", "bash_execute:cmd:gh"}) {
        shell.grants->addAlwaysAllowed(key);
    }
    shell.run("gh auth token");
    EXPECT_EQ(shell.asked, 1);
    EXPECT_EQ(shell.ran, 0);
}

// The once-only `git config` check and the repository check read one list, so they can't drift apart.
TEST(OneTimeCommandTest, SettingAKeyTheRepositoryCheckCatchesIsOnceOnly) {
    for (const char* key : {"core.hooksPath", "hook.pre-commit.command", "core.fsmonitor", "core.sshCommand",
                            "pager.log", "diff.pdf.textconv", "filter.x.clean", "credential.helper", "alias.st",
                            "protocol.ext.allow", "log.showSignature", "remote.origin.vcs", "web.browser",
                            "sendemail.smtpServer", "submodule.lib.update"}) {
        ASSERT_TRUE(gitConfigKeyRunsProgram(key)) << key;
        EXPECT_TRUE(approvedOneTimeOnly(std::string("git config ") + key + " x")) << key;
    }
    EXPECT_TRUE(approvedOneTimeOnly("git config include.path x.cfg"));
    EXPECT_FALSE(gitConfigKeyRunsProgram("include.path")) << "the repository check reads includes inline";
    EXPECT_FALSE(approvedOneTimeOnly("git config user.name me"));
}
