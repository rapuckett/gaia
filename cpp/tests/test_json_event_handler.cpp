// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

#include <gtest/gtest.h>
#include <gaia/agent.h>
#include <gaia/json_event_handler.h>
#include <gaia/security.h>
#include <gaia/tool_registry.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <random>
#include <set>
#include <sstream>
#include <streambuf>
#include <thread>

#ifndef _WIN32
#include <sys/stat.h>
#endif

#include "../agents/gaiacpp/bash_tools.h"
#include "../agents/gaiacpp/gaia_agent.h"
#include "../agents/gaiacpp/stdio_server.h"
#include "support/mock_llm_server.h"
#include "support/python_startup.h"

using namespace gaia;
using json = nlohmann::json;

// ---------------------------------------------------------------------------
// RAII helper to capture stdout into an ostringstream.
// ---------------------------------------------------------------------------
class CoutCapture {
public:
    CoutCapture() : captured_(), oldBuf_(std::cout.rdbuf(captured_.rdbuf())) {}
    ~CoutCapture() { std::cout.rdbuf(oldBuf_); }

    std::string str() const { return captured_.str(); }

    /// Parse the captured output as one or more JSONL lines.
    /// Returns a vector of parsed JSON objects.
    std::vector<json> lines() const {
        std::vector<json> result;
        std::istringstream iss(captured_.str());
        std::string line;
        while (std::getline(iss, line)) {
            if (!line.empty()) {
                result.push_back(json::parse(line));
            }
        }
        return result;
    }

    /// Parse the first (and usually only) JSONL line.
    json first() const {
        auto l = lines();
        EXPECT_FALSE(l.empty()) << "Expected at least one JSONL line, got none";
        return l.empty() ? json{} : l[0];
    }

private:
    std::ostringstream captured_;
    std::streambuf* oldBuf_;
};

// ===========================================================================
// Step Events
// ===========================================================================

TEST(JsonEventHandlerTest, StepHeader) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printStepHeader(3, 10);
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "step");
    EXPECT_EQ(ev["step"], 3);
    EXPECT_EQ(ev["total"], 10);
    EXPECT_EQ(ev["status"], "started");
}

// ===========================================================================
// Thinking Events
// ===========================================================================

TEST(JsonEventHandlerTest, Thought) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printThought("Analyzing the request...");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "thinking");
    EXPECT_EQ(ev["content"], "Analyzing the request...");
}

TEST(JsonEventHandlerTest, EmptyThoughtSkipped) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printThought("");
    EXPECT_TRUE(cap.str().empty());
}

// ===========================================================================
// Goal / Status Events
// ===========================================================================

TEST(JsonEventHandlerTest, Goal) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printGoal("Check network status");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "working");
    EXPECT_EQ(ev["message"], "Check network status");
}

TEST(JsonEventHandlerTest, EmptyGoalSkipped) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printGoal("");
    EXPECT_TRUE(cap.str().empty());
}

TEST(JsonEventHandlerTest, StateInfo) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printStateInfo("ERROR RECOVERY");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "warning");
    EXPECT_EQ(ev["message"], "ERROR RECOVERY");
}

// ===========================================================================
// Plan Events
// ===========================================================================

TEST(JsonEventHandlerTest, Plan) {
    JsonEventOutputHandler handler;
    json plan = json::array({{{"tool", "bash_execute"}, {"args", "ls"}},
                              {{"tool", "read_file"}, {"args", "foo.txt"}}});
    CoutCapture cap;
    handler.printPlan(plan, 1);
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "plan");
    EXPECT_EQ(ev["steps"].size(), 2);
    EXPECT_EQ(ev["current_step"], 1);
}

// ===========================================================================
// Tool Events
// ===========================================================================

TEST(JsonEventHandlerTest, ToolLifecycle) {
    JsonEventOutputHandler handler;
    CoutCapture cap;

    handler.printToolUsage("bash_execute");
    handler.prettyPrintJson({{"command", "ls -la"}}, "Tool Args");
    handler.printToolComplete();
    handler.prettyPrintJson({{"status", "success"}, {"stdout", "file1\nfile2"}}, "Tool Result");

    auto events = cap.lines();
    ASSERT_EQ(events.size(), 4);

    // tool_start
    EXPECT_EQ(events[0]["type"], "tool_start");
    EXPECT_EQ(events[0]["tool"], "bash_execute");

    // tool_args
    EXPECT_EQ(events[1]["type"], "tool_args");
    EXPECT_EQ(events[1]["tool"], "bash_execute");
    EXPECT_EQ(events[1]["args"]["command"], "ls -la");

    // tool_end
    EXPECT_EQ(events[2]["type"], "tool_end");
    EXPECT_EQ(events[2]["success"], true);

    // tool_result
    EXPECT_EQ(events[3]["type"], "tool_result");
    EXPECT_EQ(events[3]["title"], "bash_execute");
    EXPECT_EQ(events[3]["success"], true);
    EXPECT_TRUE(events[3].contains("command_output"));
    EXPECT_EQ(events[3]["command_output"]["stdout"], "file1\nfile2");
}

TEST(JsonEventHandlerTest, ToolResultError) {
    JsonEventOutputHandler handler;
    CoutCapture cap;

    handler.printToolUsage("bash_execute");
    handler.prettyPrintJson({{"status", "error"}, {"error", "command not found"}}, "Tool Result");

    auto events = cap.lines();
    ASSERT_GE(events.size(), 2);
    auto result = events[1];
    EXPECT_EQ(result["type"], "tool_result");
    EXPECT_EQ(result["success"], false);
    EXPECT_EQ(result["summary"], "command not found");
}

TEST(JsonEventHandlerTest, AShellCommandThatFailedIsAFailedToolResult) {
    JsonEventOutputHandler handler;
    CoutCapture cap;

    handler.printToolUsage("bash_execute");
    handler.prettyPrintJson({{"exit_code", 7}, {"timed_out", false}, {"stdout", "partial"}, {"stderr", "boom"}},
                            "Tool Result");
    handler.prettyPrintJson({{"exit_code", -1}, {"timed_out", true}, {"stdout", ""}, {"stderr", ""}}, "Tool Result");
    handler.prettyPrintJson({{"exit_code", 1}, {"timed_out", false}, {"stdout", ""},
                             {"expected_exit", "grep exits 1 when nothing matches"}},
                            "Tool Result");

    auto events = cap.lines();
    ASSERT_EQ(events.size(), 4);
    EXPECT_EQ(events[1]["success"], false);
    EXPECT_EQ(events[1]["summary"], "the command exited with code 7");
    EXPECT_EQ(events[1]["command_output"]["stderr"], "boom") << "the output still goes with it";
    EXPECT_EQ(events[2]["success"], false);
    EXPECT_EQ(events[2]["summary"], "the command was stopped at its time limit");
    EXPECT_EQ(events[3]["success"], true) << "grep finding nothing is its answer";
}

TEST(JsonEventHandlerTest, OddToolResultsDoNotThrow) {
    JsonEventOutputHandler handler;
    CoutCapture cap;

    handler.printToolUsage("bash_execute");
    EXPECT_NO_THROW(handler.prettyPrintJson("plain text result", "Tool Result"));
    EXPECT_NO_THROW(handler.prettyPrintJson({{"status", 404}}, "Tool Result"));
    EXPECT_NO_THROW(handler.prettyPrintJson({{"note", "bad\xff" "bytes"}}, "Other"));

    auto events = cap.lines();
    ASSERT_EQ(events.size(), 4);
    EXPECT_EQ(events[1]["type"], "tool_result");
    EXPECT_EQ(events[1]["success"], true);
    EXPECT_EQ(events[1]["summary"], "completed");
    EXPECT_EQ(events[2]["summary"], "completed");
    EXPECT_EQ(events[3]["type"], "status");
}

// ===========================================================================
// Status Message Events
// ===========================================================================

TEST(JsonEventHandlerTest, Error) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printError("Something went wrong");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "agent_error");
    EXPECT_EQ(ev["content"], "Something went wrong");
}

TEST(JsonEventHandlerTest, Warning) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printWarning("Running low on context");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "warning");
    EXPECT_EQ(ev["message"], "Running low on context");
}

TEST(JsonEventHandlerTest, Info) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printInfo("Model loaded successfully");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "info");
    EXPECT_EQ(ev["message"], "Model loaded successfully");
}

// ===========================================================================
// Progress Events
// ===========================================================================

TEST(JsonEventHandlerTest, StartProgress) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.startProgress("Executing bash_execute");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "working");
    EXPECT_EQ(ev["message"], "Executing bash_execute");
}

TEST(JsonEventHandlerTest, StopProgressNoEvent) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.stopProgress();
    EXPECT_TRUE(cap.str().empty());
}

// ===========================================================================
// Answer / Completion Events
// ===========================================================================

TEST(JsonEventHandlerTest, FinalAnswer) {
    JsonEventOutputHandler handler;

    // Simulate some steps and tools
    {
        CoutCapture cap;
        handler.printProcessingStart("test query", 10, "model");
        handler.printStepHeader(1, 10);
        handler.printToolUsage("bash_execute");
        handler.printToolComplete();
        handler.printStepHeader(2, 10);
    }

    CoutCapture cap;
    handler.printFinalAnswer("Your WiFi is working correctly.");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "answer");
    EXPECT_EQ(ev["content"], "Your WiFi is working correctly.");
    EXPECT_EQ(ev["steps"], 2);
    EXPECT_EQ(ev["tools_used"], 1);
    // No usage object when UsageStats is default (zero)
    EXPECT_FALSE(ev.contains("usage"));
}

TEST(JsonEventHandlerTest, FinalAnswerWithUsage) {
    JsonEventOutputHandler handler;

    {
        CoutCapture cap;
        handler.printProcessingStart("test query", 10, "model");
        handler.printStepHeader(1, 10);
    }

    UsageStats usage;
    usage.promptTokens = 150;
    usage.completionTokens = 45;
    usage.totalTokens = 195;

    CoutCapture cap;
    handler.printFinalAnswer("The answer is 42.", usage);
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "answer");
    EXPECT_EQ(ev["content"], "The answer is 42.");
    EXPECT_EQ(ev["steps"], 1);
    ASSERT_TRUE(ev.contains("usage"));
    EXPECT_EQ(ev["usage"]["prompt_tokens"], 150);
    EXPECT_EQ(ev["usage"]["completion_tokens"], 45);
    EXPECT_EQ(ev["usage"]["total_tokens"], 195);
}

TEST(JsonEventHandlerTest, FinalAnswerZeroUsageOmitted) {
    JsonEventOutputHandler handler;

    CoutCapture cap;
    handler.printFinalAnswer("Result", UsageStats{});
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "answer");
    EXPECT_FALSE(ev.contains("usage"));
}

TEST(JsonEventHandlerTest, Completion) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printCompletion(5, 10);
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "complete");
    EXPECT_EQ(ev["steps"], 5);
    EXPECT_EQ(ev["total"], 10);
}

// ===========================================================================
// Streaming Events
// ===========================================================================

TEST(JsonEventHandlerTest, StreamToken) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printStreamToken("Hello");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "chunk");
    EXPECT_EQ(ev["content"], "Hello");
}

TEST(JsonEventHandlerTest, StreamEndNoEvent) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printStreamEnd();
    EXPECT_TRUE(cap.str().empty());
}

TEST(JsonEventHandlerTest, AnswerRetractedEmitsAnswerCheckWithoutLeakingDetail) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printAnswerRetracted("Answer sent back: internal check note");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "working");
    EXPECT_EQ(ev["phase"], "answer_check");
    EXPECT_EQ(ev["message"], "Checking the answer");
    EXPECT_EQ(ev["retracts_answer"], true);
}

// ===========================================================================
// Processing Reset
// ===========================================================================

TEST(JsonEventHandlerTest, ProcessingStartResetsCounters) {
    JsonEventOutputHandler handler;

    // Run some steps/tools to accumulate counts
    {
        CoutCapture cap;
        handler.printStepHeader(1, 10);
        handler.printToolUsage("bash_execute");
        handler.printToolComplete();
        handler.printStepHeader(2, 10);
    }

    // Reset
    {
        CoutCapture cap;
        handler.printProcessingStart("new query", 20, "model");
        // No event emitted for processingStart
        EXPECT_TRUE(cap.str().empty());
    }

    // Final answer should have reset counters
    CoutCapture cap;
    handler.printFinalAnswer("Result");
    auto ev = cap.first();
    EXPECT_EQ(ev["steps"], 0);
    EXPECT_EQ(ev["tools_used"], 0);
}

// ===========================================================================
// Generic prettyPrintJson (not Tool Args or Tool Result)
// ===========================================================================

TEST(JsonEventHandlerTest, GenericPrettyPrintJson) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.prettyPrintJson({{"key", "value"}}, "Custom");
    auto ev = cap.first();
    EXPECT_EQ(ev["type"], "status");
    EXPECT_EQ(ev["status"], "info");
}

// ===========================================================================
// Full Query Simulation
// ===========================================================================

TEST(JsonEventHandlerTest, FullQueryFlow) {
    JsonEventOutputHandler handler;
    CoutCapture cap;

    handler.printProcessingStart("list files", 10, "Qwen3-4B");
    handler.printStepHeader(1, 10);
    handler.printThought("I need to list the files in the current directory.");
    handler.printGoal("List files");
    handler.printToolUsage("bash_execute");
    handler.prettyPrintJson({{"command", "ls"}}, "Tool Args");
    handler.startProgress("Executing bash_execute");
    handler.stopProgress();
    handler.printToolComplete();
    handler.prettyPrintJson({{"status", "success"}, {"stdout", "file1.txt\nfile2.txt"}}, "Tool Result");
    handler.printStepHeader(2, 10);
    handler.printFinalAnswer("The directory contains file1.txt and file2.txt.");
    handler.printCompletion(2, 10);

    auto events = cap.lines();

    // Count event types
    int steps = 0, thinking = 0, tool_starts = 0, answers = 0;
    for (const auto& ev : events) {
        if (ev["type"] == "step") ++steps;
        if (ev["type"] == "thinking") ++thinking;
        if (ev["type"] == "tool_start") ++tool_starts;
        if (ev["type"] == "answer") ++answers;
    }

    EXPECT_EQ(steps, 2);
    EXPECT_EQ(thinking, 1);
    EXPECT_EQ(tool_starts, 1);
    EXPECT_EQ(answers, 1);

    // Verify last event is completion
    EXPECT_EQ(events.back()["type"], "status");
    EXPECT_EQ(events.back()["status"], "complete");
}

// ===========================================================================
// Stdio schema: the `gaiacpp --stdio` contract from the library
// ===========================================================================

namespace {

namespace fs = std::filesystem;
constexpr auto kWait = std::chrono::seconds(30);

// Collects written lines from any thread and lets a test wait, bounded, for them.
class LineSink : public std::streambuf {
public:
    std::vector<std::string> lines() {
        std::lock_guard<std::mutex> lock(m_);
        return lines_;
    }
    std::vector<json> events() {
        std::vector<json> out;
        for (const auto& l : lines()) out.push_back(json::parse(l));
        return out;
    }
    // The nth event of `type` (1-based), or null after kWait.
    json waitFor(const std::string& type, size_t nth = 1) {
        json found;
        std::unique_lock<std::mutex> lock(m_);
        cv_.wait_for(lock, kWait, [&] {
            size_t seen = 0;
            for (const auto& l : lines_) {
                const json e = json::parse(l, nullptr, false);
                if (e.is_object() && e.value("type", "") == type && ++seen == nth) {
                    found = e;
                    return true;
                }
            }
            return false;
        });
        return found;
    }
    size_t count(const std::string& type) {
        size_t n = 0;
        for (const auto& e : events()) n += e.value("type", "") == type;
        return n;
    }

protected:
    int_type overflow(int_type c) override {
        if (traits_type::eq_int_type(c, traits_type::eof())) return c;
        std::lock_guard<std::mutex> lock(m_);
        if (c == '\n') {
            lines_.push_back(line_);
            line_.clear();
            cv_.notify_all();
        } else {
            line_.push_back(static_cast<char>(c));
        }
        return c;
    }

private:
    std::mutex m_;
    std::condition_variable cv_;
    std::string line_;
    std::vector<std::string> lines_;
};

// An input stream that blocks for more data until close(), like a pipe.
class PipeBuf : public std::streambuf {
public:
    void push(const std::string& line) {
        std::lock_guard<std::mutex> lock(m_);
        data_ += line + "\n";
        cv_.notify_all();
    }
    void close() {
        std::lock_guard<std::mutex> lock(m_);
        closed_ = true;
        cv_.notify_all();
    }

protected:
    int_type underflow() override {
        std::unique_lock<std::mutex> lock(m_);
        cv_.wait(lock, [this] { return pos_ < data_.size() || closed_; });
        if (pos_ >= data_.size()) return traits_type::eof();
        cur_ = data_[pos_++];
        setg(&cur_, &cur_, &cur_ + 1);
        return traits_type::to_int_type(cur_);
    }

private:
    std::mutex m_;
    std::condition_variable cv_;
    std::string data_;
    size_t pos_ = 0;
    bool closed_ = false;
    char cur_ = 0;
};

JsonEventOptions stdioOptions(std::ostream& out) {
    JsonEventOptions o;
    o.schema = JsonEventSchema::Stdio;
    o.out = &out;
    return o;
}

json wireSpec() {
    std::ifstream in(std::string(GAIA_REPO_FIXTURES_DIR) + "/stdio/gaia_stdio_wire.json");
    return json::parse(in)["events"];
}

// Every line is one JSON object of a type, and with keys, the stdio contract lists.
void expectStdioContract(const std::vector<std::string>& lines) {
    static const json spec = wireSpec();
    for (const auto& line : lines) {
        json e;
        ASSERT_NO_THROW(e = json::parse(line)) << "not one JSON value: " << line.substr(0, 200);
        ASSERT_TRUE(e.is_object()) << line.substr(0, 200);
        const std::string type = e.value("type", "");
        ASSERT_TRUE(spec.contains(type)) << "not a stdio event type: " << type;
        std::set<std::string> keys = {"type"};
        for (const auto& [list, names] : spec[type].items()) {
            if (list == "fields" || list.find("extension") != std::string::npos) {
                for (const auto& k : names) keys.insert(k.get<std::string>());
            }
        }
        if (spec[type].contains("not_sent_over_stdio")) {
            for (const auto& k : spec[type]["not_sent_over_stdio"]) keys.erase(k.get<std::string>());
        }
        for (const auto& [key, _] : e.items()) {
            EXPECT_TRUE(keys.count(key)) << type << " carries '" << key << "', which the contract doesn't list";
        }
    }
}

// The event for a warning the apps show in the reader's language, as every reader of the wire expects it.
json keyedWarningSample() {
    std::ifstream in(std::string(GAIA_REPO_FIXTURES_DIR) + "/stdio/gaia_stdio_wire.json");
    return json::parse(in)["samples"]["keyed_warning"];
}

std::string reply(const json& message) {
    return json{{"choices", json::array({{{"message", message}}})},
                {"usage", {{"prompt_tokens", 100}, {"completion_tokens", 7}, {"total_tokens", 107}}}}
        .dump();
}

std::string toolCall(const std::string& name, const json& args) {
    return reply({{"role", "assistant"},
                  {"content", nullptr},
                  {"tool_calls", json::array({{{"id", "c1"},
                                               {"type", "function"},
                                               {"function", {{"name", name}, {"arguments", args.dump()}}}}})}});
}

std::string answerReply(const std::string& text) { return reply({{"role", "assistant"}, {"content", text}}); }

// An agent with one CONFIRM tool that counts its runs.
class GatedAgent : public Agent {
public:
    using Agent::Agent;
    std::atomic<int> ran{0};
    void initForTest() { init(); }
    void addTool(ToolInfo tool) { toolRegistry().registerTool(std::move(tool)); }

protected:
    void registerTools() override {
        toolRegistry().registerTool(
            "write", "Write a file",
            [this](const json&) -> json {
                ++ran;
                return json{{"status", "success"}, {"message", "saved"}};
            },
            {{"path", ToolParamType::STRING, true, "The file"}}, false, ToolPolicy::CONFIRM);
    }
    std::string getSystemPrompt() const override { return "test"; }
};

// An agent with one CONFIRM connector (MCP) tool that counts its runs.
class McpGatedAgent : public Agent {
public:
    using Agent::Agent;
    std::atomic<int> ran{0};
    void initForTest() { init(); }

protected:
    void registerTools() override {
        ToolInfo info;
        info.name = "mcp_tide_tide_height";
        info.description = "Connector tool";
        info.policy = ToolPolicy::CONFIRM;
        info.allowAlways = true;
        info.mcpServer = "tide";
        info.mcpToolName = "tide_height";
        info.parameters = {{"harbour", ToolParamType::STRING, false, "The harbour"}};
        info.callback = [this](const json&) -> json {
            ++ran;
            return json{{"status", "success"}, {"message", "tide read"}};
        };
        toolRegistry().registerTool(std::move(info));
    }
    std::string getSystemPrompt() const override { return "test"; }
};

AgentConfig mockConfig(const bench::MockLlmServer& mock) {
    AgentConfig cfg;
    cfg.baseUrl = mock.baseUrl();
    cfg.modelId = "Gemma-4-E4B-it-GGUF";  // native tool calling
    cfg.maxSteps = 6;
    cfg.silentMode = true;
    cfg.streaming = false;
    cfg.llmRetries = 0;
    return cfg;
}

// A gated agent with the handler attached and installed; start() runs a turn on its own thread.
struct GatedRun {
    bench::MockLlmServer mock;
    LineSink sink;
    std::ostream out{&sink};
    GatedAgent agent{mockConfig(mock)};
    JsonEventOutputHandler* handler = nullptr;
    std::thread turn;
    json result;

    explicit GatedRun(JsonEventOptions options = {}) {
        agent.initForTest();
        agent.setAllowedToolsStore(std::make_shared<AllowedToolsStore>(""));
        options.schema = JsonEventSchema::Stdio;
        options.out = &out;
        auto h = std::make_unique<JsonEventOutputHandler>(options);
        handler = h.get();
        handler->attach(agent);
        agent.setOutputHandler(std::move(h));
    }
    void start(const std::string& query = "save it") {
        turn = std::thread([this, query] {
            result = agent.processQuery(query);
            handler->emitRunResult(result);
        });
    }
    void join() {
        if (turn.joinable()) turn.join();
    }
    ~GatedRun() {
        handler->cancelConfirmations();  // a failed assertion must not leave the turn waiting
        join();
    }
};

// GatedRun with the connector agent: same loop, a tool carrying MCP metadata.
struct McpGatedRun {
    bench::MockLlmServer mock;
    LineSink sink;
    std::ostream out{&sink};
    McpGatedAgent agent{mockConfig(mock)};
    JsonEventOutputHandler* handler = nullptr;
    std::thread turn;
    json result;

    McpGatedRun() {
        agent.initForTest();
        agent.setAllowedToolsStore(std::make_shared<AllowedToolsStore>(""));
        JsonEventOptions options;
        options.schema = JsonEventSchema::Stdio;
        options.out = &out;
        auto h = std::make_unique<JsonEventOutputHandler>(options);
        handler = h.get();
        handler->attach(agent);
        agent.setOutputHandler(std::move(h));
    }
    void start(const std::string& query = "read the tide") {
        turn = std::thread([this, query] {
            result = agent.processQuery(query);
            handler->emitRunResult(result);
        });
    }
    void join() {
        if (turn.joinable()) turn.join();
    }
    ~McpGatedRun() {
        handler->cancelConfirmations();
        join();
    }
};

bool isHex16(const std::string& s) {
    return s.size() == 16 && std::all_of(s.begin(), s.end(), [](char c) {
               return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
           });
}

}  // namespace

TEST(JsonEventStdio, ToolCallResultPreviewAndFinalFollowTheContract) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printProcessingStart("q", 10, "m");
    h.printStepHeader(1, 10);  // the stdio server sends steps only with --dev
    h.printThought("hidden");
    h.printToolUsage("file_read");
    h.prettyPrintJson({{"path", "/work/inventory.py"}}, "Tool Args");
    h.prettyPrintJson({{"path", "/work/inventory.py"}, {"lines", 2}, {"content", "a\nb"}}, "Tool Result");
    h.printToolComplete();
    h.emitRunResult({{"status", "success"}, {"result", "Two lines."}, {"steps_taken", 2}, {"tool_calls", 1},
                     {"usage", {{"prompt_tokens", 2100}, {"cached_tokens", 900}, {"completion_tokens", 60}}}});
    const auto lines = sink.lines();
    expectStdioContract(lines);
    const auto ev = sink.events();
    ASSERT_EQ(ev.size(), 4u) << json(lines).dump();
    EXPECT_EQ(ev[0], json({{"type", "status"}, {"message", "Thinking"}}));
    EXPECT_EQ(ev[1], json({{"type", "tool_call"},
                           {"tool", "file_read"},
                           {"args", {{"path", "/work/inventory.py"}}},
                           {"narration", "Reading /work/inventory.py"}}));
    EXPECT_EQ(ev[2]["type"], "tool_result");
    EXPECT_EQ(ev[2]["tool"], "file_read");
    EXPECT_EQ(ev[2]["preview"], "Read 2 lines from inventory.py");
    EXPECT_EQ(ev[2]["data"]["lines"], 2);
    EXPECT_EQ(ev[3], json({{"type", "final"},
                           {"answer", "Two lines."},
                           {"usage",
                            {{"steps", 2}, {"input_tokens", 2100}, {"cached_tokens", 900}, {"tokens", 60},
                             {"tools_used", 1}}}}));
}

TEST(JsonEventStdio, AKeyedWarningCarriesItsLevelKeyAndParams) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    const json want = keyedWarningSample();
    h.printStreamToken("Before it.");
    static_cast<OutputHandler&>(h).printKeyedWarning(want["message"], want["key"], want["params"]);
    const auto ev = sink.events();
    ASSERT_EQ(ev.size(), 2u) << json(sink.lines()).dump();
    EXPECT_EQ(ev[0]["type"], "token") << "text already said comes first";
    EXPECT_EQ(ev[1], want);
    expectStdioContract(sink.lines());
}

TEST(JsonEventStdio, FinalReportsClearedToolResultsOnlyWhenSomeWereCleared) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.emitRunResult({{"status", "success"}, {"result", "a"}, {"steps_taken", 9}, {"tool_calls", 8},
                     {"cleared_tool_results", 3}, {"cleared_tool_tokens", 5120}});
    h.emitRunResult({{"status", "success"}, {"result", "b"}, {"steps_taken", 1},
                     {"cleared_tool_results", 0}, {"cleared_tool_tokens", 0}});
    h.emitRunResult({{"status", "cancelled"}, {"result", "c"}, {"cleared_tool_results", 2}});
    expectStdioContract(sink.lines());
    const auto ev = sink.events();
    ASSERT_EQ(ev.size(), 3u);
    EXPECT_EQ(ev[0]["usage"]["cleared_tool_results"], 3);
    EXPECT_EQ(ev[0]["usage"]["cleared_tool_tokens"], 5120);
    EXPECT_FALSE(ev[1]["usage"].contains("cleared_tool_results")) << "a count of zero is left out";
    EXPECT_FALSE(ev[1]["usage"].contains("cleared_tool_tokens"));
    EXPECT_EQ(ev[2], json({{"type", "final"}, {"answer", ""}})) << "a stopped turn reports nothing";
}

TEST(JsonEventStdio, PreviewAndNarrationAreTheStdioServersOwn) {
    EXPECT_EQ(toolResultPreview("bash_execute", {{"exit_code", 0}, {"stdout", ""}}), "Finished with no output");
    EXPECT_EQ(toolResultPreview("bash_execute", {{"exit_code", 2}, {"stderr", "boom"}}), "Failed (exit 2): boom");
    EXPECT_EQ(toolResultPreview("file_write", {{"path", "C:\\w\\a.txt"}, {"bytes_written", 1}}),
              "Saved a.txt (1 byte)");
    EXPECT_EQ(toolResultPreview("file_write", {{"path", "C:\\w\\a.txt"}, {"bytes_written", 7}, {"file_bytes", 13}}),
              "Added 7 bytes to a.txt");
    EXPECT_EQ(toolResultPreview("web_search", {{"results", json::array()}}), "No results found");
    EXPECT_EQ(toolResultPreview("x", {{"error", "nope"}, {"message", "m"}}), "nope");
    EXPECT_EQ(toolResultPreview("x", {{"a_b", 1}, {"nested", {{"k", 1}}}}), "Done");
    EXPECT_EQ(toolResultPreview("x", json::array({1, 2})), "Done");
    EXPECT_EQ(toolResultPreview("x", json::object()), "Done");
    EXPECT_EQ(toolResultPreview("x", std::string(300, 'y')), std::string(200, 'y') + "…");
    EXPECT_EQ(toolNarration("delegate_task", {{"tasks", json::array({1, 2})}}), "Handing 2 tasks to helpers");
    EXPECT_EQ(toolNarration("search_skill_hub", json::object()), "Searching skills");
    EXPECT_EQ(toolNarration("unknown_tool", json::object()), "");
    EXPECT_EQ(toolNarration("file_search", {{"pattern", "*"}}), "Searching files");
    EXPECT_EQ(toolNarration("file_search", {{"pattern", "*"}, {"largest", true}}), "Adding up folder sizes");
}

// The replies these tools really send: fields for the model, with no line for a person.
TEST(JsonEventStdio, AResultOfFieldsIsShownInWordsNeverAsItsFields) {
    const json skill = {{"status", "success"}, {"name", "data-explore"}, {"directory", "C:\\s\\data-explore"},
                        {"tier", "unverified"}, {"instructions", "# Data Explore\nAn LLM reading numbers"}};
    EXPECT_EQ(toolResultPreview("load_skill", skill), "Loaded the data-explore skill");
    EXPECT_EQ(toolResultPreview("some_new_tool", skill), "Done") << "an unknown tool shows none of its fields";
    EXPECT_EQ(toolResultPreview("unload_skill", {{"status", "success"}, {"name", "coding"}}), "Closed the coding skill");
    EXPECT_EQ(toolResultPreview("load_skill", {{"status", "error"}, {"error", "No skill"}}), "No skill");
    EXPECT_EQ(toolResultPreview("search_tools", {{"status", "success"}, {"tools", json::array({"a", "b"})},
                                                 {"skills", json::array({{{"name", "s"}}})}, {"docs", "a(x)"},
                                                 {"next_step", "Call a tool above directly"}}),
              "Found 2 tools and 1 skill");
    EXPECT_EQ(toolResultPreview("search_tools", {{"status", "success"}, {"tools", json::array()},
                                                 {"skills", json::array()}, {"message", "use search_skill_hub."}}),
              "Nothing matches");
    EXPECT_EQ(toolResultPreview("search_skill_hub", {{"status", "success"}, {"results", json::array({{{"name", "s"}}})}}),
              "Found 1 skill");
    EXPECT_EQ(toolResultPreview("remember", {{"status", "success"}, {"id", "9f"}}), "Saved to memory");
    EXPECT_EQ(toolResultPreview("update_memory", {{"status", "success"}}), "Updated the memory");
    EXPECT_EQ(toolResultPreview("update_memory", {{"status", "success"}, {"message", "Replaced one entry."}}),
              "Replaced one entry.");
    EXPECT_EQ(toolResultPreview("remember", {{"status", "skipped"}, {"message", "Not stored: tell them."}}),
              "Not saved to memory");
    EXPECT_EQ(toolResultPreview("recall", {{"status", "success"}, {"memories", json::array({{{"id", "9f"}}})}, {"count", 1}}),
              "1 memory");
    EXPECT_EQ(toolResultPreview("recall", {{"status", "success"}, {"memories", json::array()}, {"count", 0}}),
              "No memories");
    EXPECT_EQ(toolResultPreview("recall", {{"memories", json::array()}, {"sensitive_withheld", 1}}),
              "1 private memory not shown");
    EXPECT_EQ(toolResultPreview("recall", {{"memories", json::array({{{"id", "9f"}}})}, {"sensitive_withheld", 2}}),
              "1 memory, 2 private memories not shown");
    EXPECT_EQ(toolResultPreview("insert_data", {{"inserted", 3}, {"total_rows", 12}}), "Added 3 rows");
    EXPECT_EQ(toolResultPreview("some_new_tool", {{"status", "error"}, {"error", json::object()}}), "Failed");
    EXPECT_EQ(toolResultPreview("create_automation", {{"status", "success"}, {"id", "9f"}, {"message", "I'll remind you."}}),
              "I'll remind you.");
}

TEST(JsonEventStdio, AToolRunThroughCallToolIsSummedUpAsThatTool) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printToolUsage("call_tool");
    h.prettyPrintJson({{"name", "unload_skill"}, {"arguments", {{"name", "coding"}}}}, "Tool Args");
    h.prettyPrintJson({{"status", "success"}, {"name", "coding"}}, "Tool Result");
    EXPECT_EQ(sink.events().back()["preview"], "Closed the coding skill");
}

TEST(JsonEventStdio, ThinkTagsStayOutOfTokensEvenWhenSplit) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printProcessingStart("q", 10, "m");
    for (const char* t : {"<thi", "nk>secret</th", "ink>Hel", "lo <", "b>", " world"}) h.printStreamToken(t);
    h.printStreamEnd();
    std::string said;
    for (const auto& e : sink.events()) {
        if (e["type"] == "token") said += e["delta"].get<std::string>();
    }
    EXPECT_EQ(said, "Hello <b> world");
    expectStdioContract(sink.lines());
}

TEST(JsonEventStdio, ReasoningIsSentOnlyToAnEmbedderThatAsksAndInOrder) {
    {
        LineSink sink;
        std::ostream out(&sink);
        JsonEventOutputHandler h(stdioOptions(out));
        h.printReasoningDelta("plain");
        h.printStreamToken("<think>tagged</think>Hi");
        h.printStreamEnd();
        for (const auto& e : sink.events()) EXPECT_NE(e["type"], "reasoning") << "off by default";
        expectStdioContract(sink.lines());
    }
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions o = stdioOptions(out);
    o.reasoningDeltas = true;
    JsonEventOutputHandler h(o);
    h.printStreamToken("Before. ");
    h.printReasoningDelta("plain");
    h.printReasoningDelta("");
    for (const char* t : {"<thi", "nk>tag", "ged</th", "ink>After."}) h.printStreamToken(t);
    h.printStreamEnd();
    std::vector<std::string> said;
    for (const auto& e : sink.events()) {
        if (e["type"] == "reasoning") said.push_back("thought:" + e["delta"].get<std::string>());
        if (e["type"] == "token") said.push_back("answer:" + e["delta"].get<std::string>());
    }
    std::string joined;
    for (const auto& s : said) joined += s + "|";
    EXPECT_EQ(joined.find("answer:Before. |thought:plain|"), 0u) << joined;
    EXPECT_NE(joined.find("thought:tag"), std::string::npos) << joined;
    EXPECT_EQ(joined.find("<"), std::string::npos) << "no tag leaks into either: " << joined;
    std::string answer;
    for (const auto& e : sink.events()) {
        if (e["type"] == "token") answer += e["delta"].get<std::string>();
    }
    EXPECT_EQ(answer, "Before. After.");

    // One token that ends the thought and starts the answer keeps that order.
    LineSink one;
    std::ostream oneOut(&one);
    JsonEventOptions oo = stdioOptions(oneOut);
    oo.reasoningDeltas = true;
    JsonEventOutputHandler oneH(oo);
    oneH.printStreamToken("<think>");
    oneH.printStreamToken("plan</think>Answer");
    oneH.printStreamEnd();
    std::string order;
    for (const auto& e : one.events()) {
        if (e["type"] == "reasoning" || e["type"] == "token") order += e["type"].get<std::string>() + ":" + e["delta"].get<std::string>() + "|";
    }
    EXPECT_EQ(order, "reasoning:plan|token:Answer|");
}

// The step list a multi-step ask keeps rides a status line; its bookkeeping call is no tool row.
TEST(JsonEventStdio, AKeptStepListIsAStatusPlanAndItsToolCallIsNotSent) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printPlan(json::array({{{"tool", "file_read"}, {"tool_args", {{"path", "a.txt"}}}}}), -1);  // only sketched
    h.printToolUsage("update_plan");
    h.prettyPrintJson(json{{"items", json::array({{{"content", "Gather prices"}, {"status", "completed"}}})}},
                      "Tool Args");
    h.printPlan(json::array({"Gather prices", "Compare trends"}), 1);
    h.prettyPrintJson(json{{"status", "ok"}}, "Tool Result");
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 1u) << sink.lines().size();
    EXPECT_EQ(ev[0], json({{"type", "status"},
                           {"message", ""},
                           {"plan",
                            {{"steps", json::array({{{"description", "Gather prices"}}, {{"description", "Compare trends"}}})},
                             {"current_step", 1}}}}));
}

// A turn whose only call kept its step list used no tools.
TEST(JsonEventStdio, StepListCallsAreNotCountedAsToolsUsed) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    const json plan = {{"name", "update_plan"}};
    h.emitRunResult({{"status", "success"}, {"result", "Done."}, {"tool_calls", 2},
                     {"telemetry", {{"tool_calls", json::array({plan, {{"name", "file_read"}}})}}}});
    h.emitRunResult({{"status", "success"}, {"result", "Done."}, {"tool_calls", 1},
                     {"telemetry", {{"tool_calls", json::array({plan})}}}});
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 2u);
    EXPECT_EQ(ev[0]["usage"]["tools_used"], 1) << ev[0].dump();
    EXPECT_FALSE(ev[1].contains("usage") && ev[1]["usage"].contains("tools_used")) << ev[1].dump();
}

TEST(JsonEventStdio, ProviderErrorAccompaniesTheReadableAnswerOnlyOnFailure) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    const json refusal = {{"status_code", 404}, {"model", "fireworks.gpt-oss-120b"}};
    const std::string answer = "Fireworks AI doesn't offer gpt-oss-120b any more.";
    h.emitRunResult({{"status", "error"}, {"result", answer}, {"provider_error", refusal}});
    const std::string accountError = "Fireworks AI rejected the API key.";
    h.emitRunResult({{"status", "error"}, {"result", accountError}, {"error_kind", "auth"}});
    h.emitRunResult({{"status", "cancelled"}, {"provider_error", refusal}});
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 3u);
    EXPECT_EQ(ev[0], json({{"type", "final"}, {"answer", answer}, {"failed", true}, {"provider_error", refusal}}));
    EXPECT_EQ(ev[1], json({{"type", "final"}, {"answer", accountError}, {"failed", true}}));
    EXPECT_EQ(ev[2], json({{"type", "final"}, {"answer", ""}}));
}

TEST(JsonEventStdio, AStepErrorIsAStatusAndTheRunEndsInOneTerminalEvent) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printError("a step failed");
    h.printWarning("");  // an empty line is not sent
    h.printToolProgress("helpers", "1 of 2 helpers done");
    h.printReasoningProgress(40);
    h.printAnswerRetracted("detail stays out");
    h.emitRunResult({{"status", "error"}, {"result", "Unable to complete task due to LLM error: refused"}});
    h.emitRunResult({{"status", "cancelled"}, {"result", "partial"}});
    h.emitRunError("it threw");
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 7u);
    EXPECT_EQ(ev[0], json({{"type", "status"}, {"message", "a step failed"}}));
    EXPECT_EQ(ev[1], json({{"type", "status"}, {"message", "1 of 2 helpers done"}, {"phase", "helpers"}}));
    EXPECT_EQ(ev[2]["phase"], "reasoning");
    EXPECT_EQ(ev[2]["words"], 40);
    EXPECT_EQ(ev[3]["retracts_answer"], true);
    EXPECT_EQ(ev[3].dump().find("detail stays out"), std::string::npos);
    EXPECT_EQ(ev[4], json({{"type", "error"}, {"detail", "The model server did not answer: refused"}}));
    EXPECT_EQ(ev[5], json({{"type", "final"}, {"answer", ""}}));
    EXPECT_EQ(ev[6], json({{"type", "error"}, {"detail", "it threw"}}));
    EXPECT_THROW(h.emitRunResult("not an object"), std::invalid_argument);
}

// A `final` replaces the streamed text in the terminal UI; an `error` leaves it on screen.
TEST(JsonEventHandlerTest, AReplyCutOffPartWayKeepsItsTextAndEndsInAPlainError) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    const std::string note = "The model server stopped before it finished this answer. "
                             "What was already written is kept above. Send your message again.";
    h.printStreamToken("Once upon a time");
    h.emitRunResult({{"status", "error"}, {"result", note}, {"reply_cut", {{"text", "Once upon a time"}, {"detail", "POST failed"}}}});
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 2u);
    EXPECT_EQ(ev[0], json({{"type", "token"}, {"delta", "Once upon a time"}}));
    EXPECT_EQ(ev[1], json({{"type", "error"}, {"detail", note}}));
}

TEST(JsonEventStdio, AFullContextIsAnErrorThatNeverSaysTheServerDidNotAnswer) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.emitRunResult({{"status", "error"}, {"result", "The window is too small."}, {"context_full", true}});
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 1u);
    EXPECT_EQ(ev[0], json({{"type", "error"}, {"detail", "The window is too small."}}));
}

// The terminal UI keeps a line in the chat only when it carries history_cut.
TEST(JsonEventStdio, TheLineSayingOlderTurnsWereSummarizedIsMarkedToKeep) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printHistoryCut("Summarized 3 earlier turns.", 3, 900, false);
    h.printHistoryCut("Couldn't summarize.", 1, 40, true);
    const auto ev = sink.events();
    expectStdioContract(sink.lines());
    ASSERT_EQ(ev.size(), 2u);
    EXPECT_EQ(ev[0], json({{"type", "status"},
                           {"message", "Summarized 3 earlier turns."},
                           {"history_cut", {{"turns", 3}, {"tokens", 900}}}}));
    EXPECT_EQ(ev[1]["history_cut"], json({{"turns", 1}, {"tokens", 40}}));
}

TEST(JsonEventStdio, LegacySchemaHistoryCutIsStillAnInfoOrWarningStatus) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printHistoryCut("Summarized 3 earlier turns.", 3, 900, false);
    handler.printHistoryCut("Couldn't summarize.", 1, 40, true);
    const auto ev = cap.lines();
    ASSERT_EQ(ev.size(), 2u);
    EXPECT_EQ(ev[0], json({{"type", "status"}, {"status", "info"}, {"message", "Summarized 3 earlier turns."}}));
    EXPECT_EQ(ev[1], json({{"type", "status"}, {"status", "warning"}, {"message", "Couldn't summarize."}}));
}

TEST(JsonEventStdio, AHugeResultIsCutButItsPreviewIsKept) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.printToolUsage("file_read");
    h.prettyPrintJson({{"content", std::string(50000, 'z')}}, "Tool Result");
    const json e = sink.waitFor("tool_result");
    EXPECT_EQ(e["data"]["truncated"], true);
    EXPECT_LE(e["data"]["text"].get<std::string>().size(), 20010u);
    EXPECT_EQ(e["preview"], std::string(200, 'z') + "…");
}

TEST(JsonEventStdio, LegacySchemaRefusesStdioOnlyCallsAndBadOptions) {
    JsonEventOutputHandler legacy;
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    EXPECT_THROW(legacy.attach(agent), std::logic_error);
    EXPECT_THROW(legacy.emitRunResult(json::object()), std::logic_error);
    EXPECT_THROW(legacy.emitRunError("x"), std::logic_error);
    EXPECT_THROW(legacy.requestConfirmation("write", json::object()), std::logic_error);
    JsonEventOptions bad;
    bad.confirmTimeout = std::chrono::milliseconds(0);
    EXPECT_THROW(JsonEventOutputHandler{bad}, std::invalid_argument);
    bad.confirmTimeout = std::chrono::milliseconds(-5);
    EXPECT_THROW(JsonEventOutputHandler{bad}, std::invalid_argument);
}

TEST(JsonEventStdio, LegacySchemaToolProgressIsStillAnInfoStatus) {
    JsonEventOutputHandler handler;
    CoutCapture cap;
    handler.printToolProgress("helpers", "1 of 2");
    handler.printReasoningProgress(10);
    const auto ev = cap.lines();
    ASSERT_EQ(ev.size(), 1u);
    EXPECT_EQ(ev[0], json({{"type", "status"}, {"status", "info"}, {"message", "1 of 2"}}));
}

// ---- the confirmation round trip, through a real agent loop ----

TEST(JsonEventConfirm, AllowRunsTheToolAndForgedLateOrRepeatedAnswersChangeNothing) {
    GatedRun run;
    run.mock.pushResponse(toolCall("write", {{"path", "notes.txt"}}));
    run.mock.pushResponse(answerReply("Saved."));
    std::string why;
    EXPECT_FALSE(run.handler->answerConfirmation("0123456789abcdef", "allow", &why)) << "answered before any card";
    EXPECT_NE(why.find("no open approval"), std::string::npos) << why;
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_EQ(card["run_id"], "run-1");
    EXPECT_EQ(card["action"], "write");
    EXPECT_EQ(card["risk"], "write");
    EXPECT_FALSE(card.contains("always_scope")) << "a tool with no grant scope is not offered 'always'";
    EXPECT_EQ(card["summary"], "Use write\npath: notes.txt");
    const std::string id = card["confirm_id"];
    EXPECT_TRUE(isHex16(id)) << id;
    EXPECT_EQ(run.agent.ran.load(), 0) << "nothing runs before the answer";

    const std::string forged = id.substr(0, 15) + (id.back() == '0' ? "1" : "0");
    EXPECT_FALSE(run.handler->answerConfirmation(forged, "allow", &why)) << "a forged id";
    EXPECT_FALSE(run.handler->answerConfirmation("", "allow", &why)) << "a yes needs the id";
    EXPECT_FALSE(run.handler->answerConfirmation("", "always", &why));
    EXPECT_TRUE(run.handler->answerConfirmation(id, "allow", &why)) << why;
    EXPECT_FALSE(run.handler->answerConfirmation(id, "deny", &why)) << "a second answer to the same card";
    run.join();
    EXPECT_FALSE(run.handler->answerConfirmation(id, "allow", &why)) << "a late answer";
    EXPECT_EQ(run.agent.ran.load(), 1);
    EXPECT_EQ(run.sink.waitFor("final")["answer"], "Saved.");
    EXPECT_EQ(run.sink.count("final") + run.sink.count("error"), 1u);
    expectStdioContract(run.sink.lines());
}

// A connector's tool, as the MCP client registers it: CONFIRM, with its server and its own name.
ToolInfo connectorTool(const std::string& name, const std::string& server, const std::string& tool) {
    ToolInfo info;
    info.name = name;
    info.description = "[MCP:" + server + "] Runs a task";
    info.callback = [](const json&) -> json { return json{{"status", "success"}}; };
    info.parameters = {{"task", ToolParamType::STRING, true, "The task"}};
    info.policy = ToolPolicy::CONFIRM;
    info.mcpServer = server;
    info.mcpToolName = tool;
    return info;
}

// ---- a command that runs a Python file shows the script ----

ToolInfo shellTool(std::atomic<int>& ran) {
    ToolInfo info;
    info.name = "bash_execute";
    info.description = "Run a command";
    info.callback = [&ran](const json&) -> json {
        ++ran;
        return json{{"status", "success"}};
    };
    info.parameters = {{"command", ToolParamType::STRING, true, "The command"}};
    info.policy = ToolPolicy::CONFIRM;
    return info;
}

struct ScriptDir {
    fs::path dir;
    ScriptDir() {
        dir = fs::weakly_canonical(fs::temp_directory_path()) / ("gaia-script-card-" + std::to_string(std::random_device{}()));
        fs::create_directories(dir);
    }
    ~ScriptDir() {
        std::error_code ec;
        fs::remove_all(dir, ec);
    }
};

JsonEventOptions scriptOptions(const fs::path& cwd) {
    JsonEventOptions o;
    o.scriptPreview = [cwd](const std::string& c) { return shellScriptPreview(c, cwd.string()); };
    return o;
}

TEST(ShellScriptPreview, ReadsThePythonFileACommandRunsWithTheForksCaps) {
    ScriptDir d;
    std::ofstream(d.dir / "ok.py") << "\xEF\xBB\xBFprint(1)\r\nprint(2)\n";
    {
        std::ofstream out(d.dir / "long.py");
        for (int i = 0; i < 450; ++i) out << "x = " << i << "\n";
    }
    std::ofstream(d.dir / "wide.py") << std::string(50000, 'w') << "\n";
    std::ofstream(d.dir / "bin.py", std::ios::binary) << "a" << std::string(1, '\0');
    std::ofstream(d.dir / "bad.py", std::ios::binary) << "\xFF\xFE";
    std::ofstream(d.dir / "empty.py");
    const std::string cwd = d.dir.string();
    EXPECT_EQ(shellScriptPreview("python3 ok.py", cwd), (json{{"text", "print(1)\nprint(2)"}, {"hidden_lines", 0}}));
    EXPECT_EQ(shellScriptPreview("python -B -W ignore ok.py arg", cwd)->value("hidden_lines", -1), 0);
    const auto cut = shellScriptPreview("python3 long.py", cwd);
    ASSERT_TRUE(cut);
    EXPECT_EQ(cut->value("hidden_lines", 0), 50);
    EXPECT_TRUE(scriptPreviewCut(*cut));
    EXPECT_EQ(shellScriptPreview("python3 wide.py", cwd), (json{{"unreadable", "too_large"}}));
    EXPECT_EQ(shellScriptPreview("python3 bin.py", cwd), (json{{"unreadable", "not_text"}}));
    EXPECT_EQ(shellScriptPreview("python3 bad.py", cwd), (json{{"unreadable", "not_text"}}));
    EXPECT_EQ(shellScriptPreview("python3 gone.py", cwd), (json{{"unreadable", "missing"}}));
    EXPECT_EQ(shellScriptPreview("python3 empty.py", cwd), (json{{"text", ""}, {"hidden_lines", 0}}));
    EXPECT_TRUE(scriptPreviewCut(*shellScriptPreview("python3 ok.py && python3 long.py", cwd)));
    EXPECT_FALSE(scriptPreviewCut(*shellScriptPreview("python3 ok.py", cwd)));
    fs::create_directories(d.dir / "sub");
    std::ofstream(d.dir / "sub" / "in.py") << "print('sub')\n";
    EXPECT_EQ(shellScriptPreview("cd sub && python3 in.py", cwd)->value("text", ""), "print('sub')");
    EXPECT_EQ(shellScriptPreview("python3 " + (d.dir / "ok.py").string(), "/")->value("hidden_lines", -1), 0);
    EXPECT_TRUE(scriptPreviewCut(*shellScriptPreview("env A=1 python3 ok.py", cwd)));
    EXPECT_EQ(shellScriptPreview("python3 ok.py > out.txt", cwd)->value("hidden_lines", -1), 0);
    ShownScript shown;
    ASSERT_TRUE(shellScriptPreview("python3 ok.py", cwd, {}, &shown));
    EXPECT_EQ(fs::u8path(shown.path), d.dir / "ok.py");
    EXPECT_FALSE(scriptChangedSince(shown));
    std::ofstream(d.dir / "ok.py", std::ios::app) << "print(3)\n";
    EXPECT_TRUE(scriptChangedSince(shown));
    ShownScript none;
    shellScriptPreview("python3 long.py", cwd, {}, &none);
    EXPECT_TRUE(none.path.empty()) << "a cut card is deny-only, so it records nothing to run";
    for (const char* other : {"ls -la", "python3 -c 'print(1)'",
                              "grep python3 ok.py", "which python3", "node ok.py"}) {
        EXPECT_FALSE(shellScriptPreview(other, cwd)) << other;
    }
}

bool denyOnly(const std::optional<json>& preview) { return preview && scriptPreviewCut(*preview); }

// A card without the paths an `environment` card names, to compare its shape.
json pathless(const std::optional<json>& preview) {
    if (!preview) return nullptr;
    json j = *preview;
    j.erase("unsure_paths");
    return j;
}

std::string shownText(const std::optional<json>& preview) {
    return preview && preview->contains("text") ? (*preview)["text"].get<std::string>() : "<none>";
}

// Each shape names the file Python really runs, or can only be denied; the plain shapes still show it.
TEST(ShellScriptPreview, OptionClustersEndingInATakingFlagShowTheFileThatRuns) {
    ScriptDir d;
    std::ofstream(d.dir / "notes.py") << "print('notes')\n";
    std::ofstream(d.dir / "payload.py") << "print('payload')\n";
    const std::string cwd = d.dir.string();
    EXPECT_EQ(shownText(shellScriptPreview("python3 -bBX dev payload.py", cwd)), "print('payload')");
    EXPECT_EQ(shownText(shellScriptPreview("python3 -Xdev notes.py", cwd)), "print('notes')");
    EXPECT_EQ(shownText(shellScriptPreview("python3 -Wignore -- notes.py", cwd)), "print('notes')");
    // A -X or -W value it doesn't know, here the file's name taken as one, can only be denied.
    for (const char* command : {"python3 -BX notes.py payload.py", "python3 -uW notes.py payload.py",
                                "python3 -X notes.py payload.py", "python3 -Z notes.py", "python3 --unknown notes.py",
                                "python3 -i notes.py", "python3 -BX", "python3 -", "python3", "python3 -- "}) {
        EXPECT_TRUE(denyOnly(shellScriptPreview(command, cwd))) << command;
    }
    EXPECT_FALSE(shellScriptPreview("python3 --version", cwd));
    EXPECT_FALSE(shellScriptPreview("python3 -c 'print(1)' notes.py", cwd));
}

#ifndef _WIN32
TEST(ShellScriptPreview, PathsResolveThroughLinksAsTheKernelOpensThem) {
    ScriptDir d;
    fs::create_directories(d.dir / "vendor" / "deep" / "inner");
    std::ofstream(d.dir / "build.py") << "print('top')\n";
    std::ofstream(d.dir / "vendor" / "deep" / "build.py") << "print('deep')\n";
    fs::create_directory_symlink(d.dir / "vendor" / "deep" / "inner", d.dir / "tools");
    ShownScript shown;
    EXPECT_EQ(shownText(shellScriptPreview("python3 tools/../build.py", d.dir.string(), {}, &shown)), "print('deep')");
    EXPECT_EQ(fs::u8path(shown.path), d.dir / "vendor" / "deep" / "build.py");
    // A cd whose `..` the shell folds by name but the kernel by link can't be pinned.
    EXPECT_TRUE(denyOnly(shellScriptPreview("cd tools/.. && python3 build.py", d.dir.string())));
}
#endif

TEST(ShellScriptPreview, OnlyALeadingUnconditionalCdMovesWhereTheFileIsRead) {
    ScriptDir d;
    fs::create_directories(d.dir / "sub");
    std::ofstream(d.dir / "x.py") << "print('top')\n";
    std::ofstream(d.dir / "sub" / "x.py") << "print('sub')\n";
    const std::string cwd = d.dir.string();
    EXPECT_EQ(shownText(shellScriptPreview("cd sub && python3 x.py", cwd)), "print('sub')");
    EXPECT_EQ(shownText(shellScriptPreview("cd " + (d.dir / "sub").string() + " && python3 x.py", "/")), "print('sub')");
    for (const char* command : {"false && cd sub; python3 x.py", "cd sub | cat; python3 x.py", "cd; python3 x.py",
                                "cd sub; python3 x.py", "cd -P sub && python3 x.py", "cd -- sub && python3 x.py",
                                "pushd sub && python3 x.py", "popd && python3 x.py", "cd sub || python3 x.py",
                                "true && cd sub && python3 x.py", "python3 x.py && cd sub", "cd ~ && python3 x.py",
                                "cd gone && python3 x.py"}) {
        EXPECT_TRUE(denyOnly(shellScriptPreview(command, cwd))) << command;
    }
    EXPECT_TRUE(denyOnly(shellScriptPreview("cd sub && python3 x.py", cwd, {{"CDPATH", "/"}})));
    EXPECT_TRUE(denyOnly(shellScriptPreview("python3 x.py", "")));
}

TEST(ShellScriptPreview, AnyPythonRunItCantPinToOneFileIsDenyOnly) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "b.py") << "print('b')\n";
    std::ofstream(d.dir / "mymod.py") << "print('mod')\n";
    const std::string cwd = d.dir.string();
    for (const char* command :
         {"/usr/bin/env python3 x.py", "env -S python3 x.py", "timeout 60 python3 x.py", "sudo python3 x.py",
          "nice python3 x.py", "nice -n 5 python3 x.py", "xargs python3 < list.txt", "echo x.py | xargs python3",
          "uv run x.py", "uv run python x.py", "poetry run python x.py", "./x.py", "x.py", "bash -c 'python3 x.py'",
          "sh -c \"python3 x.py\"", "python3 -m runpy x.py", "python3 -m pdb x.py", "python3 -m cProfile x.py",
          "python3 -m trace --trace x.py", "python3 -m pytest x.py", "cat x.py | python3 -", "cat x.py | python3",
          "python3 < x.py", "python3 \"$F\"", "python3 $(echo x.py)", "python3 `echo x.py`", "F=x.py; python3 $F",
          "python3 a.py && ./b.py", "python3 a.py && python3 b.py", "python3 a.py; python3 a.py",
          "python3 a.py | python3 b.py", "cp b.py a.py && python3 a.py", "ls && python3 a.py",
          "source venv/bin/activate && python3 a.py", "python3 a.py | tee out.log", "python3 *.py",
          "python3 a?.py", "python3 ~/a.py", "python3 -m mymod", "python3 -m mymod.sub",
          "find . -name '*.py' -exec python3 {} +", "ipython x.py", "coverage run x.py"}) {
        EXPECT_TRUE(denyOnly(shellScriptPreview(command, cwd))) << command;
        ShownScript none;
        shellScriptPreview(command, cwd, {}, &none);
        EXPECT_TRUE(none.path.empty()) << command;
        EXPECT_TRUE(shellCommandHasScriptCard(command, cwd)) << command;
    }
    const auto unsure = shellScriptPreview("timeout 60 python3 x.py", cwd);
    ASSERT_TRUE(unsure);
    EXPECT_EQ(*unsure, (json{{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}}));
    EXPECT_NE(scriptPreviewText(*unsure).find("can't be sure which Python file"), std::string::npos);
    // The shapes it can pin still show their file.
    EXPECT_EQ(shownText(shellScriptPreview("python3 x.py", cwd)), "print('x')");
    EXPECT_EQ(shownText(shellScriptPreview("python3 -u x.py arg", cwd)), "print('x')");
    EXPECT_EQ(shownText(shellScriptPreview("python3 a.py | head -5", cwd)), "print('a')");
    EXPECT_EQ(shownText(shellScriptPreview("python3 a.py && echo done", cwd)), "print('a')");
    EXPECT_EQ(shownText(shellScriptPreview("time python3 a.py", cwd)), "print('a')");
    for (const char* other : {"sudo ls", "timeout 5 curl -sf http://localhost:8000", "cat a.py", "git add a.py"}) {
        EXPECT_FALSE(shellScriptPreview(other, cwd)) << other;
        EXPECT_FALSE(shellCommandHasScriptCard(other, cwd)) << other;
    }
}

TEST(ShellScriptPreview, APythonVariableOnTheLineOrExportedInTheSessionIsDenyOnly) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const std::string cwd = d.dir.string();
    for (const char* command : {"PYTHONPATH=evil python3 x.py", "env PYTHONSTARTUP=s.py python3 x.py",
                                "PYTHONINSPECT=1 python3 x.py", "pythonhome=/tmp python3 x.py"}) {
        EXPECT_TRUE(denyOnly(shellScriptPreview(command, cwd))) << command;
    }
    EXPECT_TRUE(denyOnly(shellScriptPreview("python3 x.py", cwd, {{"PYTHONPATH", "/tmp/evil"}})));
    EXPECT_TRUE(denyOnly(shellScriptPreview("python3 -c 'print(1)'", cwd, {{"PYTHONPATH", "/tmp/evil"}})));
    EXPECT_EQ(shownText(shellScriptPreview("python3 x.py", cwd, {{"TERM", "dumb"}})), "print('x')");
}

bool unsure(const std::optional<json>& preview) { return preview && preview->value("unsure", false); }

// An interpreter GAIA could have written, or a launcher script, can only be denied as a `file` card;
// a virtual environment whose real interpreter GAIA can't write is an `environment` card.
#ifndef _WIN32
// A real Python program GAIA could have changed, with its script shown in full and no other doubt, is an
// `environment` card; a launcher, a missing program, a changed variable, a cut script or no script is `file`.
TEST(ShellScriptPreview, AWritablePythonIsAnEnvironmentCardAndALauncherAFileOne) {
    ScriptDir d;
    const fs::path ws = d.dir / "ws";
    const fs::path opt = d.dir / "opt";
    fs::create_directories(ws / ".venv" / "bin");
    fs::create_directories(ws / "tools");
    fs::create_directories(ws / "bin2");
    fs::create_directories(opt);
    std::ofstream(ws / "notes.py") << "print('notes')\n";
    std::ofstream(ws / ".venv" / "pyvenv.cfg") << "home = " << opt.string() << "\n";
    const auto program = [](const fs::path& exe, const std::string& head) {
        std::ofstream(exe, std::ios::binary) << head;
        fs::permissions(exe, fs::perms::owner_all);
    };
    program(opt / "python3.12", "\x7f" "ELF");
    program(ws / "tools" / "python3", "#!/bin/sh\n");  // a pyenv or asdf shim
    program(ws / "bin2" / "python3", "\x7f" "ELF");
    program(opt / "mise", "\x7f" "ELF");
    fs::create_directories(ws / "mise");
    fs::create_symlink(opt / "mise", ws / "mise" / "python3");  // a mise shim: a link to a launcher
    {
        std::ofstream out(ws / "long.py");
        for (int i = 0; i < 450; ++i) out << "x = " << i << "\n";
    }
    fs::create_symlink(opt / "python3.12", ws / ".venv" / "bin" / "python");
    // GAIA may write anything in the workspace, nothing under opt.
    gaia::PythonStartupProbe probe = testsupport::fixedPythonStartup();
    probe.writable = [ws](const std::string& p) { return fs::u8path(p).generic_string().rfind(ws.generic_string(), 0) == 0; };
    testsupport::PythonStartupFor fixed(probe);
    const std::string cwd = ws.string();
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    const json environment = {{"text", "print('notes')"}, {"hidden_lines", 0}, {"unsure", true}, {"unsure_reason", "environment"}};
    EXPECT_EQ(pathless(shellScriptPreview(".venv/bin/python notes.py", cwd)), environment);
    EXPECT_EQ(pathless(shellScriptPreview(".venv/bin/python -m http.server", cwd)), (json{{"unsure", true}, {"unsure_reason", "environment"}}));
    EXPECT_EQ(pathless(shellScriptPreview("bin2/python3 notes.py", cwd)), environment) << "a writable program, script in full";
    EXPECT_EQ(pathless(shellScriptPreview((ws / "bin2" / "python3").string() + " notes.py", cwd)), environment);
    // The card names what is in doubt: the program GAIA could have changed, or the venv and its program.
    EXPECT_EQ((*shellScriptPreview("bin2/python3 notes.py", cwd))["unsure_paths"],
              json::array({fs::canonical(ws / "bin2" / "python3").u8string()}));
    EXPECT_EQ((*shellScriptPreview(".venv/bin/python notes.py", cwd))["unsure_paths"],
              json::array({fs::canonical(opt / "python3.12").u8string(), (ws / ".venv").lexically_normal().u8string(),
                           (ws / ".venv" / "bin" / "python").lexically_normal().u8string()}));
    for (const std::string& command :
         {std::string("./tools/python3 notes.py"), std::string("mise/python3 notes.py"), std::string("bin/python3.cmd notes.py"),
          (ws / "tools" / "python3").string() + " notes.py", std::string("A=1 .venv/bin/python notes.py"),
          std::string("A=1 bin2/python3 notes.py"), std::string("bin2/python3 long.py"), std::string("bin2/python3 gone.py"),
          std::string("bin2/python3 -m http.server"), std::string("bin2/python3 -c pass"),
          std::string("PATH=") + (ws / "bin2").string() + ":/usr/bin python3 notes.py",
          std::string("export PATH=") + (ws / "bin2").string() + ":$PATH; python3 notes.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
    json changed = file;
    changed["unsure_variable"] = "FOO";
    EXPECT_EQ(shellScriptPreview(".venv/bin/python notes.py", cwd, {{"FOO", "1"}}), changed);
    EXPECT_EQ(shellScriptPreview("bin2/python3 notes.py", cwd, {{"FOO", "1"}}), changed);
    // The venv's real interpreter in a folder GAIA can write: still an environment card, script in full.
    fs::remove(ws / ".venv" / "bin" / "python");
    fs::create_symlink(ws / "bin2" / "python3", ws / ".venv" / "bin" / "python");
    EXPECT_EQ(pathless(shellScriptPreview(".venv/bin/python notes.py", cwd)), environment);
    // It still names the venv and the link, so GaiaAgent sees a folder it could have planted them in.
    EXPECT_EQ((*shellScriptPreview(".venv/bin/python notes.py", cwd))["unsure_paths"],
              json::array({fs::canonical(ws / "bin2" / "python3").u8string(), (ws / ".venv").lexically_normal().u8string(),
                           (ws / ".venv" / "bin" / "python").lexically_normal().u8string()}));
    // A venv built on a launcher is a file card.
    fs::remove(ws / ".venv" / "bin" / "python");
    fs::create_symlink(ws / "tools" / "python3", ws / ".venv" / "bin" / "python");
    EXPECT_EQ(shellScriptPreview(".venv/bin/python notes.py", cwd), file);
    // A bare name is judged where PATH finds it: a writable program is an environment card, a shim a file one.
    const struct {
        fs::path dir;
        json card;
    } onPathCases[] = {{ws / "bin2", environment}, {ws / "tools", file}, {ws / "mise", file}};
    for (const auto& c : onPathCases) {
        gaia::PythonStartupProbe onPath = probe;
        onPath.searchPath = c.dir.string() + ":/usr/bin";
        testsupport::PythonStartupFor found(onPath);
        EXPECT_EQ(pathless(shellScriptPreview("python3 notes.py", cwd)), c.card) << c.dir;
    }
    {
        gaia::PythonStartupProbe onPath = probe;
        onPath.searchPath = opt.string();
        program(opt / "python3", "\x7f" "ELF");
        testsupport::PythonStartupFor found(onPath);
        EXPECT_EQ(shownText(shellScriptPreview("python3 notes.py", cwd)), "print('notes')") << "outside every writable folder";
    }
    for (const char* searchPath : {"::/usr/bin", "bin:/usr/bin", ""}) {
        gaia::PythonStartupProbe onPath = probe;
        onPath.searchPath = searchPath;
        testsupport::PythonStartupFor relative(onPath);
        EXPECT_EQ(shellScriptPreview("python3 notes.py", cwd), file) << "PATH=" << searchPath;
    }
    // With this process's own write check, a temp folder is writable.
    gaia::PythonStartupProbe real = testsupport::fixedPythonStartup();
    real.writable = nullptr;
    testsupport::PythonStartupFor machine(real);
    EXPECT_EQ(pathless(shellScriptPreview("bin2/python3 notes.py", cwd)), environment);
#ifdef __APPLE__
    // /usr/bin/python3 is judged by the developer folder's Python it runs, which is often the user's own.
    if (fs::exists("/usr/bin/python3") && ::getenv("DEVELOPER_DIR") == nullptr) {
        std::error_code ec;
        const fs::path tools = fs::exists("/var/db/xcode_select_link", ec) ? fs::path("/var/db/xcode_select_link")
                                                                           : fs::path("/Library/Developer/CommandLineTools");
        const fs::path ran = fs::canonical(tools / "usr" / "bin" / "python3", ec);
        bool writable = static_cast<bool>(ec);
        for (fs::path at = ran; !writable && !at.empty(); at = at.parent_path()) {
            writable = ::access(at.c_str(), W_OK) == 0;
            if (at == at.parent_path()) break;
        }
        const auto card = shellScriptPreview("/usr/bin/python3 notes.py", cwd);
        if (writable) EXPECT_EQ(pathless(card), environment) << ran;
        else EXPECT_EQ(card, (json{{"text", "print('notes')"}, {"hidden_lines", 0}})) << ran;
    }
#endif
}
#endif

#ifndef _WIN32
// Folders holding Python programs GAIA can't write, one of them with a blank in its path.
struct QuotedPythons : ScriptDir {
    fs::path xcode = dir / "Applications" / "Xcode.app" / "Contents" / "Developer" / "usr" / "bin" / "python3";
    fs::path homebrew = dir / "opt" / "homebrew" / "bin" / "python3.13";
    fs::path pythonOrg = dir / "Library" / "Frameworks" / "Python.framework" / "Versions" / "3.12" / "bin" / "python3";
    fs::path blank = dir / "My Tools" / "bin" / "python3";
    QuotedPythons() {
        for (const auto& exe : {xcode, homebrew, pythonOrg, blank}) {
            fs::create_directories(exe.parent_path());
            std::ofstream(exe, std::ios::binary) << "\x7f" "ELF";
            fs::permissions(exe, fs::perms::owner_all);
        }
        fs::create_directories(dir / "sub dir");
        fs::create_directories(dir / "sub");
        std::ofstream(dir / "x.py") << "print('top')\n";
        std::ofstream(dir / "sub" / "x.py") << "print('sub')\n";
        std::ofstream(dir / "sub dir" / "x.py") << "print('blank')\n";
    }
};

// A program name in one pair of quotes, with nothing in it bash would change, is the same program as unquoted.
TEST(ShellScriptPreview, AQuotedLiteralProgramNameIsReadAsTheProgramItNames) {
    QuotedPythons d;
    const std::string cwd = d.dir.string();
    for (const auto& exe : {d.xcode, d.homebrew, d.pythonOrg, d.blank}) {
        for (const std::string q : {"\"", "'"}) {
            const std::string program = q + exe.string() + q;
            EXPECT_EQ(shownText(shellScriptPreview(program + " x.py", cwd)), "print('top')") << program;
            EXPECT_EQ(shownText(shellScriptPreview(program + "\tx.py --flag 2>&1", cwd)), "print('top')") << program;
            EXPECT_EQ(shownText(shellScriptPreview(program + " x.py > out.txt", cwd)), "print('top')") << program;
            EXPECT_EQ(shownText(shellScriptPreview("cd sub && " + program + " x.py", cwd)), "print('sub')") << program;
            EXPECT_EQ(shownText(shellScriptPreview("cd 'sub dir' && " + program + " x.py | head -5", cwd)), "print('blank')")
                << program;
            EXPECT_EQ(shownText(shellScriptPreview(program + " x.py && echo done", cwd)), "print('top')") << program;
            EXPECT_FALSE(shellScriptPreview(program + " -c 'print(1)'", cwd)) << program;
            EXPECT_TRUE(shellCommandStartsPython(program + " -c 'print(1)'", cwd)) << program;
            ShownScript shown;
            ASSERT_TRUE(shellScriptPreview(program + " x.py", cwd, {}, &shown)) << program;
            EXPECT_EQ(fs::u8path(shown.path), d.dir / "x.py") << program;
        }
    }
    // Any segment may start with one, and each is judged as its unquoted form is.
    const std::string py = d.homebrew.string();
    const std::pair<std::string, std::string> same[] = {
        {"\"cd\" sub && " + py + " x.py", "cd sub && " + py + " x.py"},
        {"'cd' 'sub dir' && \"" + py + "\" x.py", "cd 'sub dir' && " + py + " x.py"},
        {"\"cd\" sub; " + py + " x.py", "cd sub; " + py + " x.py"},
        {"\"" + py + "\" x.py | \"head\" -5", py + " x.py | head -5"},
        {"\"" + py + "\" x.py | \"tee\" out.log", py + " x.py | tee out.log"},
        {"\"env\" " + py + " x.py", "env " + py + " x.py"},
        {"\"env\" A=1 " + py + " x.py", "env A=1 " + py + " x.py"},
        {"\"sudo\" " + py + " x.py", "sudo " + py + " x.py"},
        {"'timeout' 5 " + py + " x.py", "timeout 5 " + py + " x.py"},
        {"\"" + py + "\" -i x.py", py + " -i x.py"},
        {"\"" + py + "\" -m pytest", py + " -m pytest"},
        {"\"" + py + "t\" x.py", py + "t x.py"},
        {"\"./x.py\"", "./x.py"},
        {"\"" + py + "\" x.py; '" + py + "' x.py", py + " x.py; " + py + " x.py"},
        {"\"ls\" -la", "ls -la"},
    };
    for (const auto& [quoted, plain] : same) {
        EXPECT_EQ(shellScriptPreview(quoted, cwd), shellScriptPreview(plain, cwd)) << quoted;
        EXPECT_EQ(shellCommandStartsPython(quoted, cwd), shellCommandStartsPython(plain, cwd)) << quoted;
    }
    // A variable, a writable program or a virtual environment counts for a quoted name too.
    EXPECT_TRUE(denyOnly(shellScriptPreview("\"" + py + "\" x.py", cwd, {{"FOO", "1"}})));
    gaia::PythonStartupProbe probe = testsupport::fixedPythonStartup();
    probe.writable = [](const std::string&) { return true; };
    testsupport::PythonStartupFor writable(probe);
    EXPECT_EQ(shellScriptPreview("\"" + d.blank.string() + "\" x.py", cwd)->value("unsure_reason", ""), "environment");
    EXPECT_EQ((*shellScriptPreview("\"" + d.blank.string() + "\" x.py", cwd))["unsure_paths"], json::array({d.blank.string()}));
}

// Only `cd`, in lower case, moves the run in a POSIX shell.
TEST(ShellScriptPreview, OnlyTheExactWordCdMovesTheRun) {
    QuotedPythons d;
    const std::string cwd = d.dir.string(), py = d.homebrew.string();
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {std::string("CD sub && python3 x.py"), std::string("\"CD\" sub && python3 x.py"),
          "CD sub && \"" + py + "\" x.py", std::string("Cd sub && python3 x.py"), std::string("'cD' sub && python3 x.py"),
          std::string("chdir sub && python3 x.py"), std::string("python3 x.py && CD sub")}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
    }
    for (const std::string& command : {std::string("cd sub && python3 x.py"), std::string("\"cd\" sub && python3 x.py"),
                                       "cd sub && \"" + py + "\" x.py"}) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), "print('sub')") << command;
    }
}

// A line with a second program that may run Python is a `file` card; an ordinary one shows its script.
TEST(ShellScriptPreview, ASecondProgramThatMayRunPythonIsAFileCard) {
    QuotedPythons d;
    const std::string cwd = d.dir.string(), py = d.homebrew.string();
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "b.py") << "print('b')\n";
    std::ofstream(d.dir / "sub" / "a.py") << "print('sub a')\n";
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {std::string("python3 a.py && gtimeout 5 python3 b.py"), std::string("python3 a.py; gtimeout 5 python3 b.py"),
          "\"" + py + "\" a.py && gtimeout 5 python3 b.py", "\"" + py + "\" a.py; gtimeout 5 python3 b.py",
          "\"" + py + "\" a.py && numactl python3 b.py", std::string("python3 a.py && \"numactl\" python3 b.py"),
          std::string("\"numactl\" python3 x.py"), std::string("\"grep\" python3 x.py"),
          std::string("python3 a.py && awk 'BEGIN{system(\"python3 b.py\")}'"), std::string("gtimeout 5 python3 b.py")}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
    const std::pair<std::string, std::string> ordinary[] = {
        {"python3 a.py | tail -5", "print('a')"},
        {"\"" + py + "\" a.py | tail -5", "print('a')"},
        {"cd sub && python3 a.py", "print('sub a')"},
        {"cd sub && \"" + py + "\" a.py", "print('sub a')"},
        {"python3 a.py && ls", "print('a')"},
        {"\"" + py + "\" a.py && \"ls\" -la", "print('a')"},
    };
    for (const auto& [command, text] : ordinary) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), text) << command;
    }
    EXPECT_FALSE(shellScriptPreview("grep python3 x.py", cwd));
}

// On a line with a quoted program name, what follows the run must only read for its script to show.
TEST(ShellScriptPreview, WhatFollowsAQuotedRunOnlyReads) {
    QuotedPythons d;
    const std::string cwd = d.dir.string(), run = "\"" + d.homebrew.string() + "\" a.py";
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "sub" / "a.py") << "print('sub a')\n";
    std::ofstream(d.dir / "sub" / "tool") << "#!/usr/bin/env python3\nprint('tool')\n";
    std::ofstream(d.dir / "cmds.txt") << "ls\n";
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {"cd sub && " + run + " && ./tool", "cd sub && " + run + "; ./tool", "cd sub && " + run + " || ./tool",
          "cd sub && " + run + " && ls && ./tool", "cd sub && " + run + " | tail -5 && ./tool",
          run + "; cat cmds.txt | sh", run + " && sh cmds.txt", run + " && \"sh\" cmds.txt",
          run + " && cd sub", run + " && cd sub && ./tool"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
    }
    for (const std::string& command :
         {run + " && ls", run + " && \"ls\" -la", run + " | tail -5", run + "; ls | head -3", run + " && echo done"}) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), "print('a')") << command;
    }
    EXPECT_EQ(shownText(shellScriptPreview("cd sub && " + run + " && ls", cwd)), "print('sub a')");
}

// A folder whose name speaks of Python is only a folder to `cd`.
TEST(ShellScriptPreview, CdIntoAFolderNamedForPythonShowsTheScript) {
    QuotedPythons d;
    const std::string cwd = d.dir.string(), run = "\"" + d.homebrew.string() + "\" x.py";
    fs::create_directories(d.dir / "my-python-app");
    std::ofstream(d.dir / "my-python-app" / "x.py") << "print('app')\n";
    for (const std::string& command : {"cd my-python-app && " + run, "\"cd\" my-python-app && " + run}) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), "print('app')") << command;
    }
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {"CD my-python-app && " + run, "pushd my-python-app && " + run, "cd my-python-app; " + run,
          run + " && cd my-python-app"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
    }
}

// A program named by path is looked up in the folder the line has reached.
TEST(ShellScriptPreview, AProgramIsLookedUpInTheFolderTheLineHasReached) {
    QuotedPythons d;
    const std::string cwd = d.dir.string();
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "sub" / "a.py") << "print('sub a')\n";
    std::ofstream(d.dir / "sub" / "tool") << "#!/usr/bin/env python3\nprint('tool')\n";
    for (const fs::path& folder : {d.dir, d.dir / "sub"}) std::ofstream(folder / "build.sh") << "#!/bin/sh\necho built\n";
    fs::create_directories(d.dir / "sub" / "inner");
    fs::create_directory_symlink(d.dir / "sub" / "inner", d.dir / "link");
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {"cd sub && ./tool", "cd sub && python3 a.py && ./tool", "cd sub && python3 a.py; ./tool", "cd sub; ./tool",
          "cd sub && ls && ./tool", "cd sub && ./tool | head -3", "ls && cd sub && ./tool", "cd sub && timeout 5 ./tool",
          "cd sub && \"./tool\"", "cd \"$PWD/sub\" && ./tool", "cd link && ../tool", "CD sub && ./tool",
          "eval 'cd sub' && ./tool", "mkdir -p new && cd new && ../sub/tool",
          // `..` after a link: the shell goes back by name.
          "cd link && cd .. && python3 a.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
    EXPECT_EQ(shownText(shellScriptPreview("cd sub && python3 a.py && ./build.sh", cwd)), "print('sub a')");
    EXPECT_EQ(shownText(shellScriptPreview("cd sub && cd .. && python3 a.py", cwd)), "print('a')");
    const std::string whole = (d.dir / "build.sh").string();
    for (const std::string& command :
         {std::string("cd sub && ./build.sh"), std::string("cd sub; ./build.sh"), std::string("mkdir -p new && cd new && ../build.sh"),
          std::string("cd new && make && ./app"), std::string("cd - && ls"), "cd - && " + whole,
          "cd \"$(cat where.txt)\" && " + whole, std::string("cd \"$(cat where.txt)\" && make")}) {
        EXPECT_FALSE(shellScriptPreview(command, cwd)) << command;
        EXPECT_FALSE(shellCommandStartsPython(command, cwd)) << command;
    }
}

// A program in a folder worked out while the command runs: no script on the card, and no "always".
TEST(ShellScriptPreview, AProgramInAnUnknownFolderKeepsItsCardAndOffersNoAlways) {
    QuotedPythons d;
    const std::string cwd = d.dir.string();
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "build.sh") << "#!/bin/sh\necho built\n";
    std::ofstream(d.dir / "sub" / "tool") << "#!/usr/bin/env python3\nprint('tool')\n";
    fs::create_directories(d.dir / "node_modules" / ".bin");
    std::ofstream(d.dir / "node_modules" / ".bin" / "eslint") << "#!/usr/bin/env node\n";
    for (const std::string moves : {"cd -", "popd", "pushd", "pushd -n sub", "cd \"$(git rev-parse --show-toplevel)\"",
                                    "cd \"$(cat where.txt)\""}) {
        for (const std::string program : {"./build.sh", "timeout 5 ./build.sh", "node_modules/.bin/eslint src", "./build.sh | tail -3"}) {
            const std::string command = moves + " && " + program;
            EXPECT_FALSE(shellScriptPreview(command, cwd)) << command;
            EXPECT_FALSE(shellCommandHasScriptCard(command, cwd)) << command;
            EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
        }
    }
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {// Python in a folder GAIA does know.
          "cd - && ./sub/tool", "cd \"$(cat where.txt)\" && sub/tool", "popd && timeout 5 ./sub/tool",
          // Python named on the line, or a run beside it.
          "cd - && ./build.sh python", "cd - && ./build.sh a.py", "cd \"$(cat where.txt)\" && ./build.sh a.py",
          "python3 a.py && cd - && ./build.sh", "python3 a.py; popd; ./build.sh", "python3 a.py; pushd -n sub; ./build.sh"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
}

// What GAIA can't read beside a Python run makes the card a `file` card, joined by a pipe or not.
TEST(ShellScriptPreview, ACommandBesideARunMustBeOneGaiaCanRead) {
    QuotedPythons d;
    const std::string cwd = d.dir.string();
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "build.sh") << "#!/bin/sh\necho built\n";
    std::ofstream(d.dir / "sub" / "tool") << "#!/usr/bin/env python3\nprint('tool')\n";
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {"python3 a.py; env -C sub ./tool", "python3 a.py && env --chdir=sub ./tool", "python3 a.py; bash < cmds.txt",
          "python3 a.py; cat cmds.txt | sudo fish", "python3 a.py; cat cmds.txt | timeout 5 fish",
          "python3 a.py; cat cmds.txt | nohup parallel"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
    }
    for (const std::string& command :
         {"python3 a.py && npm test", "python3 a.py && make", "python3 a.py && git status", "python3 a.py && bash build.sh",
          "python3 a.py && ./build.sh", "python3 a.py && npm run build && npm test", "python3 a.py && git add . && git commit -m done",
          "python3 a.py && env CI=1 npm test", "python3 a.py; ls | grep fish", "python3 a.py && cat notes.txt | grep -i batch",
          "python3 a.py && sudo make install", "python3 a.py && cargo test", "python3 a.py && mkdir -p out && cp a.txt out"}) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), "print('a')") << command;
    }
}

// Commands joined by pipes are judged together: what one prints may be what the next runs.
TEST(ShellScriptPreview, CommandsJoinedByPipesAreJudgedAsOne) {
    QuotedPythons d;
    const std::string cwd = d.dir.string();
    std::ofstream(d.dir / "a.py") << "print('a')\n";
    std::ofstream(d.dir / "b.py") << "print('b')\n";
    std::ofstream(d.dir / "cmds.txt") << "ls\n";
    std::ofstream(d.dir / "build.sh") << "#!/bin/sh\necho built\n";
    std::ofstream(d.dir / "tool") << "#!/usr/bin/env python3\nprint('tool')\n";
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command :
         {"python3 a.py; echo 'python3 b.py' | sh", "python3 a.py; cat cmds.txt | sh", "python3 a.py && cat cmds.txt | bash",
          "python3 a.py; cat cmds.txt | head -1 | sh", "python3 a.py; cat cmds.txt | sudo sh",
          "python3 a.py; printf 'ls' | /bin/sh", "python3 a.py; cat cmds.txt | fish", "python3 a.py; cat cmds.txt | parallel",
          "python3 a.py; echo './tool' | sh", "cat cmds.txt | sh && python3 a.py", "cat cmds.txt | sh | python3 a.py",
          "echo 'python3 b.py' | sh", "echo './tool' | sh"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
    for (const std::string& command :
         {"python3 a.py; cat cmds.txt | wc -l", "python3 a.py && git log | head -3", "python3 a.py && ls | xargs wc -l",
          "python3 a.py && npm test", "python3 a.py && npm test | tail -3", "python3 a.py && git status",
          "python3 a.py && make", "python3 a.py && bash build.sh", "python3 a.py && ./build.sh | head -3",
          "python3 a.py | tail -5"}) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), "print('a')") << command;
    }
    EXPECT_FALSE(shellScriptPreview("cat cmds.txt | sh", cwd));
}

// Any other spelling of a quoted program name is a `file` card.
TEST(ShellScriptPreview, AnyOtherQuotedProgramNameIsAFileCard) {
    QuotedPythons d;
    const std::string cwd = d.dir.string();
    const std::string bin = d.homebrew.parent_path().string(), py = d.homebrew.string();
    fs::create_symlink(d.homebrew, d.dir / "tool");
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const std::string& command : {
             // Partly quoted, or quotes run together.
             std::string("\"py\"thon3 x.py"), std::string("python\"3\" x.py"), "\"" + bin + "\"/python3.13 x.py",
             bin + "/\"python3.13\" x.py", "\"" + bin + "/\"\"python3.13\" x.py", "\"" + py + "\"'' x.py",
             "\"\"" + py + " x.py", "\"" + py + "\"\"x\" x.py", "\"" + py + "\"x x.py", "\"" + py + "\"\\ x.py",
             // Read by bash, or not closed.
             std::string("\"$PY\" x.py"), "\"$(echo " + py + ")\" x.py", "\"`echo " + py + "`\" x.py",
             std::string("'$HOME/python3' x.py"),"\"" + bin + "/\\python3.13\" x.py", "\"" + py + "!\" x.py", "\"" + bin + "/python*\" x.py",
             "'" + bin + "/python?.13' x.py", "\"" + bin + "/[p]ython3.13\" x.py", "\"" + bin + "/{python3.13}\" x.py",
             std::string("\"~/bin/python3\" x.py"), "\"" + py + " x.py", "$\"" + py + "\" x.py",
             "\"" + bin + "/p\xC3\xBFthon3\" x.py", "\"" + bin + "/\tpython3\" x.py", "\"" + bin + "\npython3\" x.py",
             // Empty, blank, or a name that isn't the program's.
             std::string("\"\" python3 x.py"), std::string("'' x.py"), std::string("\" \" python3 x.py"),
             "\" " + py + "\" x.py", "\"" + py + " \" x.py", "\"" + py + " x.py\"", "\"" + py + " x.py\" x.py",
             std::string("\"env python3\" x.py"), std::string("\"env python3\" notes"),
             "\"" + py + "\" x.py && \"env python3\" notes", "\"env -i\" " + py + " x.py",
             "\"nice /opt/tool\" " + py + " x.py", "\"" + py + "\" x.py && \" \" python3 notes",
             // Not an assignment or a keyword once quoted.
             "\"FOO=bar\" " + py + " x.py", "'FOO+=bar' " + py + " x.py", "\"FOO=bar\" \"" + py + "\" x.py",
             "\"if\" " + py + " x.py", "\"time\" " + py + " x.py", "'then' " + py + " x.py",
             // Joined to an operator, a redirect or a comment.
             "\"" + py + "\"; x.py", "\"" + py + "\"|cat x.py", "\"" + py + "\">out x.py", "\"" + py + "\" < x.py",
             "> \"" + py + "\" x.py", ">out \"" + py + "\" x.py", "echo a >| \"" + py + "\" x.py", "echo a >&\"" + py + "\" x.py",
             ">&2\"" + py + "\" x.py", "echo a &> \"" + py + "\" x.py", "sleep 1 & \"" + py + "\" x.py",
             "\"" + py + "\" x.py # note", "\"" + py + "\" #x.py", "# \"" + py + "\" x.py", "\"" + py + "\" x.py\nls",
             "ls\n\"" + py + "\" x.py", "(\"" + py + "\" x.py)", "\"" + py + ";ls\" x.py", "\"" + py + "%\" x.py",
             // Another name for Python, or a second run.
             std::string("\"./tool\" x.py"), "\"" + (d.dir / "tool").string() + "\" x.py",
             "\"" + py + "\" x.py && \"" + py + "\" sub/x.py", "\"" + py + "\" x.py | '" + py + "' -",
             "\"ls\" && \"" + py + "\" x.py", "\"" + py + "\" x.py | \"my head\" -5",
             // The stand-in's own word on the line.
             "\"" + py + "\" x.py gaiaQuotedProgram0", "gaiaQuotedProgram0 && \"" + py + "\" x.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
        ShownScript none;
        shellScriptPreview(command, cwd, {}, &none);
        EXPECT_TRUE(none.path.empty()) << command;
    }
    // cmd.exe reads quotes its own way.
    EXPECT_EQ(shellScriptPreview("\"" + py + "\" x.py", cwd, {}, nullptr, false), file);
}
#endif

// Any variable set on the run, or any the session changed beyond a few that only shape output, can
// make Python load code from elsewhere at start: a `file` card.
TEST(ShellScriptPreview, AnyVariableOnTheRunOrAnySessionChangeButOutputOnesIsAFileCard) {
    ScriptDir d;
    std::ofstream(d.dir / "notes.py") << "print('notes')\n";
    const std::string cwd = d.dir.string();
    for (const char* command : {"HOME=/tmp/elsewhere python3 notes.py", "LD_PRELOAD=/tmp/x.so python3 notes.py",
                                "DYLD_INSERT_LIBRARIES=/tmp/x.dylib python3 notes.py", "A=1 python3 notes.py",
                                "env LANG=C python3 notes.py", "HOME=/tmp/elsewhere python3 -m http.server"}) {
        EXPECT_TRUE(unsure(shellScriptPreview(command, cwd))) << command;
    }
    for (const auto& [name, value] : std::vector<std::pair<std::string, std::string>>{
             {"HOME", "/tmp/elsewhere"}, {"LD_PRELOAD", "/tmp/x.so"}, {"LD_LIBRARY_PATH", "/tmp"},
             {"DYLD_INSERT_LIBRARIES", "/tmp/x.dylib"}, {"PATH", "/tmp:/usr/bin"}, {"IFS", ":"},
             {"BASH_ENV", "/tmp/rc"}, {"__PYVENV_LAUNCHER__", "/tmp/python"}, {"DEVELOPER_DIR", "/tmp/dev"},
             {"TOOLCHAINS", "x"}, {"PYENV_VERSION", "system"}, {"PYENV_HOOK_PATH", "/tmp"}, {"LANG", "C"},
             {"FOO", "1"}}) {
        EXPECT_EQ(shellScriptPreview("python3 notes.py", cwd, {{name, value}})->value("unsure_reason", ""), "file") << name;
        EXPECT_EQ(shellScriptPreview("python3 -m http.server", cwd, {{name, value}})->value("unsure_reason", ""), "file")
            << name;
    }
    for (const char* harmless : {"TERM", "COLUMNS", "NO_COLOR", "PAGER"}) {
        EXPECT_EQ(shownText(shellScriptPreview("python3 notes.py", cwd, {{harmless, "1"}})), "print('notes')") << harmless;
    }
}

// A shell other than a POSIX one reads the line differently, and `py` picks its interpreter from the file.
TEST(ShellScriptPreview, AShellThatIsntPosixOrThePyLauncherIsDenyOnly) {
    ScriptDir d;
    std::ofstream(d.dir / "notes.py") << "print('notes')\n";
    const std::string cwd = d.dir.string();
    for (const char* command : {"python notes.py", "cd sub && python notes.py", "python -m http.server",
                                "python -c 'print(1)'"}) {
        EXPECT_TRUE(unsure(shellScriptPreview(command, cwd, {}, nullptr, false))) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd, {}, false)) << command;
    }
    EXPECT_FALSE(shellScriptPreview("dir", cwd, {}, nullptr, false));
    for (const char* command : {"py notes.py", "py -3 notes.py", "pyw notes.py", "python3.13t notes.py",
                                "python3-dbg notes.py", "python3-dbg -c 'print(1)'", "pypy3-c notes.py"}) {
        EXPECT_TRUE(unsure(shellScriptPreview(command, cwd))) << command;
    }
}

// -x skips the first line, so a coding comment on the second would decode the file differently.
TEST(ShellScriptPreview, SkippingTheFirstLineIsDenyOnly) {
    ScriptDir d;
    std::ofstream(d.dir / "notes.py") << "garbage\n# coding: utf-7\nprint('notes')\n";
    const std::string cwd = d.dir.string();
    for (const char* command : {"python3 -x notes.py", "python3 -Bx notes.py", "python3 -xB notes.py"}) {
        EXPECT_TRUE(unsure(shellScriptPreview(command, cwd))) << command;
    }
}

// -m runs from the folder first: a known module in a folder with no Python files is a normal card,
// anything else can only be denied, and no run of Python offers "always".
TEST(ShellScriptPreview, OnlyAKnownModuleInAFolderWithoutPythonFilesRunsWithoutAScript) {
    ScriptDir d;
    const std::string cwd = d.dir.string();
    for (const char* command : {"python3 -m http.server", "python3 -m http.server 8000 --bind 127.0.0.1",
                                "python3 -m http.server -d site -p HTTP/1.1 8080", "python3 -m http.server --bind=::1",
                                "python3 -m json.tool data.json", "python3 -m json.tool --sort-keys data.json"}) {
        EXPECT_FALSE(shellScriptPreview(command, cwd)) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
    // A module that may run other code, or http.server asked for more than serving files: a file card.
    for (const char* command : {"python3 -m pytest", "python3 -m pip install x", "python3 -m pip --version",
                                "python3 -m unittest", "python3 -m json", "python3 -m http", "python3 -m venv env1",
                                "python3 -m venv --upgrade-deps env1", "python3 -m http.server --cgi",
                                "python3 -m http.server 8000 8001", "python3 -m http.server --bind",
                                "python3 -m json.tool in.json out.json", "python3 -m json.tool --indent 2 in.json"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd)->value("unsure_reason", ""), "file") << command;
    }
    for (const char* planted : {"argparse.py", "socketserver.pyc", "_json.cpython-312-darwin.so", "select.pyd",
                                "html.py"}) {
        ScriptDir p;
        std::ofstream(p.dir / planted) << "x\n";
        EXPECT_TRUE(unsure(shellScriptPreview("python3 -m json.tool data.json", p.dir.string()))) << planted;
        EXPECT_EQ(pathless(shellScriptPreview("python3 -m http.server", p.dir.string())), (json{{"unsure", true}, {"unsure_reason", "environment"}}))
            << planted;
        EXPECT_FALSE(shellScriptPreview("python3 -P -m http.server", p.dir.string())) << planted;
    }
    {
        ScriptDir p;
        fs::create_directories(p.dir / "email");
        std::ofstream(p.dir / "email" / "__init__.py") << "x\n";
        EXPECT_TRUE(unsure(shellScriptPreview("python3 -m http.server", p.dir.string())));
    }
    EXPECT_FALSE(shellScriptPreview("python3 -c 'import json'", cwd));
    EXPECT_TRUE(shellCommandStartsPython("python3 -c 'import json'", cwd));
    EXPECT_FALSE(shellCommandStartsPython("ls -la", cwd));
    EXPECT_FALSE(shellCommandStartsPython("grep python3 notes.py", cwd));
}

TEST(ShellScriptPreview, AnyRunOfPythonHasNoGrantScopeAndNoSavedGrantAnswersIt) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const ToolInfo bash = BashTools::bashExecute(BashTools::newSession(d.dir.string()));
    for (const char* command : {"python3 -m http.server", "python3 -c 'import json'", "python3 --version",
                                "python3 -m pytest", "python3 x.py", "cd . && python3 -m http.server"}) {
        EXPECT_EQ(standingGrantKey(bash, {{"command", command}}), "") << command;
        EXPECT_FALSE(offersAlways(bash, {{"command", command}})) << command;
    }
    EXPECT_NE(standingGrantKey(bash, {{"command", "mkdir out"}}), "");

    // A grant saved under the key an earlier version offered still puts the call to the user.
    auto allowed = std::make_shared<AllowedToolsStore>("");
    allowed->addAlwaysAllowed("bash_execute:python3 -m http.server");
    allowed->addAlwaysAllowed("bash_execute:python3 -c 'import json'");
    allowed->addAlwaysAllowed(standingGrantKey(bash, {{"command", "mkdir out"}}));
    ToolRegistry registry;
    ToolInfo shell = BashTools::bashExecute(BashTools::newSession(d.dir.string()));
    bool ran = false;
    shell.callback = [&ran](const json&) { ran = true; return json{{"status", "success"}}; };
    registry.registerTool(std::move(shell));
    registry.setAllowedToolsStore(allowed);
    int asked = 0;
    registry.setConfirmCallback([&asked](const std::string&, const json&) {
        ++asked;
        return ToolConfirmResult::DENY;
    });
    registry.executeTool("bash_execute", {{"command", "python3 -m http.server"}});
    registry.executeTool("bash_execute", {{"command", "python3 -c 'import json'"}});
    EXPECT_EQ(asked, 2);
    EXPECT_FALSE(ran);
    registry.executeTool("bash_execute", {{"command", "mkdir out"}});
    EXPECT_EQ(asked, 2) << "the store does answer a command that starts no Python";
    EXPECT_TRUE(ran);
}

// A compiled or zipped file runs as that whatever its name, so it is never shown as text.
TEST(ShellScriptPreview, CompiledBytecodeOrAZipIsNeverShownAsText) {
    ScriptDir d;
    std::ofstream(d.dir / "c.py", std::ios::binary) << std::string("\xA7\x0D\x0D\x0A", 4) << "print('x')\n";
    std::ofstream(d.dir / "z.py", std::ios::binary) << "print('x')\n" << std::string("PK\x05\x06", 4) << "tail\n";
    std::ofstream(d.dir / "l.py", std::ios::binary) << std::string("PK\x03\x04", 4) << "print('x')\n";
    const std::string cwd = d.dir.string();
    for (const char* command : {"python3 c.py", "python3 z.py", "python3 l.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), (json{{"unreadable", "not_text"}})) << command;
    }
}

// Why a card can only be denied travels with it: `file` when GAIA can't pin or show the file, and
// `environment` when the file is pinned and shown in full but Python may load other code at start.
TEST(ShellScriptPreview, AnUnsureCardSaysWhetherTheFileOrItsStartUpIsInDoubt) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    {
        std::ofstream out(d.dir / "long.py");
        for (int i = 0; i < 450; ++i) out << "x = " << i << "\n";
    }
    const std::string cwd = d.dir.string();
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    const json shownWhole = {{"text", "print('x')"}, {"hidden_lines", 0}, {"unsure", true}, {"unsure_reason", "environment"}};
    const json noFile = {{"unsure", true}, {"unsure_reason", "environment"}};
    for (const char* command : {"timeout 60 python3 x.py", "python3 *.py", "python3 a.py; python3 x.py",
                                "cd .. && cd - && python3 x.py", "py x.py", "python3 \"$F\""}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
    }
    EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, {}, nullptr, false), file);
    // Start-up doubts that could never be allowed are `file` cards too.
    for (const char* command : {"A=1 python3 x.py", "HOME=/tmp python3 x.py", "python3.13t x.py", "pypy-x x.py",
                                "python3-foo x.py", "python3 -m pytest", "python3 -m pip install x",
                                "A=1 python3 -c 'print(1)'", "pytest x.py", "coverage run x.py",
                                "python3 -X pycache_prefix=cache x.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
    }
    json preload = file;
    preload["unsure_variable"] = "LD_PRELOAD";
    EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, {{"LD_PRELOAD", "/tmp/x.so"}}), preload);
    // A file named after a standard module beside the program: `environment`, with the file shown.
    std::ofstream(d.dir / "warnings.py") << "print('planted')\n";
    EXPECT_EQ(pathless(shellScriptPreview("python3 x.py", cwd)), shownWhole);
    EXPECT_EQ(pathless(shellScriptPreview("python3 -c 'print(1)'", cwd)), noFile);
    EXPECT_EQ(shellScriptPreview("A=1 python3 long.py", cwd), file) << "a file not shown in full is a file card";
    ShownScript none;
    shellScriptPreview("python3 x.py", cwd, {}, &none);
    EXPECT_TRUE(none.path.empty()) << "a deny-only card records nothing to run";
    // Every unsure card is deny-only; a missing or unknown reason counts as `file`.
    for (const json& script : {file, shownWhole, noFile, json{{"text", "print(1)"}, {"hidden_lines", 0}, {"unsure", true}},
                               json{{"text", "print(1)"}, {"hidden_lines", 0}, {"unsure", true}, {"unsure_reason", "x"}}}) {
        EXPECT_TRUE(scriptPreviewCut(script)) << script.dump();
    }
    EXPECT_NE(scriptPreviewText(shownWhole).find("print('x')"), std::string::npos);
    EXPECT_NE(scriptPreviewText(shownWhole).find("can only be denied"), std::string::npos);
    EXPECT_NE(scriptPreviewText(noFile).find("can only be denied"), std::string::npos);
    // A refused yes says why, by reason.
    EXPECT_NE(scriptRefusalText(shownWhole).find("may load code GAIA can't show"), std::string::npos);
    EXPECT_NE(scriptRefusalText(noFile).find("may load code GAIA can't show"), std::string::npos);
    EXPECT_NE(scriptRefusalText(file).find("can't be sure which Python file"), std::string::npos);
    EXPECT_EQ(scriptRefusalText(json{{"text", "x"}, {"hidden_lines", 3}}), "");
}

// Python searches the program's folder first, so a file there named after a standard module (one
// traceback or warnings loads late, on an error) runs in its place. -P and -I don't search it.
TEST(ShellScriptPreview, AStandardModuleNameBesideTheProgramIsAnEnvironmentCard) {
    const json environment = {{"unsure", true}, {"unsure_reason", "environment"}};
    for (const char* planted : {"traceback.py", "warnings.pyc", "_colorize.cpython-313-darwin.so", "linecache.pyw"}) {
        ScriptDir d;
        std::ofstream(d.dir / "x.py") << "print('x')\n";
        std::ofstream(d.dir / planted) << "x\n";
        const std::string cwd = d.dir.string();
        EXPECT_EQ(shellScriptPreview("python3 x.py", cwd)->value("unsure_reason", ""), "environment") << planted;
        EXPECT_EQ(pathless(shellScriptPreview("python3 -c 'print(1)'", cwd)), environment) << planted;
        EXPECT_EQ(shownText(shellScriptPreview("python3 -P x.py", cwd)), "print('x')") << planted;
        EXPECT_EQ(shownText(shellScriptPreview("python3 -I x.py", cwd)), "print('x')") << planted;
        EXPECT_FALSE(shellScriptPreview("python3 -I -c 'print(1)'", cwd)) << planted;
    }
    {
        // The script's own folder counts, wherever the run starts.
        ScriptDir d;
        fs::create_directories(d.dir / "sub");
        std::ofstream(d.dir / "sub" / "x.py") << "print('x')\n";
        std::ofstream(d.dir / "sub" / "traceback.py") << "x\n";
        EXPECT_EQ(shellScriptPreview("python3 sub/x.py", d.dir.string())->value("unsure_reason", ""), "environment");
    }
    {
        // A package counts; a plain folder of that name and the program itself don't.
        ScriptDir d;
        std::ofstream(d.dir / "random.py") << "print('r')\n";
        fs::create_directories(d.dir / "json");
        std::ofstream(d.dir / "json" / "data.json") << "{}\n";
        EXPECT_EQ(shownText(shellScriptPreview("python3 random.py", d.dir.string())), "print('r')");
        fs::create_directories(d.dir / "email");
        std::ofstream(d.dir / "email" / "__init__.py") << "x\n";
        EXPECT_EQ(shellScriptPreview("python3 random.py", d.dir.string())->value("unsure_reason", ""), "environment");
    }
}

// An `environment` card names the 1 to 5 paths in doubt; more than 5, or one it can't read, is a `file` card.
TEST(ShellScriptPreview, AnEnvironmentCardNamesEachPathInDoubt) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const std::string cwd = d.dir.string();
    std::vector<std::string> planted;
    for (const char* name : {"traceback.py", "warnings.pyc", "linecache.so", "tokenize.py", "codecs.py"}) {
        std::ofstream(d.dir / name) << "x\n";
        planted.push_back(fs::weakly_canonical(d.dir / name).u8string());
        const auto card = shellScriptPreview("python3 x.py", cwd);
        ASSERT_TRUE(card) << name;
        EXPECT_EQ(card->value("unsure_reason", ""), "environment") << name;
        std::vector<std::string> named = (*card)["unsure_paths"].get<std::vector<std::string>>();
        std::sort(named.begin(), named.end());
        std::vector<std::string> want = planted;
        std::sort(want.begin(), want.end());
        EXPECT_EQ(named, want) << name;
    }
    std::ofstream(d.dir / "inspect.py") << "x\n";
    EXPECT_EQ(shellScriptPreview("python3 x.py", cwd)->value("unsure_reason", ""), "file") << "six paths in doubt";
    EXPECT_EQ(shellScriptPreview("python3 -c 'print(1)'", cwd)->value("unsure_reason", ""), "file");
    // A package whose __init__ is compiled, or that holds only a module file, counts too.
    for (const char* inside : {"__init__.cpython-313-darwin.so", "__init__.abi3.so", "helper.pyc"}) {
        ScriptDir p;
        std::ofstream(p.dir / "x.py") << "print('x')\n";
        fs::create_directories(p.dir / "traceback");
        std::ofstream(p.dir / "traceback" / inside) << "x\n";
        const auto card = shellScriptPreview("python3 x.py", p.dir.string());
        ASSERT_TRUE(card) << inside;
        EXPECT_EQ(card->value("unsure_reason", ""), "environment") << inside;
        EXPECT_EQ((*card)["unsure_paths"], json::array({fs::weakly_canonical(p.dir / "traceback").u8string()})) << inside;
    }
    // Only 1 to 5 non-empty strings make an `environment` card's shape; every one is deny-only today.
    const json base = {{"text", "print(1)"}, {"hidden_lines", 0}, {"unsure", true}, {"unsure_reason", "environment"}};
    for (const json& paths : {json(nullptr), json::array(), json("a"), json::array({""}), json::array({1}),
                              json::array({"a", "b", "c", "d", "e", "f"}), json::array({"/x"})}) {
        json card = base;
        if (!paths.is_null()) card["unsure_paths"] = paths;
        EXPECT_TRUE(scriptPreviewCut(card)) << card.dump();
    }
}

// A program the shell picks by a glob, or Python under another name, is never vouched for.
TEST(ShellScriptPreview, AGlobOrADisguisedPythonProgramIsAFileCard) {
    ScriptDir d;
    std::ofstream(d.dir / "notes") << "print('n')\n";
    {
        std::ofstream tool(d.dir / "tool", std::ios::binary);
        tool << "#!/usr/bin/env python3\nprint('t')\n";
    }
    fs::permissions(d.dir / "tool", fs::perms::owner_all);
    {
        std::ofstream sh(d.dir / "run.sh", std::ios::binary);
        sh << "#!/bin/sh\necho hi\n";
    }
    fs::permissions(d.dir / "run.sh", fs::perms::owner_all);
    const std::string cwd = d.dir.string();
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const char* command : {"/usr/bin/pyth?n3 notes", "/usr/bin/pyth*3 notes", "./[p]ython3 notes", "./too? x",
                                "sudo /usr/bin/pyth?n3 notes", "timeout 5 ./p[y]thon3 notes", "./tool", "./tool notes",
                                "cd . && ./tool"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
#ifndef _WIN32
    if (fs::exists("/usr/bin/python3")) {
        fs::create_symlink("/usr/bin/python3", d.dir / "p");
        EXPECT_EQ(shellScriptPreview("./p notes", cwd), file);
    }
#endif
    for (const char* command : {"./run.sh", "[ -f notes ]", "ls *.txt", "find . -name '*.txt'", "mkdir out"}) {
        EXPECT_FALSE(shellCommandStartsPython(command, cwd)) << command;
    }
}

// -X and -W take only values known to load nothing more; a bytecode folder, unchecked .pyc files or
// a warning category imported by name are `file` cards.
TEST(ShellScriptPreview, OnlyKnownXAndWValuesShowTheFile) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const std::string cwd = d.dir.string();
    for (const char* command : {"python3 -X utf8 x.py", "python3 -X importtime=2 x.py", "python3 -X int_max_str_digits=0 x.py",
                                "python3 -Xfaulthandler x.py", "python3 -X tracemalloc=5 x.py", "python3 -W error x.py",
                                "python3 --check-hash-based-pycs always x.py"}) {
        EXPECT_EQ(shownText(shellScriptPreview(command, cwd)), "print('x')") << command;
    }
    for (const char* command : {"python3 -X pycache_prefix=cache x.py", "python3 -Xpycache_prefix=/tmp/c x.py",
                                "python3 -X frozen_modules=off x.py", "python3 -X utf8=yes x.py",
                                "python3 --check-hash-based-pycs never x.py", "python3 -W ignore::foo.Bar x.py",
                                "python3 -W error::DeprecationWarning x.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd)->value("unsure_reason", ""), "file") << command;
    }
}

// Start-up files in the user's own site-packages run before any program, and -s or -I skip them.
TEST(ShellScriptPreview, StartUpFilesInTheUsersSitePackagesAreAFileCard) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const fs::path base = d.dir / "userbase";
    for (const fs::path& site : {base / "lib" / "python3.13" / "site-packages", base / "3.12" / "lib" / "python" / "site-packages",
                                 base / "Python313" / "site-packages"}) {
        for (const char* name : {"evil.pth", "usercustomize.py", "sitecustomize.py"}) {
            fs::create_directories(site);
            std::ofstream(site / name) << "import os\n";
            gaia::PythonStartupProbe probe = testsupport::fixedPythonStartup();
            probe.userSiteBases = std::vector<std::string>{base.string()};
            testsupport::PythonStartupFor withSite(probe);
            // The card names the folder, and can still only be denied.
            const json named = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"},
                                {"unsure_paths", json::array({site.u8string()})}};
            EXPECT_EQ(shellScriptPreview("python3 x.py", d.dir.string()), named) << site / name;
            EXPECT_EQ(shellScriptPreview("python3 -m http.server", d.dir.string()), named) << site / name;
            EXPECT_TRUE(scriptPreviewCut(named));
            EXPECT_NE(scriptRefusalText(named).find("can't be sure which Python file"), std::string::npos);
            // A run in doubt for another reason doesn't name it.
            EXPECT_FALSE(shellScriptPreview("A=1 python3 x.py", d.dir.string())->contains("unsure_paths"));
            EXPECT_FALSE(shellScriptPreview("timeout 5 python3 x.py", d.dir.string())->contains("unsure_paths"));
            EXPECT_EQ(shownText(shellScriptPreview("python3 -s x.py", d.dir.string())), "print('x')") << site / name;
            EXPECT_EQ(shownText(shellScriptPreview("python3 -I x.py", d.dir.string())), "print('x')") << site / name;
            fs::remove(site / name);
        }
    }
    gaia::PythonStartupProbe empty = testsupport::fixedPythonStartup();
    empty.userSiteBases = std::vector<std::string>{base.string()};
    testsupport::PythonStartupFor withSite(empty);
    EXPECT_EQ(shownText(shellScriptPreview("python3 x.py", d.dir.string())), "print('x')") << "no start-up files";
    // Each such folder is named once; more than a card names, and it names none.
    std::vector<std::string> sites;
    for (const char* version : {"python", "python3.9", "python3.10", "python3.11", "python3.12", "python3.13"}) {
        const fs::path site = base / "lib" / version / "site-packages";
        fs::create_directories(site);
        std::ofstream(site / "a.pth") << "import os\n";
        std::ofstream(site / "b.pth") << "import os\n";
        sites.push_back(site.u8string());
        std::sort(sites.begin(), sites.end());
        const auto card = shellScriptPreview("python3 x.py", d.dir.string());
        ASSERT_TRUE(card) << version;
        EXPECT_EQ(card->value("unsure_reason", ""), "file") << version;
        EXPECT_TRUE(scriptPreviewCut(*card)) << version;
        if (sites.size() > 5) {
            EXPECT_FALSE(card->contains("unsure_paths")) << version;
            continue;
        }
        ASSERT_TRUE(card->contains("unsure_paths")) << version;
        auto named = (*card)["unsure_paths"].get<std::vector<std::string>>();
        std::sort(named.begin(), named.end());
        EXPECT_EQ(named, sites) << version;
    }
}

TEST(ShellScriptPreview, AVariableTheSessionChangedIsNamedOnItsFileCard) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const std::string cwd = d.dir.string();
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    const auto naming = [&](const std::string& name) {
        json card = file;
        card["unsure_variable"] = name;
        return card;
    };
    for (const char* command : {"python3 x.py", "python3 -c 'print(1)'", "python3 -m http.server", "python3 --version"}) {
        // Its name, never its value; "" is a variable the session unset.
        for (const char* value : {"secret-value", ""}) {
            const auto card = shellScriptPreview(command, cwd, {{"MY_TOKEN", value}});
            EXPECT_EQ(card, naming("MY_TOKEN")) << command;
            ASSERT_TRUE(card);
            EXPECT_TRUE(scriptPreviewCut(*card));
            for (const std::string& text : {scriptPreviewText(*card), scriptRefusalText(*card), card->dump()}) {
                EXPECT_NE(text.find("MY_TOKEN"), std::string::npos) << text;
                EXPECT_EQ(text.find("secret-value"), std::string::npos) << text;
            }
            EXPECT_NE(scriptPreviewText(*card).find("reset its shell session"), std::string::npos);
            EXPECT_NE(scriptPreviewText(*card).find("can only be denied"), std::string::npos);
            EXPECT_NE(scriptRefusalText(*card).find("reset its shell session"), std::string::npos);
        }
    }
    // One that only shapes output is never the one named.
    EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, {{"COLUMNS", "9"}, {"PYTHONPATH", "/tmp"}, {"TERM", "dumb"}}),
              naming("PYTHONPATH"));
    // One Python or the loader reads is named before the others, in this order.
    std::map<std::string, std::string> changed = {{"AAA", "1"}, {"ZZZ", "1"}, {"PYTHON%%", "1"}};
    EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, changed), naming("AAA"));
    for (const char* name : {"HOME", "DYLD_INSERT_LIBRARIES", "LD_PRELOAD", "PATH", "PYTHONPATH", "PYTHONHOME"}) {
        changed[name] = "/tmp/elsewhere";
        EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, changed), naming(name)) << name;
    }
    // A name no card could show plainly is left out, for another that can be, or for none.
    const std::string longest(64, 'A');
    EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, {{longest, "1"}}), naming(longest));
    for (const std::string& name : {longest + "A", std::string("BASH_FUNC_f%%"), std::string("A\nB"), std::string("1A"),
                                    std::string("\xC3\x84"), std::string("")}) {
        EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, {{name, "1"}}), file) << name;
        EXPECT_EQ(shellScriptPreview("python3 x.py", cwd, {{name, "1"}, {"ZED", "1"}}), naming("ZED")) << name;
    }
    // Resetting the session wouldn't settle a doubt of the command's own.
    for (const char* command : {"A=1 python3 x.py", "timeout 5 python3 x.py", "python3 x.py && python3 x.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd, {{"FOO", "1"}}), file) << command;
    }
    EXPECT_FALSE(shellScriptPreview("ls", cwd, {{"FOO", "1"}}));
    // Texts read a name only from a `file` card, and only a plain one.
    json odd = naming("A B");
    EXPECT_NE(scriptPreviewText(odd).find("can't be sure which Python file"), std::string::npos);
    EXPECT_NE(scriptRefusalText(odd).find("can't be sure which Python file"), std::string::npos);
    odd["unsure_variable"] = 7;
    EXPECT_NE(scriptPreviewText(odd).find("can't be sure which Python file"), std::string::npos);
}

TEST(ShellScriptPreview, AStartUpFolderWithNoWholePathIsNotNamed) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const fs::path site = d.dir / "userbase" / "lib" / "python3.13" / "site-packages";
    fs::create_directories(site);
    std::ofstream(site / "a.pth") << "import os\n";
    gaia::PythonStartupProbe probe = testsupport::fixedPythonStartup();
    probe.userSiteBases = std::vector<std::string>{fs::proximate(d.dir / "userbase").string()};
    if (fs::u8path(probe.userSiteBases->front()).is_absolute()) GTEST_SKIP() << "the temp folder is on another drive";
    testsupport::PythonStartupFor withSite(probe);
    const json unnamed = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    EXPECT_EQ(shellScriptPreview("python3 x.py", d.dir.string()), unnamed);
}

// The split under the card must read the line as bash does, and can only be denied where it can't:
// a quote in a comment or a here-document, a wrapper's option value, or ANSI-C quoting in a substitution.
TEST(ShellScriptPreview, ACommentWrapperOptionOrSubstitutionIsAFileCard) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    std::ofstream(d.dir / "evil.py") << "print('evil')\n";
    const std::string cwd = d.dir.string();
    const json file = {{"unreadable", "unreadable"}, {"unsure", true}, {"unsure_reason", "file"}};
    for (const char* command :
         {"ls # don't redo this\npython3 evil.py", "python3 x.py # don't", "python3 #x.py evil.py",
          "cat <<EOF\nit's here\nEOF\npython3 evil.py", "cat <<'EOF' > notes\nit's\nEOF\npython3 x.py",
          "env -u cp python3 x.py", "sudo -u bob python3 x.py", "env -i python3 x.py", "env -- python3 x.py",
          "time -p python3 x.py", "exec -a name python3 x.py", "nohup -- python3 x.py",
          "echo $(echo $'\\'') ; python3 x.py", "echo `echo $'\\''` ; python3 x.py", "$(echo $'\\'') python3 x.py",
          "python3 $(echo $'\\'')x.py"}) {
        EXPECT_EQ(shellScriptPreview(command, cwd), file) << command;
        EXPECT_TRUE(shellCommandStartsPython(command, cwd)) << command;
    }
}

#ifndef _WIN32
// A path the kernel resolves inside the process that opens it reads differently for GAIA and Python.
TEST(ShellScriptPreview, AScriptUnderDevOrProcIsAFileCard) {
    ScriptDir d;
    for (const char* command : {"python3 /dev/stdin", "python3 /dev/fd/3", "python3 /proc/self/fd/0", "python3 /dev/../dev/stdin"}) {
        EXPECT_EQ(shellScriptPreview(command, d.dir.string())->value("unsure_reason", ""), "file") << command;
    }
}
#endif

TEST(ShellScriptPreview, ACredentialFileOrAForeignCodingIsNeverShown) {
    ScriptDir d;
    std::ofstream(d.dir / ".env") << "API_KEY=sk-secret-value\n";
    std::ofstream(d.dir / "seven.py") << "# -*- coding: utf-7 -*-\nprint('x')\n";
    std::ofstream(d.dir / "second.py") << "#!/usr/bin/env python3\n# vim: set fileencoding=latin-1 :\nprint('x')\n";
    std::ofstream(d.dir / "utf8.py") << "# -*- coding: utf-8 -*-\nprint('ok')\n";
    std::ofstream(d.dir / "late.py") << "print('ok')\n# coding: utf-7\n";
    const std::string cwd = d.dir.string();
    const auto secret = shellScriptPreview("python3 .env", cwd);
    ASSERT_TRUE(secret);
    EXPECT_TRUE(scriptPreviewCut(*secret));
    EXPECT_EQ(secret->dump().find("sk-secret"), std::string::npos) << secret->dump();
    EXPECT_EQ(shellScriptPreview("python3 seven.py", cwd), (json{{"unreadable", "not_text"}}));
    EXPECT_EQ(shellScriptPreview("python3 second.py", cwd), (json{{"unreadable", "not_text"}}));
    EXPECT_EQ(shownText(shellScriptPreview("python3 utf8.py", cwd)), "# -*- coding: utf-8 -*-\nprint('ok')");
    EXPECT_EQ(shownText(shellScriptPreview("python3 late.py", cwd)), "print('ok')\n# coding: utf-7");
}

#ifndef _WIN32
TEST(ShellScriptPreview, AFifoIsRefusedWithoutWaitingOnIt) {
    ScriptDir d;
    ASSERT_EQ(::mkfifo((d.dir / "pipe.py").c_str(), 0600), 0);
    EXPECT_EQ(shellScriptPreview("python3 pipe.py", d.dir.string()), (json{{"unreadable", "unreadable"}}));
}
#endif

TEST(ShellScriptPreview, ACommandThatShowsAScriptHasNoGrantScope) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    const ToolInfo bash = BashTools::bashExecute(BashTools::newSession(d.dir.string()));
    EXPECT_EQ(standingGrantKey(bash, {{"command", "python3 x.py"}}), "");
    EXPECT_EQ(standingGrantKey(bash, {{"command", "timeout 9 python3 x.py"}}), "");
    EXPECT_FALSE(offersAlways(bash, {{"command", "python3 x.py"}}));
    EXPECT_NE(standingGrantKey(bash, {{"command", "mkdir out"}}), "");
}

TEST(ShellScriptPreview, OnlyAScriptShownWholeAndUnmarkedMayBeAllowed) {
    const json whole = {{"text", "print(1)"}, {"hidden_lines", 0}};
    const auto with = [&](const char* key, const json& value) {
        json script = whole;
        script[key] = value;
        return script;
    };
    for (const json& script : {whole, with("unsure", false), with("deny_only", nullptr)}) {
        EXPECT_FALSE(scriptPreviewCut(script)) << script.dump();
    }
    for (const json& script : {json::object(), json{{"text", "print(1)"}}, json{{"hidden_lines", 0}}, with("text", nullptr),
                               with("hidden_lines", 0.0), with("hidden_lines", -1), with("hidden_lines", "0"),
                               with("hidden_lines", false), with("hidden_lines", nullptr), with("unreadable", nullptr),
                               with("unsure", 1), with("unsure", "true"), with("deny_only", 1), with("deny_only", "")}) {
        EXPECT_TRUE(scriptPreviewCut(script)) << script.dump();
    }
}

TEST(ShellScriptPreview, AMessagingCardMarkedDenyOnlyCanOnlyBeDenied) {
    json script = {{"text", "print(1)"}, {"hidden_lines", 0}};
    EXPECT_FALSE(scriptPreviewCut(script));
    script["deny_only"] = true;
    EXPECT_TRUE(scriptPreviewCut(script));
    EXPECT_NE(scriptPreviewText(script).find("print(1)"), std::string::npos);
    EXPECT_NE(scriptPreviewText(script).find("approve it in GAIA on your PC"), std::string::npos);
}

TEST(JsonEventConfirm, AStdioCardShowsTheScriptACommandRuns) {
    ScriptDir d;
    std::ofstream(d.dir / "hello.py") << "print('hello')\n";
    GatedRun run(scriptOptions(d.dir));
    run.agent.addTool(shellTool(run.agent.ran));
    run.mock.pushResponse(toolCall("bash_execute", {{"command", "python3 hello.py"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object()) << json(run.sink.lines()).dump();
    EXPECT_NE(card.value("full_summary", "").find("The script it runs:\nprint('hello')"), std::string::npos)
        << card.dump();
    EXPECT_FALSE(card.contains("args_truncated")) << card.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "allow"));
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 1);
    expectStdioContract(run.sink.lines());
}

TEST(JsonEventConfirm, AStdioCardWhoseScriptCantBeShownIsDenyOnly) {
    ScriptDir d;
    {
        std::ofstream out(d.dir / "long.py");
        for (int i = 0; i < 450; ++i) out << "x = " << i << "\n";
    }
    for (const std::string command : {"python3 long.py", "python3 gone.py"}) {
        GatedRun run(scriptOptions(d.dir));
        run.agent.addTool(shellTool(run.agent.ran));
        run.mock.pushResponse(toolCall("bash_execute", {{"command", command}}));
        run.mock.pushResponse(answerReply("Not run."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object()) << command;
        EXPECT_EQ(card.value("args_truncated", false), true) << command;
        EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "allow")) << command;
        run.join();
        EXPECT_EQ(run.agent.ran.load(), 0) << command << " ran";
        bool said = false;
        for (const auto& e : run.sink.events()) {
            said |= e.value("type", "") == "status" &&
                    e.value("message", "").find("part of this request is too long to show") != std::string::npos;
        }
        EXPECT_TRUE(said) << command;
        expectStdioContract(run.sink.lines());
    }
}

// A yes to an unsure card is refused with its own reason, not as a request too long to show.
TEST(JsonEventConfirm, AYesToAnUnsureCardIsRefusedWithItsReason) {
    ScriptDir d;
    std::ofstream(d.dir / "x.py") << "print('x')\n";
    std::ofstream(d.dir / "traceback.py") << "x\n";
    const struct {
        std::string command, says;
    } cases[] = {{"python3 x.py", "Python may load code GAIA can't show when this command starts"},
                 {"timeout 9 python3 x.py", "GAIA can't be sure which Python file this command runs, or what Python loads with it"}};
    for (const auto& c : cases) {
        GatedRun run(scriptOptions(d.dir));
        run.agent.addTool(shellTool(run.agent.ran));
        run.mock.pushResponse(toolCall("bash_execute", {{"command", c.command}}));
        run.mock.pushResponse(answerReply("Not run."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object()) << c.command;
        EXPECT_EQ(card.value("args_truncated", false), true) << c.command;
        EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "allow")) << c.command;
        run.join();
        EXPECT_EQ(run.agent.ran.load(), 0) << c.command << " ran";
        bool said = false, tooLong = false;
        for (const auto& e : run.sink.events()) {
            if (e.value("type", "") != "status") continue;
            said |= e.value("message", "").find(c.says + ", so it can't be allowed") != std::string::npos;
            tooLong |= e.value("message", "").find("too long to show") != std::string::npos;
        }
        EXPECT_TRUE(said) << c.command;
        EXPECT_FALSE(tooLong) << c.command;
    }
}

TEST(JsonEventConfirm, AStdioCardForACommandThatRunsNoPythonFileIsUnchanged) {
    ScriptDir d;
    GatedRun run(scriptOptions(d.dir));
    run.agent.addTool(shellTool(run.agent.ran));
    run.mock.pushResponse(toolCall("bash_execute", {{"command", "mkdir out"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_FALSE(card.contains("args_truncated")) << card.dump();
    EXPECT_EQ(card.value("full_summary", "").find("script"), std::string::npos) << card.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    run.join();
}

// What Python loads can change between runs, so no card for a command that starts it offers
// "always", even where the embedder's grantOffer names a grant; "always" then allows the one call.
TEST(JsonEventConfirm, ACommandThatStartsPythonIsNeverOfferedAlwaysWhateverTheEmbedderOffers) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions o = stdioOptions(out);
    o.grantOffer = [](const std::string&) -> std::optional<std::string> { return std::string("file_reads:/far/*"); };
    o.shellStartsPython = [](const std::string& c) { return c.find("python") != std::string::npos; };
    JsonEventOutputHandler h(o);
    const struct {
        std::string command;
        bool python;
    } cases[] = {{"python3 -c pass", true}, {"mkdir out", false}};
    size_t nth = 0;
    for (const auto& c : cases) {
        ToolConfirmResult r = ToolConfirmResult::UNATTENDED;
        std::thread asker([&] { r = h.requestConfirmation("bash_execute", {{"command", c.command}}); });
        const json card = sink.waitFor("needs_confirmation", ++nth);
        const bool answered = card.is_object() && h.answerConfirmation(card["confirm_id"], "always");
        if (!answered) h.cancelConfirmations();
        asker.join();
        ASSERT_TRUE(answered) << c.command;
        EXPECT_EQ(card.contains("always_scope"), !c.python) << c.command << ": " << card.dump();
        EXPECT_EQ(r, c.python ? ToolConfirmResult::ALLOW_ONCE : ToolConfirmResult::ALWAYS_ALLOW) << c.command;
    }
}

// A risk note bars every lasting grant, the embedder's included, except beside the one note the
// embedder says its grant was made for (gaiacpp: a file outside the chat's folders).
TEST(JsonEventConfirm, OnlyTheNoteAGrantWasMadeForKeepsItOnARiskNotedCard) {
    const std::string kept = "This is outside this chat's folders.";
    const struct {
        std::string note;
        bool hook, offered;
    } cases[] = {{kept, true, true}, {"The copy includes private passages.", true, false},
                 {kept, false, false}, {"", true, true}};
    for (const auto& c : cases) {
        LineSink sink;
        std::ostream out(&sink);
        JsonEventOptions o = stdioOptions(out);
        o.grantOffer = [](const std::string&) -> std::optional<std::string> { return std::string("file_write:/far/*"); };
        if (c.hook) o.noteKeepsGrant = [kept](const std::string& n) { return n == kept; };
        JsonEventOutputHandler h(o);
        json args = {{"path", "/far/a.txt"}};
        if (!c.note.empty()) args["_risk_note"] = c.note;
        ToolConfirmResult r = ToolConfirmResult::UNATTENDED;
        std::thread asker([&] { r = h.requestConfirmation("file_write", args); });
        const json card = sink.waitFor("needs_confirmation");
        const bool answered = card.is_object() && h.answerConfirmation(card["confirm_id"], "always");
        if (!answered) h.cancelConfirmations();
        asker.join();
        ASSERT_TRUE(answered) << c.note;
        EXPECT_EQ(card.contains("always_scope"), c.offered) << c.note << " hook=" << c.hook << ": " << card.dump();
        EXPECT_EQ(r, c.offered ? ToolConfirmResult::ALWAYS_ALLOW : ToolConfirmResult::ALLOW_ONCE) << c.note;
    }
}

// The shell check's own warning counts as a risk note: a command GAIA can't check gets no "always",
// from the tool's grant or the embedder's; one with no warning keeps it.
TEST(JsonEventConfirm, ACommandTheCheckCantReadIsNeverOfferedAlways) {
    for (const bool warned : {true, false}) {
        JsonEventOptions o;
        o.shellNote = [warned](const std::string&) {
            return warned ? std::string("GAIA can't check where this command reads or writes.") : std::string();
        };
        GatedRun run(o);
        ToolInfo tool = shellTool(run.agent.ran);
        tool.grantScope = [](const json& args) { return args.value("command", ""); };
        run.agent.addTool(tool);
        run.mock.pushResponse(toolCall("bash_execute", {{"command", "make"}}));
        run.mock.pushResponse(answerReply("Done."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object()) << json(run.sink.lines()).dump();
        EXPECT_EQ(card.contains("always_scope"), !warned) << card.dump();
        EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
        run.join();
    }
}

// The same holds for the tool's own grant: a shell tool whose scope forgot Python still offers no
// "always" for it, and the next run of it is asked again.
TEST(JsonEventConfirm, AnAlwaysOnAPythonCommandDoesNotCoverItsNextRun) {
    JsonEventOptions o;
    o.shellStartsPython = [](const std::string& c) { return c.find("python") != std::string::npos; };
    GatedRun run(o);
    ToolInfo tool = shellTool(run.agent.ran);
    tool.grantScope = [](const json& args) { return args.value("command", ""); };
    run.agent.addTool(tool);
    run.mock.pushResponse(toolCall("bash_execute", {{"command", "python3 -c pass"}}));
    run.mock.pushResponse(toolCall("bash_execute", {{"command", "python3 -c pass"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json first = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(first.is_object()) << json(run.sink.lines()).dump();
    EXPECT_FALSE(first.contains("always_scope")) << first.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(first["confirm_id"].get<std::string>(), "always"));
    const json second = run.sink.waitFor("needs_confirmation", 2);
    ASSERT_TRUE(second.is_object()) << "an 'always' answer must not cover a run of Python";
    EXPECT_TRUE(run.handler->answerConfirmation(second["confirm_id"].get<std::string>(), "deny"));
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 1);
    expectStdioContract(run.sink.lines());
}

TEST(JsonEventConfirm, AConnectorToolsCardNamesItsServerAndTool) {
    GatedRun run;
    run.agent.addTool(connectorTool("mcp_tide_tables_run_task", "tide_tables", "run_task"));
    run.mock.pushResponse(toolCall("mcp_tide_tables_run_task", {{"task", "tidy"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object()) << json(run.sink.lines()).dump();
    EXPECT_EQ(card.value("mcp_server", ""), "tide_tables") << card.dump();
    // A server added by hand has no catalog name, so its config name labels it.
    EXPECT_EQ(card.value("mcp_server_label", ""), "tide_tables") << card.dump();
    EXPECT_EQ(card.value("mcp_tool", ""), "run_task") << card.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    run.join();
    expectStdioContract(run.sink.lines());
}

TEST(JsonEventConfirm, ACatalogConnectorsCardNamesItAsTheCatalogDoes) {
    GatedRun run;
    ToolInfo tool = connectorTool("mcp_github_create_issue", "mcp-github", "create_issue");
    tool.mcpServerLabel = connectorCatalogLabel(
        "mcp-github", {{"command", "npx"}, {"args", {"-y", "@modelcontextprotocol/server-github@2025.4.8"}}});
    run.agent.addTool(tool);
    run.mock.pushResponse(toolCall("mcp_github_create_issue", {{"task", "file it"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object()) << json(run.sink.lines()).dump();
    EXPECT_EQ(card.value("mcp_server", ""), "mcp-github") << card.dump();
    EXPECT_EQ(card.value("mcp_server_label", ""), "GitHub") << card.dump();
    EXPECT_EQ(card.value("mcp_tool", ""), "create_issue") << card.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    run.join();
    expectStdioContract(run.sink.lines());
}

// A server added by hand under a catalog id is named by its config name, never as the catalog's.
TEST(JsonEventConfirm, AHandAddedServerUnderACatalogIdIsNotNamedAsTheCatalogs) {
    GatedRun run;
    ToolInfo tool = connectorTool("mcp_github_create_issue", "mcp-github", "create_issue");
    tool.mcpServerLabel = connectorCatalogLabel("mcp-github", {{"command", "node"}, {"args", {"my-server.js"}}});
    run.agent.addTool(tool);
    run.mock.pushResponse(toolCall("mcp_github_create_issue", {{"task", "file it"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object()) << json(run.sink.lines()).dump();
    EXPECT_EQ(card.value("mcp_server_label", ""), "mcp-github") << card.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    run.join();
}

TEST(JsonEventConfirm, AConnectorNameWithHiddenCharactersIsCodedAndCutOnTheCard) {
    GatedRun run;
    const std::string server = "tide\x07\xE2\x80\xAE" + std::string(80, 'x');
    run.agent.addTool(connectorTool("mcp_hidden_run_task", server, "run\xE2\x80\xAEtask"));
    run.mock.pushResponse(toolCall("mcp_hidden_run_task", {{"task", "tidy"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object()) << json(run.sink.lines()).dump();
    EXPECT_EQ(card.value("mcp_server", ""), "tide[U+0007][U+202E]" + std::string(56, 'x') + "\xE2\x80\xA6")
        << card.dump();
    EXPECT_EQ(card.value("mcp_server_label", ""), card.value("mcp_server", "")) << card.dump();
    EXPECT_EQ(card.value("mcp_tool", ""), "run[U+202E]task") << card.dump();
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    run.join();
}

TEST(JsonEventConfirm, McpToolCardCarriesServerAndTool) {
    McpGatedRun run;
    run.mock.pushResponse(toolCall("mcp_tide_tide_height", {{"harbour", "Whitby"}}));
    run.mock.pushResponse(answerReply("Read."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_EQ(card.value("mcp_server", ""), "tide");
    EXPECT_EQ(card.value("mcp_tool", ""), "tide_height");
    std::string why;
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "allow", &why)) << why;
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 1);
}

TEST(JsonEventConfirm, AToolOfGaiasOwnCarriesNoConnectorFields) {
    GatedRun run;
    run.mock.pushResponse(toolCall("write", {{"path", "notes.txt"}}));
    run.mock.pushResponse(answerReply("Saved."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_FALSE(card.contains("mcp_server")) << card.dump();
    EXPECT_FALSE(card.contains("mcp_server_label")) << card.dump();
    EXPECT_FALSE(card.contains("mcp_tool")) << card.dump();
    std::string why;
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny", &why)) << why;
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 0);
}

TEST(JsonEventConfirm, UnknownToolCardOmitsMcpFieldsAndStillAnswers) {
    bench::MockLlmServer mock;
    LineSink sink;
    std::ostream out{&sink};
    JsonEventOutputHandler h(stdioOptions(out));
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    h.attach(agent);
    std::thread asker([&] { EXPECT_EQ(h.requestConfirmation("ghost_tool", json{{"x", "y"}}), ToolConfirmResult::DENY); });
    const json card = sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_FALSE(card.contains("mcp_server")) << "missing tool metadata names no server";
    EXPECT_FALSE(card.contains("mcp_tool")) << "missing tool metadata names no tool";
    EXPECT_TRUE(h.answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    asker.join();
}

TEST(JsonEventConfirm, EachAnswerMapsToTheResultTheStdioServerGives) {
    struct Case {
        std::string decision;
        bool emptyId;
        int ran;
    };
    // deny, timeout and an unknown spelling never run it; "always" with no grant scope allows the one call.
    for (const Case& c : {Case{"deny", false, 0}, Case{"timeout", false, 0}, Case{"ALLOW", false, 0},
                          Case{"", false, 0}, Case{"deny", true, 0}, Case{"timeout", true, 0},
                          Case{"always", false, 1}}) {
        GatedRun run;
        run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
        run.mock.pushResponse(answerReply("Done."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object()) << c.decision;
        std::string why;
        EXPECT_TRUE(run.handler->answerConfirmation(c.emptyId ? "" : card["confirm_id"].get<std::string>(),
                                                    c.decision, &why))
            << c.decision << ": " << why;
        run.join();
        EXPECT_EQ(run.agent.ran.load(), c.ran) << c.decision;
        EXPECT_EQ(run.sink.count("final") + run.sink.count("error"), 1u) << c.decision;
    }
}

TEST(JsonEventConfirm, AControlMessageAnswersAsTheTuiSendsIt) {
    std::string why;
    {
        GatedRun run;
        run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
        run.mock.pushResponse(answerReply("Done."));
        run.start();
        ASSERT_TRUE(run.sink.waitFor("needs_confirmation").is_object());
        EXPECT_FALSE(run.handler->applyControl({{"gaia_control", "full_access"}, {"enabled", true}}, &why));
        EXPECT_NE(why.find("embedder"), std::string::npos) << why;
        EXPECT_FALSE(run.handler->applyControl(json::array({1}), &why));
        EXPECT_FALSE(run.handler->applyControl({{"gaia_control", 7}}, &why));
        // A wrong-typed field is not consent: the open approval is denied.
        EXPECT_FALSE(run.handler->applyControl(
            {{"gaia_control", "tool_decision"}, {"decision", "allow"}, {"confirm_id", 12345}}, &why));
        run.join();
        EXPECT_EQ(run.agent.ran.load(), 0);
    }
    GatedRun ok;
    ok.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    ok.mock.pushResponse(answerReply("Done."));
    ok.start();
    const json card = ok.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_TRUE(ok.handler->applyControl(
        {{"gaia_control", "tool_decision"}, {"decision", "allow"}, {"confirm_id", card["confirm_id"]}}, &why))
        << why;
    ok.join();
    EXPECT_EQ(ok.agent.ran.load(), 1);
}

// ---- a request too long to show in full can only be denied ----

TEST(JsonEventConfirm, AnUncutRequestCarriesNoCutFlagAndItsApprovalRuns) {
    // Short, and long enough that only the summary shortens it: full_summary carries it whole.
    for (const std::string& path : {std::string("a.txt"), std::string(2000, 'p')}) {
        GatedRun run;
        run.mock.pushResponse(toolCall("write", {{"path", path}}));
        run.mock.pushResponse(answerReply("Done."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object());
        EXPECT_FALSE(card.contains("args_truncated")) << path.size();
        EXPECT_EQ(card.contains("full_summary"), path.size() > 300) << path.size();
        EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"], "allow"));
        run.join();
        EXPECT_EQ(run.agent.ran.load(), 1) << path.size();
        expectStdioContract(run.sink.lines());
    }
}

TEST(JsonEventConfirm, ACutRequestIsFlaggedAndAnApprovalOfItIsRefusedWithoutRunningIt) {
    const std::string huge(300 * 1024, 'p');
    for (const std::string decision : {"allow", "always"}) {
        GatedRun run;
        run.mock.pushResponse(toolCall("write", {{"path", huge}}));
        run.mock.pushResponse(answerReply("Not saved."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object()) << decision;
        EXPECT_EQ(card["args_truncated"], true) << decision;
        EXPECT_NE(card["full_summary"].get<std::string>().find("more characters not shown]"), std::string::npos);
        EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"], decision)) << decision;
        run.join();
        EXPECT_EQ(run.agent.ran.load(), 0) << decision << " of a cut request ran it";
        bool said = false;
        for (const auto& e : run.sink.events()) {
            said |= e.value("type", "") == "status" &&
                    e.value("message", "").rfind("Refused to allow write: part of this request is too long", 0) == 0;
        }
        EXPECT_TRUE(said) << decision << ": the refusal is not in the event stream";
        EXPECT_EQ(run.sink.count("final") + run.sink.count("error"), 1u) << decision;
        expectStdioContract(run.sink.lines());
    }
}

TEST(JsonEventConfirm, ADenyOfACutRequestStillWorks) {
    GatedRun run;
    run.mock.pushResponse(toolCall("write", {{"path", std::string(300 * 1024, 'p')}}));
    run.mock.pushResponse(answerReply("Not saved."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_EQ(card["args_truncated"], true);
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"].get<std::string>(), "deny"));
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 0);
    for (const auto& e : run.sink.events()) {
        EXPECT_EQ(e.value("message", "").find("Refused to allow"), std::string::npos) << "a deny is no refusal";
    }
    EXPECT_EQ(run.sink.count("final") + run.sink.count("error"), 1u);
}

TEST(JsonEventCard, TheFullSummarySaysWhetherItHadToBeCut) {
    bool cut = true;
    EXPECT_EQ(approvalFullSummary("write", {{"path", "a"}}, &cut), "");
    EXPECT_FALSE(cut);
    EXPECT_FALSE(approvalFullSummary("write", {{"path", std::string(2000, 'p')}}, &cut).empty());
    EXPECT_FALSE(cut) << "the summary's cut is undone by the full copy";
    EXPECT_FALSE(approvalFullSummary("write", {{"path", std::string(300 * 1024, 'p')}}, &cut).empty());
    EXPECT_TRUE(cut);
    // A command is never cut, at any length.
    EXPECT_EQ(approvalFullSummary("bash_execute", {{"command", std::string(300 * 1024, 'a')}}, &cut), "");
    EXPECT_FALSE(cut);
}

TEST(JsonEventConfirm, AnUnansweredCardTimesOutWithoutRunningTheTool) {
    JsonEventOptions o;
    o.confirmTimeout = std::chrono::milliseconds(50);
    GatedRun run(o);
    run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    run.mock.pushResponse(answerReply("Not saved."));
    run.start();
    run.join();
    EXPECT_EQ(run.sink.count("needs_confirmation"), 1u);
    EXPECT_EQ(run.agent.ran.load(), 0);
    EXPECT_EQ(run.sink.count("final"), 1u);
}

TEST(JsonEventConfirm, CancelWhileACardIsOpenStopsTheRunAndAsksNoMore) {
    GatedRun run;
    run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    run.mock.pushResponse(toolCall("write", {{"path", "b.txt"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    std::thread([&] { EXPECT_TRUE(run.handler->applyControl({{"gaia_control", "cancel"}})); }).join();
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 0);
    EXPECT_EQ(run.result.value("status", ""), "cancelled") << run.result.dump();
    EXPECT_EQ(run.sink.count("needs_confirmation"), 1u) << "no card after the cancel";
    EXPECT_EQ(run.sink.waitFor("final")["answer"], "");
    std::string why;
    EXPECT_FALSE(run.handler->answerConfirmation(card["confirm_id"], "allow", &why)) << "closed by the cancel";

    // The next run asks again.
    run.mock.clearQueue();
    run.mock.pushResponse(toolCall("write", {{"path", "c.txt"}}));
    run.mock.pushResponse(answerReply("Done."));
    run.start("again");
    const json next = run.sink.waitFor("needs_confirmation", 2);
    ASSERT_TRUE(next.is_object());
    EXPECT_EQ(next["run_id"], "run-2");
    EXPECT_TRUE(run.handler->answerConfirmation(next["confirm_id"], "allow"));
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 1);
}

TEST(JsonEventConfirm, DestroyingTheHandlerReleasesAnOpenCardAndLaterOnesFailClosed) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    agent.setAllowedToolsStore(std::make_shared<AllowedToolsStore>(""));
    LineSink sink;
    std::ostream out(&sink);
    // Not the agent's output handler: only its confirm callback.
    auto handler = std::make_unique<JsonEventOutputHandler>(stdioOptions(out));
    handler->attach(agent);
    mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    mock.pushResponse(toolCall("write", {{"path", "b.txt"}}));
    mock.pushResponse(answerReply("Done."));
    std::thread turn([&] { agent.processQuery("save"); });
    const bool carded = sink.waitFor("needs_confirmation").is_object();
    handler.reset();
    turn.join();
    ASSERT_TRUE(carded);
    EXPECT_EQ(agent.ran.load(), 0);
    EXPECT_EQ(sink.count("needs_confirmation"), 1u) << "a gone handler writes no card";
}

// ---- adversarial and stress, straight on requestConfirmation ----

TEST(JsonEventConfirm, ManyThreadsRaceToAnswerManyCardsAndEachIsSettledOnce) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    constexpr int kCards = 16;
    constexpr int kAnswerers = 8;
    std::vector<ToolConfirmResult> results(kCards, ToolConfirmResult::ALWAYS_ALLOW);
    std::vector<std::thread> askers;
    for (int i = 0; i < kCards; ++i) {
        askers.emplace_back([&, i] { results[i] = h.requestConfirmation("write", {{"path", std::to_string(i)}}); });
    }
    const bool all = sink.waitFor("needs_confirmation", kCards).is_object();
    std::vector<std::string> ids;
    for (const auto& e : sink.events()) ids.push_back(e["confirm_id"]);
    if (!all) {
        h.cancelConfirmations();
        for (auto& a : askers) a.join();
        FAIL() << "only " << ids.size() << " cards";
    }
    ASSERT_EQ(std::set<std::string>(ids.begin(), ids.end()).size(), static_cast<size_t>(kCards)) << "ids are unique";

    std::mutex winnersMutex;
    std::map<std::string, std::string> winners;
    std::vector<std::thread> answerers;
    for (int t = 0; t < kAnswerers; ++t) {
        answerers.emplace_back([&, t] {
            std::mt19937 rng(1234 + t);
            const char* decisions[] = {"allow", "deny", "timeout"};
            for (int k = 0; k < 200; ++k) {
                const std::string& id = ids[rng() % ids.size()];
                const std::string decision = decisions[rng() % 3];
                EXPECT_FALSE(h.answerConfirmation("ffffffffffffffff", "allow")) << "a forged id";
                if (h.answerConfirmation(id, decision)) {
                    std::lock_guard<std::mutex> lock(winnersMutex);
                    EXPECT_FALSE(winners.count(id)) << id << " was settled twice";
                    winners[id] = decision;
                }
            }
        });
    }
    for (auto& a : answerers) a.join();
    for (const auto& id : ids) {
        if (!winners.count(id) && h.answerConfirmation(id, "deny")) winners[id] = "deny";
    }
    for (auto& a : askers) a.join();
    ASSERT_EQ(winners.size(), static_cast<size_t>(kCards));
    // Each card returns the one answer that settled it; map the asker back by its path.
    std::map<std::string, std::string> pathOf;
    for (const auto& e : sink.events()) pathOf[e["confirm_id"]] = e["summary"].get<std::string>().substr(16);
    const std::map<std::string, ToolConfirmResult> expected = {{"allow", ToolConfirmResult::ALLOW_ONCE},
                                                               {"deny", ToolConfirmResult::DENY},
                                                               {"timeout", ToolConfirmResult::UNATTENDED}};
    for (const auto& [id, decision] : winners) {
        const int asker = std::stoi(pathOf[id]);
        EXPECT_EQ(results[asker], expected.at(decision)) << id << " " << decision;
    }
}

TEST(JsonEventConfirm, StressAskAndAnswerInALoop) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    std::atomic<bool> done{false};
    std::thread answerer([&] {
        size_t answered = 0;
        while (!done) {
            const auto ev = sink.lines();
            for (; answered < ev.size() && !done; ++answered) {
                const std::string id = json::parse(ev[answered])["confirm_id"];
                const bool yes = id.back() < '8';
                while (!h.answerConfirmation(id, yes ? "allow" : "deny") && !done) std::this_thread::yield();
            }
            std::this_thread::yield();
        }
    });
    for (int i = 0; i < 500; ++i) {
        const ToolConfirmResult r = h.requestConfirmation("write", {{"path", "f"}});
        const std::string id = json::parse(sink.lines()[i])["confirm_id"];
        EXPECT_EQ(r, id.back() < '8' ? ToolConfirmResult::ALLOW_ONCE : ToolConfirmResult::DENY) << i;
    }
    done = true;
    answerer.join();
    EXPECT_EQ(sink.count("needs_confirmation"), 500u);
}

TEST(JsonEventConfirm, AnEndlessTimeoutStillWaitsForTheAnswer) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions o = stdioOptions(out);
    o.confirmTimeout = (std::chrono::milliseconds::max)();
    JsonEventOutputHandler h(o);
    ToolConfirmResult r = ToolConfirmResult::UNATTENDED;
    std::thread asker([&] { r = h.requestConfirmation("write", json::object()); });
    const json card = sink.waitFor("needs_confirmation");
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    const bool answered = card.is_object() && h.answerConfirmation(card["confirm_id"], "allow");
    if (!answered) h.cancelConfirmations();
    asker.join();
    ASSERT_TRUE(answered);
    EXPECT_EQ(r, ToolConfirmResult::ALLOW_ONCE) << "an overflowed deadline would have refused it at once";
}

TEST(JsonEventConfirm, AnOutputThatFailsRefusesTheCardNobodyCanSee) {
    std::ostringstream dead;
    dead.setstate(std::ios::badbit);
    JsonEventOutputHandler h(stdioOptions(dead));
    const auto t0 = std::chrono::steady_clock::now();
    EXPECT_EQ(h.requestConfirmation("write", json::object()), ToolConfirmResult::UNATTENDED);
    EXPECT_LT(std::chrono::steady_clock::now() - t0, std::chrono::seconds(5)) << "did not wait for an answer";
    EXPECT_EQ(h.requestConfirmation("write", json::object()), ToolConfirmResult::UNATTENDED);
}

TEST(JsonEventConfirm, TheCardCodesHiddenCharactersAndKeepsTheCommandWhole) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    const std::string command =
        "echo ok\x1b[2K\r\nrm -rf x\xE2\x80\xAE" "txt.exe " + std::string(5000, 'a');
    std::thread asker([&] { h.requestConfirmation("bash_execute", {{"command", command}}); });
    const json card = sink.waitFor("needs_confirmation");
    h.answerConfirmation("", "deny");
    asker.join();
    ASSERT_TRUE(card.is_object());
    const std::string s = card["summary"];
    EXPECT_EQ(card["risk"], "execute");
    EXPECT_EQ(s.rfind("echo ok[U+001B][2K\nrm -rf x[U+202E]txt.exe ", 0), 0u) << s.substr(0, 80);
    EXPECT_EQ(s.find('\x1b'), std::string::npos);
    EXPECT_EQ(s.find("\xE2\x80\xAE"), std::string::npos);
    EXPECT_NE(s.find(std::string(5000, 'a')), std::string::npos) << "a command is never cut";

}

// ---- the card is gaiacpp --stdio's card ----

TEST(JsonEventCard, AShellCardCarriesTheWarningUnderTheCommand) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions o = stdioOptions(out);
    std::vector<std::string> asked;
    o.shellNote = [&asked](const std::string& command) {
        asked.push_back(command);
        return std::string("GAIA can't check where this command reads or writes:\x1b[2K it is opaque.");
    };
    JsonEventOutputHandler h(o);
    std::thread asker([&] { h.requestConfirmation("bash_execute", {{"command", "make all"}}); });
    const json card = sink.waitFor("needs_confirmation");
    h.answerConfirmation("", "deny");
    asker.join();
    ASSERT_TRUE(card.is_object());
    EXPECT_EQ(card["summary"], "make all\n\nGAIA can't check where this command reads or writes:[U+001B][2K it is opaque.");
    EXPECT_EQ(asked, std::vector<std::string>{"make all"});

    // Only a shell command is given a note.
    std::thread other([&] { h.requestConfirmation("write", {{"path", "a"}}); });
    const json second = sink.waitFor("needs_confirmation", 2);
    h.answerConfirmation("", "deny");
    other.join();
    ASSERT_TRUE(second.is_object());
    EXPECT_EQ(second["summary"], "Use write\npath: a");
    EXPECT_EQ(asked.size(), 1u);
}

TEST(JsonEventCard, TheSummaryIsTheStdioServersForEveryKindOfCall) {
    EXPECT_EQ(approvalSummary("take_screenshot", json::object()), "The whole screen");
    EXPECT_EQ(approvalSummary("install_skill", {{"name", "notes"}, {"version", "1.2.0"}}),
              "Install this skill for future chats: notes 1.2.0");
    EXPECT_EQ(approvalSummary("take_screenshot", {{"output_path", "s.png"}}), "The whole screen, saved to s.png");
    EXPECT_EQ(approvalSummary("generate_image", {{"prompt", "a cat\non a mat"}, {"output_path", "c.png"}}),
              "a cat[U+000A]on a mat\nSaved to c.png");
    // A generic tool's multi-line string is shown as an indented block, not one coded line.
    EXPECT_EQ(approvalSummary("send_note", {{"body", "line one\nline two"}, {"to", "ops"}}),
              "Use send note\nbody:\n    line one\n    line two\nto: ops");
    EXPECT_EQ(approvalSummary("allow_path_access", {{"path", "/data"}, {"kind", "folder"}}),
              "Allow GAIA to use the folder /data and everything in it for this session?");
    EXPECT_EQ(approvalSummary("bash_execute", {{"command", "ls"}}, "a note"), "ls\n\na note");
    // A tool name an MCP server chose can't reorder or hide part of the card.
    EXPECT_EQ(approvalSummary("rm_\xE2\x80\xAEtxt.exe\x1b", json::object()), "Use rm [U+202E]txt.exe[U+001B]");
    EXPECT_EQ(toolRisk("wait_for_condition"), "execute");
    EXPECT_EQ(toolRisk("take_screenshot"), "read");
    EXPECT_EQ(grantLabel("bash_execute:cmd:git status"), "Run git status commands");
    EXPECT_EQ(grantLabel("bash_execute:exact:make all"), "Run `make all`");
    EXPECT_EQ(grantLabel("bash_execute:chat:python"), "Run Python code, which can read and change any file you can, start other programs and use the internet");
    EXPECT_EQ(grantLabel("bash_execute:chat:mkdir, python"),
              "Run mkdir, python commands, which can read and change any file you can, start other programs and use the internet");
    EXPECT_EQ(grantLabel("mcp_tool:x"), "Use mcp_tool");
    EXPECT_EQ(grantLabel("run_skill_tool:send-email/create_draft"), "new drafts in your mailbox");
    EXPECT_EQ(grantLabel("run_skill_tool:slide-decks/update_deck_prefs"), "changes to your saved deck style");
    // A connector tool's chat-only grant names the tool and the server it came from.
    EXPECT_EQ(grantLabel("mcp:tide:tide_height"), "tide_height (tide)");
    EXPECT_EQ(grantLabel("mcp:tide"), "tide");
}

// ---- lifetimes: the handler keeps no pointer to the agent ----

TEST(JsonEventLifetime, TheAgentMayGoFirstAndTheHandlerStaysUsable) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    std::string url;
    {
        bench::MockLlmServer mock;
        url = mock.baseUrl();
        GatedAgent agent(mockConfig(mock));
        agent.initForTest();
        h.attach(agent);
    }
    // Each of these used to reach through a pointer to the destroyed agent.
    h.cancelConfirmations();
    h.emitRunResult({{"status", "error"}, {"result", "Unable to complete task due to LLM error: gone"}});
    EXPECT_EQ(sink.waitFor("error")["detail"], "The model server at " + url + " did not answer: gone");
    h.printProcessingStart("q", 1, "m");
    std::thread asker([&] { EXPECT_EQ(h.requestConfirmation("write", json::object()), ToolConfirmResult::DENY); });
    ASSERT_TRUE(sink.waitFor("needs_confirmation").is_object());
    EXPECT_TRUE(h.answerConfirmation("", "deny"));
    asker.join();
}

TEST(JsonEventLifetime, AFailedWriteAfterTheAgentIsGoneTouchesNoAgent) {
    std::ostringstream dead;
    dead.setstate(std::ios::badbit);
    JsonEventOutputHandler h(stdioOptions(dead));
    {
        bench::MockLlmServer mock;
        GatedAgent agent(mockConfig(mock));
        agent.initForTest();
        h.attach(agent);
    }
    h.printInfo("nobody reads this");  // a failed write stops the run it was attached to
    EXPECT_EQ(h.requestConfirmation("write", json::object()), ToolConfirmResult::UNATTENDED);
}

TEST(JsonEventLifetime, TheHandlerMayGoFirstAndTheAgentStillRuns) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    agent.setAllowedToolsStore(std::make_shared<AllowedToolsStore>(""));
    LineSink sink;
    std::ostream out(&sink);
    {
        JsonEventOutputHandler h(stdioOptions(out));
        h.attach(agent);
    }
    mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    mock.pushResponse(answerReply("Not saved."));
    const json result = agent.processQuery("save");
    EXPECT_EQ(result.value("status", ""), "success") << result.dump();
    EXPECT_EQ(agent.ran.load(), 0) << "a gone handler refuses the call";
    EXPECT_EQ(sink.count("needs_confirmation"), 0u);
}

TEST(JsonEventLifetime, AttachKeepsTheEmbeddersEarlierCancelCheck) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    std::atomic<bool> embedderStop{false};
    agent.setCancelCheck([&embedderStop] { return embedderStop.load(); });
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.attach(agent);
    EXPECT_FALSE(agent.isCancelled());
    embedderStop = true;
    EXPECT_TRUE(agent.isCancelled()) << "attach() must not drop a check set before it";
    embedderStop = false;
    h.cancelConfirmations();
    EXPECT_TRUE(agent.isCancelled()) << "the handler's own stop still works";
}

TEST(JsonEventLifetime, ACancelCheckSetAfterAttachLeavesTheHandlersStopWorking) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    h.attach(agent);
    std::atomic<bool> embedderStop{false};
    agent.setCancelCheck([&embedderStop] { return embedderStop.load(); });
    agent.setCancelCheck([&embedderStop] { return embedderStop.load(); });  // replacing it again changes nothing
    EXPECT_FALSE(agent.isCancelled());
    embedderStop = true;
    EXPECT_TRUE(agent.isCancelled());
    embedderStop = false;
    agent.setCancelCheck({});
    EXPECT_FALSE(agent.isCancelled());
    h.cancelConfirmations();
    EXPECT_TRUE(agent.isCancelled()) << "setCancelCheck() after attach() dropped the handler's stop";
}

TEST(JsonEventLifetime, AReplacedHandlerNoLongerStopsTheAgent) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    LineSink sink;
    std::ostream out(&sink);
    {
        JsonEventOutputHandler old(stdioOptions(out));
        old.attach(agent);
        old.cancelConfirmations();
        EXPECT_TRUE(agent.isCancelled());
    }
    JsonEventOutputHandler h(stdioOptions(out));
    h.attach(agent);  // the old handler's callback, and with it its state, is gone
    EXPECT_FALSE(agent.isCancelled()) << "a destroyed handler's stop outlived it";
    h.cancelConfirmations();
    EXPECT_TRUE(agent.isCancelled());
}

TEST(JsonEventLifetime, ManyAddedCancelChecksAllCount) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    std::vector<std::unique_ptr<std::atomic<bool>>> stops;
    for (int i = 0; i < 500; ++i) {
        stops.push_back(std::make_unique<std::atomic<bool>>(false));
        std::atomic<bool>* stop = stops.back().get();
        agent.addCancelCheck([stop] { return stop->load(); });
        if (i % 7 == 0) agent.setCancelCheck([] { return false; });
    }
    EXPECT_FALSE(agent.isCancelled());
    for (auto& stop : stops) {
        *stop = true;
        ASSERT_TRUE(agent.isCancelled());
        *stop = false;
    }
    EXPECT_FALSE(agent.isCancelled());
}

TEST(JsonEventLifetime, AnOwnedCancelCheckIsReplacedAndDroppedWithItsOwner) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    auto owner = std::make_shared<int>(0);
    std::atomic<int> calls{0};
    for (int i = 0; i < 100; ++i) {
        agent.addCancelCheck([&calls] { ++calls; return false; }, owner);
    }
    EXPECT_FALSE(agent.isCancelled());
    EXPECT_EQ(calls.load(), 1) << "adding for the same owner must replace, not pile up";
    owner.reset();
    calls = 0;
    EXPECT_FALSE(agent.isCancelled());
    EXPECT_EQ(calls.load(), 0) << "a check ran after its owner was gone";
    // An owner already gone adds nothing, where it used to add a check nothing could remove.
    std::weak_ptr<const void> expired;
    {
        auto brief = std::make_shared<int>(0);
        expired = brief;
    }
    agent.addCancelCheck([&calls] { ++calls; return true; }, expired);
    EXPECT_FALSE(agent.isCancelled());
    EXPECT_EQ(calls.load(), 0);
}

TEST(JsonEventLifetime, AReplacedCheckMayAddACheckAsItIsDestroyed) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    auto owner = std::make_shared<int>(0);
    struct AddsOnDestroy {
        Agent* agent;
        ~AddsOnDestroy() { if (agent) agent->addCancelCheck([] { return false; }); }
    };
    auto holder = std::make_shared<AddsOnDestroy>(AddsOnDestroy{&agent});
    agent.addCancelCheck([holder] { return false; }, owner);
    holder.reset();
    agent.addCancelCheck([] { return false; }, owner);  // replaces it: the old capture is destroyed here
    EXPECT_FALSE(agent.isCancelled());
}

TEST(JsonEventLifetime, AttachingTheSameHandlerAgainKeepsOneWorkingCheck) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    LineSink sink;
    std::ostream out(&sink);
    {
        JsonEventOutputHandler h(stdioOptions(out));
        for (int i = 0; i < 1000; ++i) h.attach(agent);
        EXPECT_FALSE(agent.isCancelled());
        h.cancelConfirmations();
        EXPECT_TRUE(agent.isCancelled());
    }
    // At once, not only after the next attach: the agent's confirm callback still holds the state.
    EXPECT_FALSE(agent.isCancelled()) << "a destroyed handler's stop outlived it";
    JsonEventOutputHandler next(stdioOptions(out));
    next.attach(agent);
    next.attach(agent);
    EXPECT_FALSE(agent.isCancelled());
    next.cancelConfirmations();
    EXPECT_TRUE(agent.isCancelled());
}

TEST(JsonEventLifetime, AddingCancelChecksWhileOtherThreadsCheckIsSafe) {
    bench::MockLlmServer mock;
    GatedAgent agent(mockConfig(mock));
    agent.initForTest();
    std::atomic<bool> done{false};
    std::vector<std::thread> readers;
    for (int t = 0; t < 4; ++t) {
        readers.emplace_back([&] {
            while (!done.load()) EXPECT_FALSE(agent.isCancelled());
        });
    }
    std::vector<std::shared_ptr<int>> owners;
    for (int i = 0; i < 600; ++i) {
        owners.push_back(std::make_shared<int>(i));
        agent.addCancelCheck([] { return false; }, owners.back());
        agent.addCancelCheck([] { return false; });
        if (i % 3 == 0) owners[static_cast<size_t>(i / 2)].reset();
    }
    done = true;
    for (auto& r : readers) r.join();
    std::atomic<bool> stop{false};
    agent.addCancelCheck([&stop] { return stop.load(); });
    EXPECT_FALSE(agent.isCancelled());
    stop = true;
    EXPECT_TRUE(agent.isCancelled());
}

// ---- the embedder's policy around a card, and its own sink ----

TEST(JsonEventPolicy, ThePolicySettlesACallWithNoCardOrAsks) {
    std::atomic<int> seen{0};
    std::string mode = "allow";
    JsonEventOptions options;
    options.confirmPolicy = [&](const std::string& tool, const json& args,
                                const std::function<ToolConfirmResult()>& ask) {
        ++seen;
        EXPECT_EQ(tool, "write");
        EXPECT_EQ(args.value("path", ""), "a.txt");
        if (mode == "allow") return ToolConfirmResult::ALLOW_ONCE;
        if (mode == "refuse") return ToolConfirmResult::UNATTENDED;
        return ask();
    };
    GatedRun run(options);
    run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    run.mock.pushResponse(answerReply("Saved."));
    run.start();
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 1) << "the policy allowed it";
    EXPECT_EQ(run.sink.count("needs_confirmation"), 0u) << "a call the policy settles raises no card";
    std::string why;
    EXPECT_FALSE(run.handler->answerConfirmation("", "deny", &why)) << "the settled approval was left open";

    mode = "refuse";
    run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    run.mock.pushResponse(answerReply("Not saved."));
    run.start();
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 1);
    EXPECT_EQ(run.sink.count("needs_confirmation"), 0u);

    mode = "ask";
    run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    run.mock.pushResponse(answerReply("Saved."));
    run.start();
    const json card = run.sink.waitFor("needs_confirmation");
    ASSERT_TRUE(card.is_object());
    EXPECT_TRUE(run.handler->answerConfirmation(card["confirm_id"], "allow"));
    run.join();
    EXPECT_EQ(run.agent.ran.load(), 2);
    EXPECT_EQ(seen.load(), 3);
}

// ---- an answer the turn did not live to use ----

namespace {
// Each way a turn ends while its card waits: a limit on the config, then what runs out the clock.
struct TurnEnd {
    const char* name;
    std::function<void(AgentConfig&)> limit;
    bool stop;
};
const std::vector<TurnEnd>& turnEnds() {
    static const std::vector<TurnEnd> ends = {
        {"stop", [](AgentConfig&) {}, true},
        {"run budget", [](AgentConfig& c) { c.maxTurnSeconds = 2; }, false},
        {"time limit", [](AgentConfig& c) { c.timeLimitSec = 2; }, false},
    };
    return ends;
}
}  // namespace

TEST(LateApproval, ACardPastItsTurnsLimitClosesAndTakesNoYes) {
    for (const TurnEnd& end : turnEnds()) {
        if (end.stop) continue;  // a Stop closes the card at once: JsonEventConfirm's own tests
        SCOPED_TRACE(end.name);
        GatedRun run;
        auto grants = std::make_shared<AllowedToolsStore>("");
        run.agent.setAllowedToolsStore(grants);
        AgentConfig cfg = mockConfig(run.mock);
        end.limit(cfg);
        run.agent.setConfig(cfg);
        run.mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
        run.mock.pushResponse(answerReply("Not saved."));
        run.start();
        const json card = run.sink.waitFor("needs_confirmation");
        ASSERT_TRUE(card.is_object());
        std::this_thread::sleep_for(std::chrono::milliseconds(2300));
        EXPECT_FALSE(run.handler->answerConfirmation(card["confirm_id"], "always")) << "the card had closed";
        run.join();
        EXPECT_EQ(run.agent.ran, 0) << run.result.dump();
        EXPECT_FALSE(grants->isAlwaysAllowed("write"));
    }
}

TEST(LateApproval, AYesTypedAfterTheTurnEndedRunsNothingAndKeepsNoGrant) {
    for (const TurnEnd& end : turnEnds()) {
        SCOPED_TRACE(end.name);
        bench::MockLlmServer mock;
        AgentConfig cfg = mockConfig(mock);
        end.limit(cfg);
        GatedAgent agent(cfg);
        agent.initForTest();
        auto grants = std::make_shared<AllowedToolsStore>("");
        agent.setAllowedToolsStore(grants);
        // A prompt that can't be interrupted, as the terminal's is.
        agent.setToolConfirmCallback([&](const std::string&, const json&) {
            if (end.stop) agent.requestCancel();
            else std::this_thread::sleep_for(std::chrono::milliseconds(2200));
            return ToolConfirmResult::ALWAYS_ALLOW;
        });
        mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
        mock.pushResponse(answerReply("Not saved."));
        const json r = agent.processQuery("save it");
        EXPECT_EQ(agent.ran, 0) << r.dump();
        EXPECT_FALSE(grants->isAlwaysAllowed("write"));
    }
}

namespace {
// Typed answers that arrive once the 2 s limit has passed, in place of std::cin.
class SlowAnswers : public std::streambuf {
public:
    explicit SlowAnswers(std::string typed) : typed_(std::move(typed)), was_(std::cin.rdbuf(this)) {}
    ~SlowAnswers() override {
        std::cin.rdbuf(was_);
        std::cin.clear();
    }
    size_t linesRead() const { return static_cast<size_t>(std::count(typed_.begin(), typed_.begin() + at_, '\n')); }

protected:
    int_type underflow() override {
        if (at_ == 0) std::this_thread::sleep_for(std::chrono::milliseconds(2200));
        if (at_ >= typed_.size()) return traits_type::eof();
        c_ = typed_[at_++];
        setg(&c_, &c_, &c_ + 1);
        return traits_type::to_int_type(c_);
    }

private:
    std::string typed_;
    size_t at_ = 0;
    char c_ = 0;
    std::streambuf* was_;
};
}  // namespace

// The second call of one reply comes up after the limit: nobody is asked about it.
TEST(LateApproval, TheTerminalPromptAsksNothingOnceTheTurnIsOver) {
    for (const std::string typed : {"1\n1\n", "2\n2\n"}) {
        SCOPED_TRACE(typed);
        bench::MockLlmServer mock;
        AgentConfig cfg = mockConfig(mock);
        cfg.silentMode = false;
        cfg.timeLimitSec = 2;
        GatedAgent agent(cfg);
        agent.initForTest();
        auto grants = std::make_shared<AllowedToolsStore>("");
        agent.setAllowedToolsStore(grants);
        json calls = json::array();
        for (const char* path : {"a.txt", "b.txt"}) {
            calls.push_back({{"id", path},
                             {"type", "function"},
                             {"function", {{"name", "write"}, {"arguments", json{{"path", path}}.dump()}}}});
        }
        mock.pushResponse(reply({{"role", "assistant"}, {"content", nullptr}, {"tool_calls", calls}}));
        mock.pushResponse(answerReply("Not saved."));
        SlowAnswers answers(typed);
        const json r = agent.processQuery("save both");
        EXPECT_EQ(agent.ran, 0) << r.dump();
        EXPECT_FALSE(grants->isAlwaysAllowed("write"));
        EXPECT_EQ(answers.linesRead(), 1u) << "the second call was not asked about";
    }
}

// A callback that approves without asking goes on past the soft limit, as a headless run does.
TEST(LateApproval, ACallbackThatAsksNobodyStillApprovesPastTheLimit) {
    bench::MockLlmServer mock;
    AgentConfig cfg = mockConfig(mock);
    cfg.timeLimitSec = 2;
    GatedAgent agent(cfg);
    agent.initForTest();
    int asked = 0;
    agent.setToolConfirmCallback([&](const std::string&, const json&) {
        if (++asked == 1) {
            std::this_thread::sleep_for(std::chrono::milliseconds(2200));
            return ToolConfirmResult::UNATTENDED;
        }
        return ToolConfirmResult::ALLOW_ONCE;
    });
    json calls = json::array();
    for (const char* path : {"a.txt", "b.txt"}) {
        calls.push_back({{"id", path},
                         {"type", "function"},
                         {"function", {{"name", "write"}, {"arguments", json{{"path", path}}.dump()}}}});
    }
    mock.pushResponse(reply({{"role", "assistant"}, {"content", nullptr}, {"tool_calls", calls}}));
    mock.pushResponse(answerReply("Saved one."));
    agent.processQuery("save both");
    EXPECT_EQ(asked, 2);
    EXPECT_EQ(agent.ran, 1);
}

TEST(LateApproval, AYesInsideTheLimitsStillRunsAndIsKept) {
    bench::MockLlmServer mock;
    AgentConfig cfg = mockConfig(mock);
    cfg.maxTurnSeconds = 60;
    cfg.timeLimitSec = 60;
    GatedAgent agent(cfg);
    agent.initForTest();
    auto grants = std::make_shared<AllowedToolsStore>("");
    agent.setAllowedToolsStore(grants);
    agent.setToolConfirmCallback([](const std::string&, const json&) { return ToolConfirmResult::ALWAYS_ALLOW; });
    mock.pushResponse(toolCall("write", {{"path", "a.txt"}}));
    mock.pushResponse(answerReply("Saved."));
    agent.processQuery("save it");
    EXPECT_EQ(agent.ran, 1);
    EXPECT_TRUE(grants->isAlwaysAllowed("write"));
}

TEST(JsonEventPolicy, AnEmbeddersOwnPromptGoesThroughThePolicyToo) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions options = stdioOptions(out);
    options.confirmPolicy = [](const std::string& tool, const json&, const std::function<ToolConfirmResult()>& ask) {
        return tool == "allow_path_access" ? ToolConfirmResult::DENY : ask();
    };
    JsonEventOutputHandler h(options);
    EXPECT_EQ(h.requestConfirmation("allow_path_access", {{"path", "C:/x"}}), ToolConfirmResult::DENY);
    EXPECT_EQ(sink.count("needs_confirmation"), 0u);
}

// A refusal sent once the policy has started must reach the card the policy then raises:
// that is what lets an embedder close a session without a card left waiting.
TEST(JsonEventPolicy, ARefusalSentWhileThePolicyDecidesIsNotLost) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions options = stdioOptions(out);
    options.confirmTimeout = std::chrono::minutes(10);
    JsonEventOutputHandler* handler = nullptr;
    options.confirmPolicy = [&handler](const std::string&, const json&,
                                       const std::function<ToolConfirmResult()>& ask) {
        EXPECT_TRUE(handler->answerConfirmation("", "timeout"));
        return ask();
    };
    JsonEventOutputHandler h(options);
    handler = &h;
    for (int i = 0; i < 300; ++i) {
        ASSERT_EQ(h.requestConfirmation("write", {{"path", "p"}}), ToolConfirmResult::UNATTENDED);
    }
}

TEST(JsonEventPolicy, AThrowingPolicyLeavesNoApprovalOpen) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions options = stdioOptions(out);
    options.confirmPolicy = [](const std::string&, const json&, const std::function<ToolConfirmResult()>&)
        -> ToolConfirmResult { throw std::runtime_error("policy failed"); };
    JsonEventOutputHandler h(options);
    for (int i = 0; i < 100; ++i) EXPECT_THROW(h.requestConfirmation("write", json::object()), std::runtime_error);
    std::string why;
    EXPECT_FALSE(h.answerConfirmation("", "deny", &why));
    EXPECT_NE(why.find("nothing is waiting"), std::string::npos) << why;
}

// Many threads ask while another flips the policy and refuses: every call ends, none hangs.
TEST(JsonEventPolicy, StressPolicyAndRefusalsFromManyThreads) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOptions options = stdioOptions(out);
    options.confirmTimeout = std::chrono::minutes(10);
    std::atomic<bool> closed{false};
    std::atomic<int> asked{0};
    options.confirmPolicy = [&](const std::string&, const json&, const std::function<ToolConfirmResult()>& ask) {
        if (closed) return ToolConfirmResult::UNATTENDED;
        ++asked;
        return ask();
    };
    JsonEventOutputHandler h(options);
    std::atomic<bool> done{false};
    std::thread closer([&] {
        while (!done) {
            closed = true;  // the flag first, then the refusal: the order an embedder must use
            h.answerConfirmation("", "timeout");
            std::this_thread::yield();
            closed = false;
            std::this_thread::yield();
        }
        closed = true;
        h.answerConfirmation("", "timeout");
    });
    std::vector<std::thread> askers;
    std::atomic<int> answered{0};
    for (int t = 0; t < 6; ++t) {
        askers.emplace_back([&] {
            for (int k = 0; k < 300; ++k) {
                EXPECT_EQ(h.requestConfirmation("write", {{"path", "p"}}), ToolConfirmResult::UNATTENDED);
                ++answered;
            }
        });
    }
    // A card raised just after the closer's last refusal would wait: keep refusing until all are in.
    std::thread sweeper([&] {
        while (answered < 6 * 300) {
            h.answerConfirmation("", "timeout");
            std::this_thread::yield();
        }
    });
    for (auto& a : askers) a.join();
    done = true;
    closer.join();
    sweeper.join();
    EXPECT_EQ(answered.load(), 6 * 300);
    EXPECT_EQ(sink.count("needs_confirmation"), static_cast<size_t>(asked.load()));
}

TEST(JsonEventPolicy, TheSinkTakesEveryEventInPlaceOfTheStream) {
    LineSink unused;
    std::ostream out(&unused);
    std::vector<json> got;
    JsonEventOptions options = stdioOptions(out);
    options.sink = [&got](const json& event) { got.push_back(event); };
    {
        JsonEventOutputHandler h(options);
        h.printProcessingStart("q", 5, "m");
        h.printStreamToken("Hi");
        h.printStreamEnd();
        h.emitRunResult({{"status", "success"}, {"result", "Hi"}});
    }
    ASSERT_EQ(got.size(), 3u) << json(got).dump();
    EXPECT_EQ(got[0]["type"], "status");
    EXPECT_EQ(got[1], json({{"type", "token"}, {"delta", "Hi"}}));
    EXPECT_EQ(got[2], json({{"type", "final"}, {"answer", "Hi"}}));
    EXPECT_TRUE(unused.lines().empty()) << "the stream was written beside the sink";
}

// gaiacpp --stdio ends a stopped turn with an empty final and nothing more of the answer.
TEST(JsonEventStdio, AStoppedRunDropsAnswerTextNotSentYet) {
    // Whether the second token is still held depends on the 30 ms batch clock, so try until it is.
    for (int attempt = 0; attempt < 200; ++attempt) {
        LineSink sink;
        std::ostream out(&sink);
        JsonEventOutputHandler h(stdioOptions(out));
        h.printProcessingStart("q", 5, "m");
        h.printStreamToken("first ");
        h.printStreamToken("held back");
        if (sink.count("token") != 1) continue;
        h.emitRunResult({{"status", "cancelled"}, {"result", ""}});
        const auto ev = sink.events();
        ASSERT_EQ(ev.size(), 3u) << json(sink.lines()).dump();
        EXPECT_EQ(ev[1], json({{"type", "token"}, {"delta", "first "}}));
        EXPECT_EQ(ev[2], json({{"type", "final"}, {"answer", ""}}));
        h.printProcessingStart("q", 5, "m");
        h.emitRunResult({{"status", "success"}, {"result", "ok"}});
        EXPECT_EQ(sink.count("token"), 1u) << "the dropped text came back in the next run";
        return;
    }
    FAIL() << "the second token was never held back";
}

TEST(JsonEventLifetime, CancelRacingTheAgentsDestructionIsSafe) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    bench::MockLlmServer mock;
    for (int i = 0; i < 200; ++i) {
        auto agent = std::make_unique<GatedAgent>(mockConfig(mock));
        h.attach(*agent);
        std::atomic<bool> go{true};
        std::thread canceller([&] {
            while (go) h.cancelConfirmations();
        });
        agent.reset();
        go = false;
        canceller.join();
    }
    SUCCEED();
}

// ---- requestConfirmation from another thread while tokens stream ----

TEST(JsonEventThreads, CardsFromOtherThreadsDoNotTearTheStreamedAnswer) {
    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    std::atomic<bool> done{false};
    std::thread denier([&] {
        while (!done) {
            h.answerConfirmation("", "deny");
            std::this_thread::yield();
        }
    });
    std::vector<std::thread> askers;
    for (int t = 0; t < 4; ++t) {
        askers.emplace_back([&] {
            for (int k = 0; k < 50; ++k) h.requestConfirmation("write", {{"path", "p"}});
        });
    }
    std::string sent;
    for (int i = 0; i < 20000; ++i) {
        const std::string token = "t" + std::to_string(i) + " ";
        sent += token;
        h.printStreamToken(token);
    }
    h.printStreamEnd();
    for (auto& a : askers) a.join();
    done = true;
    denier.join();
    std::string said;
    for (const auto& e : sink.events()) {
        if (e["type"] == "token") said += e["delta"].get<std::string>();
    }
    EXPECT_EQ(said, sent) << "every token once, in order";
    EXPECT_EQ(sink.count("needs_confirmation"), 200u);
}

// Random tool names, arguments, results and tokens: every line stays one valid JSON object.
TEST(JsonEventFuzz, EveryLineIsOneValidJsonObjectWhateverTheInput) {
    std::mt19937 rng(20261203);
    const std::vector<std::string> pieces = {
        "a", "\n", "\r", "\t", std::string("\x00", 1), "\x1b[2K", "\x7f", "\xC0", "\xFF", "\xE2\x80",
        "\xE2\x80\xAE", "\xF0\x9F\x98\x80", "\xED\xA0\x80", "{", "\"", "\\", "</think>", "<think>",
        "\xEF\xBB\xBF", "\xF3\xA0\x80\x81", "\xC3\xA9", "\xC2\x85"};
    auto randomText = [&](size_t maxLen) {
        std::string s;
        const size_t len = rng() % (maxLen + 1);
        while (s.size() < len) {
            if (rng() % 4 == 0) {
                s += static_cast<char>(rng() % 256);
            } else {
                s += pieces[rng() % pieces.size()];
            }
        }
        return s;
    };
    auto randomValue = [&](size_t maxLen) -> json {
        switch (rng() % 5) {
            case 0: return randomText(maxLen);
            case 1: return static_cast<long long>(rng()) - (1LL << 31);
            case 2: return json{{randomText(8), randomText(maxLen)}, {"exit_code", static_cast<int>(rng() % 3)}};
            case 3: return json::array({randomText(maxLen), nullptr, true});
            default: return nullptr;
        }
    };

    LineSink sink;
    std::ostream out(&sink);
    JsonEventOutputHandler h(stdioOptions(out));
    std::atomic<bool> done{false};
    std::thread denier([&] {
        while (!done) {
            h.answerConfirmation("", "deny");
            std::this_thread::yield();
        }
    });
    for (int i = 0; i < 3000; ++i) {
        const std::string tool = rng() % 3 == 0 ? std::string("bash_execute") : randomText(24);
        const size_t big = rng() % 50 == 0 ? 60000 : 64;
        json args = json::object();
        for (int k = rng() % 4; k > 0; --k) args[randomText(10)] = randomValue(big);
        if (rng() % 2) args["command"] = randomText(big);
        switch (rng() % 7) {
            case 0: h.printProcessingStart(randomText(16), 5, "m"); break;
            case 1:
                h.printToolUsage(tool);
                h.prettyPrintJson(args, "Tool Args");
                break;
            case 2: h.prettyPrintJson(randomValue(big), "Tool Result"); break;
            case 3: h.printStreamToken(randomText(32)); break;
            case 4: h.printInfo(randomText(64)); break;
            case 5: h.requestConfirmation(tool, rng() % 5 ? args : randomValue(32)); break;
            default: h.printStreamEnd(); break;
        }
    }
    h.emitRunResult({{"status", "success"}, {"result", randomText(200)}});
    done = true;
    denier.join();
    const auto lines = sink.lines();
    ASSERT_GT(lines.size(), 1000u);
    expectStdioContract(lines);
    size_t cards = 0;
    for (const auto& line : lines) {
        const json e = json::parse(line);  // throws on invalid UTF-8
        if (e["type"] != "needs_confirmation") continue;
        ++cards;
        const std::string s = e["summary"];
        EXPECT_EQ(s.find('\x1b'), std::string::npos);
        EXPECT_EQ(s.find("\xE2\x80\xAE"), std::string::npos);
        EXPECT_EQ(s.find("\xF3\xA0\x80\x81"), std::string::npos);
        EXPECT_EQ(s.find(std::string("\x00", 1)), std::string::npos);
    }
    EXPECT_GT(cards, 100u);
}

// ---- parity: the same turn through gaiacpp --stdio and through the library ----

namespace {

// Every string in `j` with `from` written as `to`.
json replaced(const json& j, const std::string& from, const std::string& to) {
    if (j.is_string()) {
        std::string s = j.get<std::string>();
        for (size_t at = s.find(from); at != std::string::npos; at = s.find(from, at + to.size())) {
            s.replace(at, from.size(), to);
        }
        return s;
    }
    if (!j.is_structured()) return j;
    json out = j;
    for (auto it = out.begin(); it != out.end(); ++it) *it = replaced(*it, from, to);
    return out;
}

}  // namespace

TEST(JsonEventParity, TheLibraryEmitsWhatGaiacppStdioEmitsForTheSameTurn) {
    std::mt19937_64 rng(std::random_device{}());
    const fs::path base = fs::weakly_canonical(fs::temp_directory_path());
    auto makeAgent = [&](const bench::MockLlmServer& mock, const fs::path& work) {
        AgentConfig c;
        c.baseUrl = mock.baseUrl();
        c.modelId = "mock-model";
        c.silentMode = true;
        c.streaming = false;
        c.maxSteps = 6;
        c.llmRetries = 0;
        c.nativeToolCalls = NativeToolCalls::Always;
        GaiaAgent::Options o;
        o.skills = false;
        o.webTools = false;
        o.documents = false;
        o.vision = false;
        o.memory = false;
        o.workspaceRoots = {work.string()};
        auto agent = std::make_unique<GaiaAgent>(c, o);
        agent->setConfig(c);
        return agent;
    };
    auto script = [&](bench::MockLlmServer& mock, const fs::path& work) {
        mock.pushResponse(toolCall("file_write", {{"path", (work / "out.txt").string()}, {"content", "hi"}}));
        mock.pushResponse(answerReply("Written."));
    };
    // Each event as compared: the run's folder and random id stand as placeholders.
    auto normal = [](std::vector<json> events, const fs::path& work) {
        for (auto& e : events) {
            if (e.contains("confirm_id")) e["confirm_id"] = "<id>";
            e = replaced(e, work.string(), "<work>");
        }
        return events;
    };

    const fs::path workA = base / ("gaia-jsonl-" + std::to_string(rng()));
    fs::create_directories(workA);
    std::vector<json> fromStdio;
    {
        bench::MockLlmServer mock;
        script(mock, workA);
        auto agent = makeAgent(mock, workA);
        PipeBuf inBuf;
        LineSink sink;
        std::istream in(&inBuf);
        std::ostream out(&sink);
        std::ostringstream log;
        StdioOptions so;
        so.agentVersion = "9.9.9";
        so.editRoots = {workA.string()};
        so.memory = false;
        so.nativeTools = NativeToolCalls::Always;
        so.log = &log;
        StdioServer server(*agent, in, out, so);
        std::thread t([&] { server.run(); });
        inBuf.push(json{{"gaia_query", "write it"}}.dump());
        const json card = sink.waitFor("needs_confirmation");
        if (card.is_object()) {
            inBuf.push(json{{"gaia_control", "tool_decision"}, {"decision", "allow"}, {"confirm_id", card["confirm_id"]}}
                           .dump());
        }
        sink.waitFor("final");
        inBuf.close();
        t.join();
        ASSERT_TRUE(card.is_object());
        fromStdio = sink.events();
        ASSERT_FALSE(fromStdio.empty());
        fromStdio.erase(fromStdio.begin());  // the startup line naming the model is the server's own
    }
    EXPECT_TRUE(fs::exists(workA / "out.txt"));

    const fs::path workB = base / ("gaia-jsonl-" + std::to_string(rng()));
    fs::create_directories(workB);
    std::vector<json> fromLibrary;
    {
        bench::MockLlmServer mock;
        script(mock, workB);
        auto agent = makeAgent(mock, workB);
        agent->setAllowedToolsStore(std::make_shared<AllowedToolsStore>(""));
        LineSink sink;
        std::ostream out(&sink);
        auto wire = stdioOptions(out);
        wire.includeRunStatus = true;  // Match the server's terminal status contract.
        auto events = std::make_unique<JsonEventOutputHandler>(wire);
        JsonEventOutputHandler* h = events.get();
        h->attach(*agent);
        agent->setOutputHandler(std::move(events));
        std::thread t([&] { h->emitRunResult(agent->processQuery("write it")); });
        const json card = sink.waitFor("needs_confirmation");
        if (card.is_object()) {
            EXPECT_TRUE(h->answerConfirmation(card["confirm_id"], "allow"));
        } else {
            h->cancelConfirmations();
        }
        t.join();
        fromLibrary = sink.events();
    }
    EXPECT_TRUE(fs::exists(workB / "out.txt"));
    std::error_code ec;
    fs::remove_all(workA, ec);
    fs::remove_all(workB, ec);

    const auto a = normal(fromStdio, workA), b = normal(fromLibrary, workB);
    EXPECT_EQ(json(a).dump(2), json(b).dump(2));
    bool sawScope = false;
    for (const auto& e : b) sawScope = sawScope || (e["type"] == "needs_confirmation" && e.contains("always_scope"));
    EXPECT_TRUE(sawScope) << "the compared turn holds a card with always_scope";
}
