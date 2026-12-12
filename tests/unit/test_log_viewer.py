# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The log viewer: redaction, every GAIA log, and the model server's own vs the user's vs remote.

The log stream is exercised against a real WebSocket server speaking
Lemonade's protocol, so the request shape (bearer header, ``logs.subscribe``
with ``after_seq``) is checked, not just that a call was made.
"""

from __future__ import annotations

import asyncio
import json
import socket
from unittest import mock

import pytest

from gaia import log_reader as reader
from gaia import log_sources
from gaia.credential_shapes import REDACTED_PRIVATE_KEY
from gaia.llm import lemonade_client as lc
from gaia.llm import lemonade_logs as logs

SECRET = "embedded-key-0123456789"
# Made-up values in each credential's real shape.
FAKE_DEVICE = "gaiad_FAKEfake0123456789FAKEfake0123456789abc"
FAKE_DISCORD = "MTAwMDAwMDAwMDAwMDAwMDAw.GFAKE1.fakefakefakefakefakefakefakefake"
# Joined at run time so secret scanners never see a token-shaped literal.
FAKE_TELEGRAM = "123456789" + ":" + "AAFAKEfakeFAKEfakeFAKEfakeFAKEfake0"
FAKE_AWS_SECRET = "F4ke/" * 8
GIT_SHA = "0123456789abcdef" * 2 + "01234567"


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch, tmp_path, in_memory_keyring):
    # Never the PC's own credential store: redaction reads every saved secret.
    in_memory_keyring._store.clear()
    for name in ("LEMONADE_BASE_URL", "LEMONADE_API_KEY", "GAIA_LEMONADE_EMBEDDED"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GAIA_HOME", str(tmp_path / "gaia-home"))
    monkeypatch.setattr(lc, "_read_embedded_lemonade_state", lambda *a, **k: None)


def _health(monkeypatch, *, answer=None, error=None):
    def health_check(self, timeout=None):
        if error:
            raise lc.LemonadeClientError(error)
        return answer

    monkeypatch.setattr(lc.LemonadeClient, "health_check", health_check)


def _lemond_log(tmp_path, text):
    path = tmp_path / "gaia-home" / "lemonade" / "lemond.log"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


# ---------------------------------------------------------------------------
# Redaction
# ---------------------------------------------------------------------------


class TestRedact:
    @pytest.mark.parametrize(
        "line, leaked",
        [
            ("Authorization: Bearer abcdef123456", "abcdef123456"),
            ("sending bearer zz9-token-value-1", "zz9-token-value-1"),
            ('{"api_key": "abc123secret"}', "abc123secret"),
            ("url?api_key=abc123secret&x=1", "abc123secret"),
            ("lemond --api-key abc123secret --port 1", "abc123secret"),
            ("token=abc123secret", "abc123secret"),
            ("HF hf_abcdefghijklmnopqrstuvwxyz", "hf_abcdefghijklmnopqrstuvwxyz"),
            ("key sk-abcdefghijklmnopqrstu", "sk-abcdefghijklmnopqrstu"),
            ("gh ghp_abcdefghijklmnopqrstuvwx", "ghp_abcdefghijklmnopqrstuvwx"),
            ("key fw_Fake0123456789abcdEF", "fw_Fake0123456789abcdEF"),
            (f"device {FAKE_DEVICE}", FAKE_DEVICE),
            (f"bot {FAKE_DISCORD}", FAKE_DISCORD),
            (f"bot {FAKE_TELEGRAM} up", FAKE_TELEGRAM),
            (f"GET https://api.telegram.org/bot{FAKE_TELEGRAM}/getMe", FAKE_TELEGRAM),
            ("app xapp-1-AFAKE0001-1111111111111-fakefakefake", "xapp-1-AFAKE0001"),
            ("bot xoxb-1111111111-fakefakefake", "xoxb-1111111111-fakefakefake"),
            ("user xoxp-1111111111-fakefakefake", "xoxp-1111111111-fakefakefake"),
        ],
    )
    def test_secret_shapes_are_removed(self, line, leaked):
        out = reader.redact(line)
        assert leaked not in out
        assert reader.REDACTED in out
        assert leaked.encode() not in reader.redact_lines(line.encode())

    @pytest.mark.parametrize(
        "line, leaked",
        [
            ("using AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY0", "AIzaSyDUMMY"),
            (
                "GET https://www.googleapis.com/x?key=AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY0",
                "AIzaSyDUMMY",
            ),
            ("aws AKIADUMMYDUMMYDUMMY1 used", "AKIADUMMYDUMMYDUMMY1"),
            ("pat github_pat_DUMMYDUMMYDUMMYDUMMYDUMMY", "github_pat_DUMMY"),
            ("pat glpat-DUMMYDUMMYDUMMYDUMMYDUMMY", "glpat-DUMMY"),
            ("search tvly-DUMMYDUMMYDUMMYDUMMYDUMMY", "tvly-DUMMY"),
            ("connecting to https://user:hunter2pass@db.example.com/x", "hunter2pass"),
            ("https://bucket.example.com/f?sig=abcdefabcdef", "abcdefabcdef"),
            ("https://bucket.example.com/f?signature=abcdefabcdef", "abcdefabcdef"),
            ("https://example.com/f?a=1&auth=abcdefabcdef", "abcdefabcdef"),
        ],
    )
    def test_gaias_own_credential_shapes_are_removed(self, line, leaked):
        out = reader.redact(line)
        assert leaked not in out, out
        assert reader.REDACTED in out or REDACTED_PRIVATE_KEY in out, out
        assert leaked.encode() not in reader.redact_lines(line.encode())
        assert reader.REDACTED == "[redacted]"

    @pytest.mark.parametrize(
        "line, leaked",
        [
            ('{"Authorization": "Basic dXNlcjpwYXNzd29yZA=="}', "dXNlcjpwYXNzd29yZA"),
            ("{'Authorization': 'Basic dXNlcjpwYXNzd29yZA=='}", "dXNlcjpwYXNzd29yZA"),
            ('{"Authorization": "Bearer abcdef123456"}', "abcdef123456"),
            ("Authorization: Token abcdef123456", "abcdef123456"),
            (
                'Authorization: Digest username="bob", response="6629fae49393a053"',
                "6629fae49393a053",
            ),
            ("Cookie: gaia_ui_token=Q2xhdWRlUmVkYWN0aW9uUHJvYmUxMjM0", "Q2xhdWRl"),
            ("Set-Cookie: session=Q2xhdWRlUmVkYWN0aW9uUHJvYmUxMjM0; Path=/", "Q2xh"),
            ("gaia_ui_token=Q2xhdWRlUmVkYWN0aW9uUHJvYmUxMjM0", "Q2xhdWRl"),
        ],
    )
    def test_header_and_cookie_values_are_removed(self, line, leaked):
        out = reader.redact(line)
        assert leaked not in out, out
        assert reader.REDACTED in out or REDACTED_PRIVATE_KEY in out, out
        assert leaked.encode() not in reader.redact_lines(line.encode())

    @pytest.mark.parametrize(
        "line, leaked",
        [
            ("access ya29.a0DUMMYDUMMYDUMMYDUMMYDUMMYDUMMY", "ya29.a0DUMMY"),
            ("rt 1//0gDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY", "1//0gDUMMY"),
            ('{"refresh_token":"1//0gDUMMYDUMMYDUMMYDUMMYDUMMY"}', "1//0gDUMMY"),
            ("token:1//0gDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY", "1//0gDUMMY"),
            (
                "got eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.DUMMYsigDUMMYsig",
                "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
            ),
            ("groq gsk_DUMMYDUMMYDUMMYDUMMYDUMMYDUMMY", "gsk_DUMMY"),
            ("secret is GOCSPX-DUMMYDUMMYDUMMYDUMMY", "GOCSPX-DUMMY"),
            ("-----BEGIN PRIVATE KEY-----", "BEGIN PRIVATE KEY"),
            (
                "key=-----BEGIN RSA PRIVATE KEY-----\\nMIIEDUMMYbody==\\n"
                "-----END RSA PRIVATE KEY----- loaded",
                "MIIEDUMMYbody",
            ),
            ("X-Gaia-Token: Q2xhdWRlUmVkYWN0aW9uUHJvYmUxMjM0", "Q2xhdWRl"),
            ('{"X-Relay-Token": "Q2xhdWRlUmVkYWN0aW9uUHJvYmUxMjM0"}', "Q2xhdWRl"),
            (
                "https://b.s3.amazonaws.com/f?X-Amz-Signature=deadbeefdeadbeef01",
                "deadbeefdeadbeef01",
            ),
            (
                "open http://127.0.0.1:4200/?launch=Q2xhdWRlUmVkYWN0aW9uUHJvYmUxMjM0",
                "Q2xhdWRl",
            ),
            (
                "pair ai.amd.gaia.mobile://pair?offer=eyJ2IjoxLCJwaW4iOiIxMjM0In0",
                "eyJ2",
            ),
            ("pair gaiapair://v1?i=DUMMYDUMMYDUMMYDUMMYDUMMY", "DUMMYDUMMY"),
            ('{"pin": "482913", "invite": "QWxhZGRpbjpvcGVuIHNlc2FtZQ"}', "QWxhZGRp"),
        ],
    )
    def test_more_token_shapes_are_removed(self, line, leaked):
        out = reader.redact(line)
        assert leaked not in out, out
        assert reader.REDACTED in out or REDACTED_PRIVATE_KEY in out, out
        assert leaked.encode() not in reader.redact_lines(line.encode())

    @pytest.mark.parametrize(
        "line",
        [
            "GET https://example.com/a//b?x=1 200",
            "the token expired, asking for a new one",
            "decoded aGVsbG8gd29ybGQgdGhpcyBpcyBiYXNlNjQ= ok",
            "ratio 1//2 of the batch",
            "INFO | launching the model server",
        ],
    )
    def test_ordinary_text_near_the_new_shapes_stays(self, line):
        assert reader.redact(line) == line
        assert reader.redact_lines(line.encode()) == line.encode()

    def test_known_secrets_are_removed_wherever_they_appear(self):
        out = reader.redact(f"loaded with {SECRET} inline", [SECRET])
        assert SECRET not in out and reader.REDACTED in out

    def test_a_placeholder_word_used_as_a_key_is_not_scrubbed_from_every_line(
        self, monkeypatch
    ):
        # "lemonade" is the stock placeholder key; it is also in every path and module name.
        monkeypatch.setenv("SOME_LOCAL_API_KEY", "lemonade")
        monkeypatch.setenv("REAL_API_KEY", "fw_Abc123def456")
        monkeypatch.setenv("SMTP_PASSWORD", "Sunshineforever")
        secrets = reader.env_secrets()
        assert "lemonade" not in secrets and "fw_Abc123def456" in secrets
        assert "Sunshineforever" in secrets
        line = "gaia.daemon.lemonade_clients | C:/Users/a/.gaia/lemonade/lemond.log"
        assert reader.redact(line, ["lemonade"]) == line
        assert reader.redact_lines(line.encode(), ["lemonade"]) == line.encode()

    @pytest.mark.parametrize(
        "key", ["lemonade1", "lemonades", "mylemonade", "lemonade-prod", "Sunshine"]
    )
    def test_a_key_that_only_contains_a_placeholder_word_is_still_scrubbed(self, key):
        line = f"connecting with {key} now"
        assert key not in reader.redact(line, [key])
        assert key.encode() not in reader.redact_lines(line.encode(), [key])

    @pytest.mark.parametrize("key", ["LEMONADE", "Ollama", "ChangeMe"])
    def test_a_placeholder_is_matched_whatever_its_case(self, key, monkeypatch):
        monkeypatch.setenv("SOME_LOCAL_API_KEY", f"  {key}  ")
        assert key not in reader.env_secrets()

    def test_a_placeholder_after_a_password_label_is_still_scrubbed(self):
        out = reader.redact("password=changeme", ["changeme"])
        assert "changeme" not in out

    def test_ordinary_lines_and_schemas_stay_readable(self):
        line = "2026-11-04 10:06:05.218 [Info] (Server) Starting HTTP server on localhost:56150"
        assert reader.redact(line) == line
        schema = '"password":{"type":"string"}'
        assert reader.redact(schema) == schema

    @pytest.mark.parametrize(
        "line",
        [
            f"aws_secret_access_key = {FAKE_AWS_SECRET}",
            f"export AWS_SECRET_ACCESS_KEY={FAKE_AWS_SECRET}",
            f'{{"SecretAccessKey": "{FAKE_AWS_SECRET}", "AccessKeyId": "x"}}',
            f"secret_access_key: '{FAKE_AWS_SECRET}'",
        ],
    )
    def test_an_aws_secret_key_after_its_name_is_removed(self, line):
        from gaia.credential_shapes import redact_credentials

        out = reader.redact(line)
        assert FAKE_AWS_SECRET not in out and reader.REDACTED in out, out
        assert FAKE_AWS_SECRET.encode() not in reader.redact_lines(line.encode())
        assert FAKE_AWS_SECRET not in redact_credentials(line)

    @pytest.mark.parametrize(
        "line",
        [
            f"merged {GIT_SHA} into main",
            f"secret rotation landed in {GIT_SHA}",
            f"blob {FAKE_AWS_SECRET} unchanged",
        ],
    )
    def test_a_40_character_run_outside_an_aws_key_stays(self, line):
        assert reader.redact(line) == line
        assert reader.redact_lines(line.encode()) == line.encode()

    @pytest.mark.parametrize(
        "line",
        [
            "(Process) 0.01.718.868 W load: control-looking token:      1 '<eos>' was not control-type",
            "(Process) I slot update_slots: n_tokens = 512, batch.n_tokens = 512",
            "(Process) W load: special_eos_id is not in special_eog_ids - the tokenizer config may be incorrect",
        ],
    )
    def test_llama_cpp_token_talk_is_not_a_secret(self, line):
        assert reader.redact(line) == line


@pytest.fixture
def saved_secrets(tmp_path):
    """One made-up secret in each place GAIA saves one, by what it is."""
    from gaia.connectors import store
    from gaia.connectors._keyring import keyring
    from gaia.connectors.mcp_server import _keyring_ref
    from gaia.llm.gateway import GATEWAY_SECRET_NAME
    from gaia.llm.providers.fireworks import API_KEY_SECRET_NAME
    from gaia.messaging.discord import credentials as discord
    from gaia.messaging.slack import credentials as slack

    saved = {
        "fireworks key": "fake-fireworks-key-001",
        "gateway token": "fake-gateway-token-002",
        "discord bot": "fake-discord-bot-003",
        "slack bot": "fake-slack-bot-004",
        "slack app": "fake-slack-app-005",
        "oauth client secret": "fake-client-secret-006",
        "oauth refresh token": "fake-refresh-token-007",
        "mcp connector": "fake-tavily-key-008",
        "hand-added mcp env": "fake-handmade-env-009",
        "hand-added mcp keyring": "fake-handmade-slot-010",
        "hand-added mcp header": "fake-handmade-header-011",
    }
    store.save_secret(API_KEY_SECRET_NAME, saved["fireworks key"])
    store.save_secret(GATEWAY_SECRET_NAME, saved["gateway token"])
    for slot, name in (
        (discord.BOT_TOKEN_KEY, "discord bot"),
        (slack.BOT_TOKEN_KEY, "slack bot"),
        (slack.APP_TOKEN_KEY, "slack app"),
        ("mcp-tavily:TAVILY_API_KEY", "mcp connector"),
        ("mine:API_TOKEN", "hand-added mcp keyring"),
    ):
        keyring.set_password(store.SERVICE_NAME, slot, saved[name])
    store.save_provider_credentials(
        "google", client_id="fake-client-id", client_secret=saved["oauth client secret"]
    )
    store.save_connection(
        provider="google",
        account_email="someone@example.com",
        refresh_token=saved["oauth refresh token"],
        scopes=[],
        client_id_hash="fake-hash",
    )
    home = tmp_path / "gaia-home"
    home.mkdir(parents=True, exist_ok=True)
    (home / "mcp_servers.json").write_text(
        json.dumps(
            {
                "mcpServers": {
                    "mine": {
                        "command": "x",
                        "env": {
                            "MY_SECRET": saved["hand-added mcp env"],
                            "API_TOKEN": {
                                "$keyring": _keyring_ref("mine", "API_TOKEN")
                            },
                        },
                        "headers": {
                            "Authorization": f"Bearer {saved['hand-added mcp header']}"
                        },
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    return saved


class TestStoredSecrets:
    def test_every_saved_secret_is_redacted_from_a_log_line(self, saved_secrets):
        secrets, note = logs.known_secrets()
        assert note is None
        line = "sent " + " ".join(saved_secrets.values())
        out = reader.redact(line, secrets)
        for what, value in saved_secrets.items():
            assert value not in out, what
        assert reader.redact_lines(line.encode(), secrets) == out.encode()

    def test_an_unreadable_store_still_redacts_and_says_so(
        self, saved_secrets, monkeypatch
    ):
        from gaia.connectors import store
        from gaia.connectors.errors import ConnectorsError

        def locked(*a, **k):
            raise ConnectorsError("keyring locked")

        monkeypatch.setattr(store, "peek_provider_credentials", locked)
        secrets, note = logs.known_secrets()
        assert "connector sign-ins (ConnectorsError)" in note
        assert saved_secrets["discord bot"] in secrets
        assert saved_secrets["oauth client secret"] not in secrets


class TestKnownSecretsCache:
    def test_saved_secrets_are_read_once_per_30_seconds(self, monkeypatch):
        reads, clock = [], [1000.0]
        monkeypatch.setattr(logs, "_clock", lambda: clock[0])

        def stored():
            reads.append(clock[0])
            return [f"saved-key-{len(reads):04d}-abcdef"], []

        monkeypatch.setattr(logs, "stored_secrets", stored)
        first, _ = logs.known_secrets()
        clock[0] += 29
        assert logs.known_secrets()[0] == first
        assert "saved-key-0001-abcdef" in logs._known_secrets("k" * 8)
        assert len(reads) == 1
        clock[0] += 2
        again, _ = logs.known_secrets()
        assert len(reads) == 2 and "saved-key-0002-abcdef" in again

    def test_an_unreadable_store_is_read_again_next_time(self, monkeypatch):
        reads = []

        def stored():
            reads.append(1)
            return [], ["cloud provider keys (OSError)"]

        monkeypatch.setattr(logs, "stored_secrets", stored)
        assert logs.known_secrets()[1] and logs.known_secrets()[1]
        assert len(reads) == 2

    def test_the_lemonade_key_a_read_passes_is_always_kept(self, monkeypatch):
        monkeypatch.setattr(logs, "stored_secrets", lambda: ([], []))
        assert "first-key-123" in logs._known_secrets("first-key-123")
        second = logs._known_secrets("second-key-456")
        assert "second-key-456" in second and "first-key-123" not in second


class TestAgentUiToken:
    def test_the_agent_ui_token_is_a_known_secret(self, tmp_path, monkeypatch):
        from gaia.ui import api_token

        token = "uitok-" + "Q2xhdWRl" * 4
        path = tmp_path / "ui-token"
        path.write_text(token, encoding="utf-8")
        monkeypatch.setenv(api_token.ENV_TOKEN_FILE, str(path))
        secrets, note = logs.known_secrets()
        assert token in secrets and note is None
        assert token not in reader.redact(f"sent {token}", secrets)


class TestParseLine:
    def test_severity_and_tag(self):
        line = reader.parse_line(
            "2026-11-04 10:06:05.218 [Warn] (LlamaCpp) slow load\n"
        )
        assert (line.severity, line.tag) == ("warning", "LlamaCpp")
        assert line.text.endswith("slow load")

    def test_continuation_line_has_no_severity(self):
        line = reader.parse_line("    at frame 3")
        assert line.severity is None and line.tag is None

    def test_a_huge_line_keeps_its_start(self):
        line = reader.parse_line(
            "2026-11-04 10:06:05.218 [Info] (Process) " + "x" * 10_000
        )
        assert len(line.text) < reader.MAX_LINE_CHARS + 50
        assert "more characters" in line.text


# ---------------------------------------------------------------------------
# GAIA's own Lemonade: lemond.log
# ---------------------------------------------------------------------------


def _lines(n, start=0):
    return "".join(
        f"2026-11-04 10:00:{i % 60:02d}.000 [Info] (Server) line {i}\n"
        for i in range(start, start + n)
    )


class TestReadLogFile:
    def test_missing_file_says_so(self, tmp_path):
        r = reader.read_log_file(tmp_path / "nope.log")
        assert not r.available and r.reason == "no_file"

    def test_last_lines_then_only_new_ones(self, tmp_path):
        path = tmp_path / "lemond.log"
        path.write_text(_lines(10), encoding="utf-8")
        first = reader.read_log_file(path, limit=4)
        assert [line.text.split()[-1] for line in first.lines] == ["6", "7", "8", "9"]
        assert first.dropped == 6
        with open(path, "a", encoding="utf-8") as f:
            f.write(_lines(2, start=10))
            f.write("2026-11-04 10:00:12.000 [Error] (Process) half a li")
        nxt = reader.read_log_file(path, after=int(first.cursor))
        assert [line.text.split()[-1] for line in nxt.lines] == ["10", "11"]
        assert not nxt.reset
        # The half-written line comes whole on the next read.
        with open(path, "a", encoding="utf-8") as f:
            f.write("ne\n")
        last = reader.read_log_file(path, after=int(nxt.cursor))
        assert [line.text.split()[-1] for line in last.lines] == ["line"]
        assert last.lines[0].severity == "error"

    def test_a_replaced_file_resets(self, tmp_path):
        path = tmp_path / "lemond.log"
        path.write_text(_lines(10), encoding="utf-8")
        cursor = int(reader.read_log_file(path).cursor)
        path.write_text(_lines(1), encoding="utf-8")
        r = reader.read_log_file(path, after=cursor)
        assert r.reset and len(r.lines) == 1

    def test_a_cursor_inside_a_line_reads_the_tail_instead(self, tmp_path):
        path = tmp_path / "lemond.log"
        path.write_text(f"2026-11-04 10:00:00.000 [Info] (main) key {SECRET}\n")
        r = reader.read_log_file(
            path,
            after=len("2026-11-04 10:00:00.000 [Info] (main) key ") + 1,
            secrets=[SECRET],
        )
        assert r.reset and SECRET[1:] not in r.lines[0].text

    def test_paging_back_walks_the_whole_file_across_window_edges(
        self, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(reader, "MAX_READ_BYTES", 500)
        path = tmp_path / "lemond.log"
        path.write_text(_lines(60), encoding="utf-8")
        page = reader.read_log_file(path, limit=5)
        assert page.more_before and page.cursor
        seen = [line.text for line in page.lines]
        steps = 0
        while page.more_before:
            page = reader.read_log_file(path, before=int(page.start_cursor), limit=5)
            seen = [line.text for line in page.lines] + seen
            steps += 1
            assert steps < 60
        assert [t.split()[-1] for t in seen] == [str(i) for i in range(60)]
        assert page.start_cursor == "0"

    def test_a_back_page_starts_at_the_first_line_it_returns(self, tmp_path):
        path = tmp_path / "lemond.log"
        path.write_text(_lines(10), encoding="utf-8")
        tail = reader.read_log_file(path, limit=4)
        assert tail.more_before and tail.dropped == 6
        data = path.read_bytes()
        assert data[int(tail.start_cursor) :].decode().startswith(tail.lines[0].text)
        back = reader.read_log_file(path, before=int(tail.start_cursor), limit=3)
        assert [line.text.split()[-1] for line in back.lines] == ["3", "4", "5"]
        assert back.more_before and back.cursor is None

    def test_the_start_of_the_file_has_nothing_before_it(self, tmp_path):
        path = tmp_path / "lemond.log"
        path.write_text(_lines(3), encoding="utf-8")
        whole = reader.read_log_file(path)
        assert whole.start_cursor == "0" and not whole.more_before
        back = reader.read_log_file(path, before=int(whole.start_cursor))
        assert back.available and back.lines == [] and not back.more_before

    def test_a_back_window_drops_its_partial_first_line(self, tmp_path, monkeypatch):
        path = tmp_path / "lemond.log"
        path.write_text(_lines(20), encoding="utf-8")
        size = path.stat().st_size
        monkeypatch.setattr(reader, "MAX_READ_BYTES", 130)
        back = reader.read_log_file(path, before=size)
        assert back.more_before
        for line in back.lines:
            assert line.text.startswith("2026-11-04 10:00:")
            assert line.text.split()[-2] == "line"
        first = int(back.start_cursor)
        assert path.read_bytes()[first - 1 : first] == b"\n"

    def test_a_back_page_redacts_and_hides(self, tmp_path):
        path = tmp_path / "gaia.log"
        path.write_text(
            f"2026-11-04 10:00:00.000 [Info] (main) key {SECRET} in /Users/alice/a.txt\n"
            + _lines(3),
            encoding="utf-8",
        )
        from gaia.ui.security import pc_folder_hider

        back = reader.read_log_file(
            path,
            before=path.stat().st_size,
            limit=10,
            secrets=[SECRET],
            hide=pc_folder_hider(),
        )
        first = back.lines[0].text
        assert SECRET not in first and "alice" not in first
        assert "[a home folder]" in first

    def test_redacts_known_secrets(self, tmp_path):
        path = tmp_path / "lemond.log"
        path.write_text(f"2026-11-04 10:00:00.000 [Info] (main) key {SECRET}\n")
        r = reader.read_log_file(path, secrets=[SECRET])
        assert SECRET not in r.lines[0].text


class TestHidePcFolders:
    """What a paired device sees of a line: no PC path, no user name."""

    @pytest.mark.parametrize(
        "line",
        [
            "INFO | opened /Users/alice/Documents/tax-2025.pdf",
            "opened C:\\Users\\alice\\Documents\\tax-2025.pdf",
            '{"path": "C:\\\\Users\\\\alice\\\\Documents\\\\tax-2025.pdf"}',
            "opened c:/users/ALICE/x.txt",
            "opened file:///home/alice/x.txt",
        ],
    )
    def test_any_home_folder_is_hidden(self, line):
        from gaia.ui.security import pc_folder_hider

        out = pc_folder_hider()(line)
        assert "alice" not in out.lower() and "[a home folder]" in out

    def test_this_pcs_home_is_named_whatever_its_case_or_separators(self):
        from pathlib import Path

        from gaia.ui.security import pc_folder_hider

        home = str(Path.home())
        hide = pc_folder_hider()
        for shown in (home, home.upper(), home.replace("/", "\\")):
            out = hide(f"saved {shown}/notes.txt")
            assert out == "saved [your home folder]/notes.txt", out

    def test_stand_ins_are_bracketed(self):
        from pathlib import Path

        from gaia.ui.security import pc_folder_hider

        hide = pc_folder_hider()
        out = hide(f"could not read {Path.home()}/Documents/q4.txt")
        assert out == "could not read [your home folder]/Documents/q4.txt", out
        out = hide("opened /Users/alice/x.txt")
        assert out == "opened [a home folder]/x.txt", out

    def test_hide_pc_folders_brackets_both_folders(self):
        from pathlib import Path

        from gaia.home import gaia_home
        from gaia.ui.security import hide_pc_folders

        out = hide_pc_folders(f"could not read {Path.home()}/Documents/q4.txt")
        assert out == "could not read [your home folder]/Documents/q4.txt", out
        out = hide_pc_folders(f"wrote {gaia_home()}/logs/a.log")
        assert out == "wrote [GAIA's folder]/logs/a.log", out

    def test_a_url_path_is_left_alone(self):
        from gaia.ui.security import pc_folder_hider

        line = "GET https://example.com/users/alice/profile 200"
        assert pc_folder_hider()(line) == line

    def test_a_path_is_hidden_before_a_long_line_is_cut(self, tmp_path):
        from gaia.ui.security import pc_folder_hider

        path = tmp_path / "gaia.log"
        pad = "x" * (reader.MAX_LINE_CHARS - 8)
        path.write_text(f"{pad} /Users/alice/Documents/a.pdf\n", encoding="utf-8")
        hidden = reader.read_log_file(path, hide=pc_folder_hider()).lines[0].text
        assert "/Users/" not in hidden and "/Use" not in hidden
        shown = reader.read_log_file(path).lines[0].text
        assert "/Use" in shown


class TestEmbedded:
    def test_reads_the_file_even_when_lemonade_is_down(self, tmp_path, monkeypatch):
        _lemond_log(tmp_path, f"2026-11-04 10:00:00.000 [Error] (FLM) died {SECRET}\n")
        monkeypatch.setattr(
            lc,
            "_read_embedded_lemonade_state",
            lambda *a, **k: {"api_key": SECRET, "port": 1, "pid": 1},
        )
        _health(monkeypatch, error="connection refused")
        r = asyncio.run(logs.read_lemonade_log())
        assert r.available and r.source == "file" and r.owner == "gaia"
        assert r.server_answering is False
        assert r.lines[0].severity == "error" and SECRET not in r.lines[0].text

    def test_follow_up_reads_do_not_probe_the_server(self, tmp_path, monkeypatch):
        _lemond_log(tmp_path, _lines(3))
        probe = mock.Mock(side_effect=AssertionError("probed"))
        monkeypatch.setattr(lc.LemonadeClient, "health_check", probe)
        r = asyncio.run(logs.read_lemonade_log(after="0"))
        assert r.available and r.server_answering is None and len(r.lines) == 3

    def test_no_log_yet(self, monkeypatch):
        _health(monkeypatch, answer={"status": "ok"})
        r = asyncio.run(logs.read_lemonade_log())
        assert not r.available and r.reason == "no_file"


# ---------------------------------------------------------------------------
# The user's Lemonade: its log stream
# ---------------------------------------------------------------------------


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeLogStream:
    """A WebSocket server speaking Lemonade's ``/logs/stream`` protocol."""

    def __init__(self, entries, key="user-key-abcdef"):
        self.entries = entries
        self.key = key
        self.port = _free_port()
        self.requests = []

    async def handler(self, request):
        from aiohttp import web

        if request.headers.get("Authorization") != f"Bearer {self.key}":
            return web.Response(status=401)
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        message = json.loads((await ws.receive()).data)
        self.requests.append(message)
        if message.get("type") != "logs.subscribe":
            await ws.send_json(
                {"type": "error", "message": "Expected logs.subscribe message"}
            )
        else:
            after = message.get("after_seq") or 0
            await ws.send_json(
                {
                    "type": "logs.snapshot",
                    "entries": [e for e in self.entries if e["seq"] > after],
                }
            )
        await ws.close()
        return ws

    async def run(self, body):
        from aiohttp import web

        app = web.Application()
        app.router.add_get("/logs/stream", self.handler)
        runner = web.AppRunner(app)
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", self.port).start()
        try:
            return await body()
        finally:
            await runner.cleanup()


def _entry(seq, severity, tag, msg):
    return {
        "seq": seq,
        "severity": severity,
        "tag": tag,
        "timestamp": "2026-11-04 10:00:00.000",
        "line": f"2026-11-04 10:00:00.000 [{severity}] ({tag}) {msg}",
    }


class TestStream:
    @pytest.mark.allow_network
    def test_reads_entries_after_a_sequence_with_the_bearer_key(self):
        server = FakeLogStream(
            [_entry(1, "Info", "main", "start"), _entry(2, "Error", "LlamaCpp", "boom")]
        )

        async def body():
            all_ = await logs.read_log_stream(
                "http://127.0.0.1:13305", server.port, server.key
            )
            after = await logs.read_log_stream(
                "http://127.0.0.1:13305", server.port, server.key, after=1
            )
            return all_, after

        all_, after = asyncio.run(server.run(body))
        assert [e["seq"] for e in all_] == [1, 2]
        assert [e["seq"] for e in after] == [2]
        assert server.requests == [
            {"type": "logs.subscribe", "after_seq": 0},
            {"type": "logs.subscribe", "after_seq": 1},
        ]

    @pytest.mark.allow_network
    def test_a_wrong_key_is_an_error(self):
        import aiohttp

        server = FakeLogStream([])

        async def body():
            await logs.read_log_stream("http://127.0.0.1:1", server.port, "wrong")

        with pytest.raises(aiohttp.ClientError):
            asyncio.run(server.run(body))


class TestUsersLemonade:
    URL = "http://localhost:13305"

    @pytest.fixture(autouse=True)
    def _external(self, monkeypatch):
        monkeypatch.setenv("LEMONADE_BASE_URL", self.URL)
        monkeypatch.setenv("LEMONADE_API_KEY", "user-key-abcdef")

    @pytest.mark.allow_network
    def test_stream_lines_are_parsed_and_redacted(self, monkeypatch):
        server = FakeLogStream(
            [
                _entry(4, "Info", "main", "key user-key-abcdef"),
                _entry(5, "Warn", "FastFlowLM", "npu busy"),
            ]
        )
        _health(monkeypatch, answer={"status": "ok", "websocket_port": server.port})

        async def body():
            return await logs.read_lemonade_log()

        r = asyncio.run(server.run(body))
        assert r.available and r.source == "stream" and r.owner == "user"
        assert r.cursor == "5"
        assert [line.severity for line in r.lines] == ["info", "warning"]
        assert "user-key-abcdef" not in r.lines[0].text

    def test_the_url_loses_its_password_and_tags_are_redacted(self, monkeypatch):
        monkeypatch.setenv(
            "LEMONADE_BASE_URL", "http://bob:hunter2pass@localhost:13305"
        )
        _health(monkeypatch, answer={"status": "ok", "version": "10.0.0"})
        r = asyncio.run(logs.read_lemonade_log())
        assert r.base_url.startswith("http://localhost:13305")
        assert "hunter2pass" not in (r.detail or "") + r.base_url
        entry = _entry(1, "Info", "user-key-abcdef", "hi")
        [(_, line)] = logs._stream_lines([entry], ["user-key-abcdef"])
        assert line.tag == reader.REDACTED

    def test_the_stream_cannot_page_back(self, monkeypatch):
        _health(monkeypatch, answer={"status": "ok", "websocket_port": _free_port()})
        r = asyncio.run(logs.read_lemonade_log(before="5"))
        assert r.available and r.lines == [] and not r.more_before

    def test_not_answering(self, monkeypatch):
        _health(monkeypatch, error="connection refused")
        r = asyncio.run(logs.read_lemonade_log())
        assert not r.available and r.reason == "not_running"
        assert r.server_answering is False

    def test_no_stream_reported(self, monkeypatch):
        _health(monkeypatch, answer={"status": "ok", "version": "10.0.0"})
        r = asyncio.run(logs.read_lemonade_log())
        assert r.reason == "no_stream" and "websocket_port" in r.detail

    def test_stream_failure_is_named_without_the_key(self, monkeypatch):
        _health(monkeypatch, answer={"status": "ok", "websocket_port": _free_port()})
        r = asyncio.run(logs.read_lemonade_log())
        assert not r.available and r.reason == "stream_failed"
        assert "user-key-abcdef" not in (r.detail or "")

    def test_remote_server(self, monkeypatch):
        monkeypatch.setenv("LEMONADE_BASE_URL", "http://10.9.8.7:13305")
        _health(monkeypatch, error="timed out")
        r = asyncio.run(logs.read_lemonade_log())
        assert r.owner == "remote" and r.reason == "remote"


# ---------------------------------------------------------------------------
# Router and diagnostics
# ---------------------------------------------------------------------------


class TestRouter:
    @pytest.fixture
    def client(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        from gaia.ui.routers import logs as router_mod

        app = FastAPI()
        app.include_router(router_mod.router)
        client = TestClient(app, client=("127.0.0.1", 50000))
        client.headers.pop("x-gaia-ui", None)
        return client

    H = {"X-Gaia-UI": "1"}

    @pytest.mark.parametrize(
        "url", ["/api/logs", "/api/logs/gaia", "/api/logs/model_server"]
    )
    def test_needs_the_ui_header(self, client, url):
        assert client.get(url).status_code == 403

    @pytest.mark.parametrize("url", ["/api/logs", "/api/logs/gaia"])
    def test_refused_over_mobile_access(self, client, url):
        r = client.get(url, headers={**self.H, "X-Forwarded-For": "1.2.3.4"})
        assert r.status_code == 403 and "mobile access" in r.json()["detail"]

    @pytest.mark.parametrize("url", ["/api/logs", "/api/logs/gaia"])
    def test_refused_from_another_computer(self, url):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        from gaia.ui.routers import logs as router_mod

        app = FastAPI()
        app.include_router(router_mod.router)
        other = TestClient(app, client=("192.168.1.20", 50000))
        r = other.get(url, headers=self.H)
        assert r.status_code == 403 and "another computer" in r.json()["detail"]

    def test_model_server_lines(self, client, tmp_path, monkeypatch):
        _lemond_log(tmp_path, "2026-11-04 10:00:00.000 [Info] (main) hi\n")
        _health(monkeypatch, answer={"status": "ok"})
        body = client.get("/api/logs/model_server", headers=self.H).json()
        assert body["source"] == "file" and body["server_answering"] is True
        assert body["owner"] == "gaia"
        assert body["lines"] == [
            {
                "text": "2026-11-04 10:00:00.000 [Info] (main) hi",
                "severity": "info",
                "tag": "main",
            }
        ]
        assert body["cursor"]

    def test_before_and_after_together_are_refused(self, client, tmp_path):
        _lemond_log(tmp_path, _lines(2))
        r = client.get("/api/logs/model_server?after=1&before=1", headers=self.H)
        assert r.status_code == 422

    def test_paging_back_through_the_model_servers_file(
        self, client, tmp_path, monkeypatch
    ):
        _lemond_log(tmp_path, _lines(10))
        _health(monkeypatch, answer={"status": "ok"})
        first = client.get(
            "/api/logs/model_server", params={"limit": 4}, headers=self.H
        ).json()
        assert first["more_before"] and first["start_cursor"]
        back = client.get(
            "/api/logs/model_server",
            params={"before": first["start_cursor"], "limit": 4},
            headers=self.H,
        ).json()
        assert [x["text"].split()[-1] for x in back["lines"]] == ["2", "3", "4", "5"]

    def test_a_device_sees_no_pc_paths_in_the_model_servers_lines(
        self, client, tmp_path, monkeypatch
    ):
        from gaia.ui.routers import logs as router_mod

        line = "2026-11-04 10:00:00.000 [Info] (main) loaded /Users/alice/m.gguf"
        _lemond_log(tmp_path, line + "\n")
        _health(monkeypatch, answer={"status": "ok"})
        pc = client.get("/api/logs/model_server", headers=self.H).json()
        assert pc["lines"][0]["text"] == line
        monkeypatch.setattr(router_mod, "allowed_device", lambda request: object())
        device = client.get("/api/logs/model_server", headers=self.H).json()
        assert "alice" not in device["lines"][0]["text"]
        assert device["lines"][0]["text"].endswith("[a home folder]/m.gguf")

    def test_a_device_never_follows_a_linked_lemond_log(
        self, client, tmp_path, monkeypatch
    ):
        from gaia.ui.routers import logs as router_mod

        outside = tmp_path / "outside.txt"
        outside.write_text("2026-11-04 10:00:00.000 [Info] (main) not a log\n")
        link = tmp_path / "gaia-home" / "lemonade" / "lemond.log"
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(outside)
        _health(monkeypatch, answer={"status": "ok"})
        assert "not a log" in client.get("/api/logs/model_server", headers=self.H).text
        monkeypatch.setattr(router_mod, "allowed_device", lambda request: object())
        body = client.get("/api/logs/model_server", headers=self.H).json()
        assert body["reason"] == "no_file" and body["lines"] == []

    def test_a_linked_folder_never_takes_a_device_outside_gaias_logs(
        self, gaia_logs, tmp_path
    ):
        outside = tmp_path / "elsewhere"
        (outside / "logs").mkdir(parents=True)
        (outside / "logs" / "run.log").write_text("private\n")
        (gaia_logs / "agents" / "linked").symlink_to(outside)
        names = [f.name for f in log_sources.log_files("agent", symlinks=False)]
        assert "linked/run.log" not in names and "gaia/sidecar-2.log" in names
        names = [f.name for f in log_sources.log_files("agent")]
        assert "linked/run.log" in names

    def test_lists_every_source_with_its_files(self, client, gaia_logs):
        body = client.get("/api/logs", headers=self.H).json()
        ids = [s["id"] for s in body["sources"]]
        assert ids == list(log_sources.SOURCES)
        files = {s["id"]: [f["name"] for f in s["files"]] for s in body["sources"]}
        assert files["gaia"] == ["gaia.log"]
        assert files["service"] == ["daemon.log"]
        assert files["agent"][0] == "gaia-agent.log"
        assert "gaia/sidecar-2.log" in files["agent"]
        assert files["desktop"] == ["electron-main.log"]
        assert files["other"] == ["gaia-tui.log"]
        assert files["model_server"] == []

    def test_reads_gaias_log_redacted(self, client, gaia_logs, monkeypatch):
        monkeypatch.setenv("FIREWORKS_API_KEY", "fw-secret-value-123")
        (gaia_logs / "gaia.log").write_text(
            "[2026-11-04 11:48:16,311] | ERROR | gaia.ui | chat.py:1 | "
            "sent fw-secret-value-123\n",
            encoding="utf-8",
        )
        body = client.get("/api/logs/gaia", headers=self.H).json()
        assert body["available"] and body["source"] == "file"
        line = body["lines"][0]
        assert line["severity"] == "error"
        assert "fw-secret-value-123" not in line["text"]

    def test_reads_a_named_file_then_only_new_lines(self, client, gaia_logs):
        name = {"file": "gaia/sidecar-2.log"}
        first = client.get("/api/logs/agent", params=name, headers=self.H).json()
        assert [line["text"] for line in first["lines"]] == ["sidecar two"]
        sidecar = gaia_logs / "agents" / "gaia" / "logs" / "sidecar-2.log"
        with open(sidecar, "a", encoding="utf-8") as f:
            f.write("more\n")
        nxt = client.get(
            "/api/logs/agent",
            params={**name, "after": first["cursor"]},
            headers=self.H,
        ).json()
        assert [line["text"] for line in nxt["lines"]] == ["more"]

    @pytest.mark.parametrize(
        "url", ["/api/logs/nope", "/api/logs/gaia?file=..%2F..%2Fconfig.json"]
    )
    def test_only_listed_logs_can_be_read(self, client, gaia_logs, url):
        assert client.get(url, headers=self.H).status_code == 404

    def test_a_source_with_nothing_written_says_so(self, client, tmp_path, monkeypatch):
        # Its own daemon home: an earlier test may have written a daemon log.
        monkeypatch.setenv("GAIA_DAEMON_HOME", str(tmp_path / "daemon-home"))
        body = client.get("/api/logs/service", headers=self.H).json()
        assert not body["available"] and body["reason"] == "no_file"

    def test_unreadable_choice_is_a_409(self, client, monkeypatch):
        from gaia.llm import lemonade_choice as choice

        def broken():
            raise choice.LemonadeChoiceError("credential store locked")

        monkeypatch.setattr(choice, "describe", broken)
        r = client.get("/api/logs/model_server", headers=self.H)
        assert r.status_code == 409 and "credential store" in r.json()["detail"]

    def test_a_locked_credential_store_does_not_hide_gaias_log(
        self, client, gaia_logs, monkeypatch
    ):
        from gaia.llm import lemonade_choice as choice

        def locked(*a, **k):
            raise choice.LemonadeChoiceError("credential store locked")

        monkeypatch.setattr(lc, "resolve_lemonade_api_key", locked)
        body = client.get("/api/logs/gaia", headers=self.H).json()
        assert body["available"]
        assert "saved Lemonade key could not be read" in body["detail"]

    def test_a_damaged_config_does_not_hide_gaias_log(
        self, client, gaia_logs, monkeypatch
    ):
        from gaia.config import GaiaConfigError

        def damaged(*a, **k):
            raise GaiaConfigError("config.json is not valid JSON")

        monkeypatch.setattr(lc, "resolve_lemonade_api_key", damaged)
        body = client.get("/api/logs/gaia", headers=self.H).json()
        assert body["available"]
        assert "saved Lemonade key could not be read" in body["detail"]


@pytest.fixture
def gaia_logs(tmp_path, monkeypatch):
    """A GAIA home and user profile with one of each log."""
    from gaia.daemon import paths as daemon_paths

    home = tmp_path / "gaia-home"
    profile = tmp_path / "profile"
    monkeypatch.setattr(log_sources, "_user_gaia_dir", lambda: profile / ".gaia")
    monkeypatch.setenv("GAIA_DAEMON_HOME", str(tmp_path / "daemon-home"))
    monkeypatch.delenv("GAIA_LOG_FILE", raising=False)
    files = {
        home / "gaia.log": "[2026-11-04 11:48:16,311] | INFO | gaia.ui | x.py:1 | hi\n",
        home / "logs" / "gaia-agent.log": "agent\n",
        home / "logs" / "gaia-tui.log": "tui\n",
        home / "agents" / "gaia" / "logs" / "sidecar-1.log": "sidecar one\n",
        home / "agents" / "gaia" / "logs" / "sidecar-2.log": "sidecar two\n",
        profile / ".gaia" / "electron-main.log": "[2026-11-04T19:48:29.751Z] INFO ok\n",
        daemon_paths.log_path(): "[2026-11-04 11:48:15] | INFO | gaia.daemon | d:1 | up\n",
    }
    for path, text in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return home


class TestSeverityAcrossFormats:
    @pytest.mark.parametrize(
        "line, severity",
        [
            (
                "[2026-11-04 11:48:16,311] | WARNING | gaia.ui | x.py:1 | slow",
                "warning",
            ),
            (
                "[2026-11-04 11:48:15] | \x1b[31mERROR\x1b[0m | gaia.daemon | d:1 | x",
                "error",
            ),
            (
                "2026-11-04 03:02:49,337 | pid:129436 | ERROR | gaia.agents | bad",
                "error",
            ),
            ("2026-11-04T03:42:44.512Z [INFO] Seeding complete", "info"),
            ("[2026-11-04T19:48:29.751Z] WARN [auto-updater] no network", "warning"),
            ("[2026-11-04T19:48:29.750Z] [error] Found nothing", "error"),
            (
                'INFO:     127.0.0.1:59156 - "POST /v1/gaia/query HTTP/1.1" 200 OK',
                "info",
            ),
            ("Traceback (most recent call last):", None),
        ],
    )
    def test_level_is_read_from_each_format(self, line, severity):
        assert reader.parse_line(line).severity == severity

    def test_colour_codes_are_stripped(self):
        line = reader.parse_line("[t] | \x1b[37mINFO\x1b[0m | gaia | x | hi")
        assert "\x1b" not in line.text


class TestRedactLines:
    def test_redacts_secret_lines_and_leaves_the_rest_byte_for_byte(self):
        data = b"".join(
            [
                b"plain line\n",
                b"Authorization: Bearer abcdefgh1234\n",
                b"n_tokens = 512, token: 1 '<eos>'\n",
                b"ok token=zzz999 tail\n",
                b"\xff\xfe raw bytes stay\n",
                b"key " + SECRET.encode() + b"\n",
            ]
        )
        lines = reader.redact_lines(data, [SECRET]).split(b"\n")
        assert lines[0] == b"plain line"
        assert lines[1] == b"Authorization: [redacted]"
        assert lines[2] == b"n_tokens = 512, token: 1 '<eos>'"
        assert lines[3] == b"ok token=[redacted] tail"
        assert lines[4] == b"\xff\xfe raw bytes stay"
        assert SECRET.encode() not in b"\n".join(lines)


class TestDiagnostics:
    def test_gaia_mode_bundles_the_file_not_the_stream(self):
        from gaia.cli import _diag_lemonade_server_log

        assert _diag_lemonade_server_log() is None

    def test_users_server_log_is_bundled(self, monkeypatch):
        from gaia.cli import _diag_lemonade_server_log

        monkeypatch.setenv("LEMONADE_BASE_URL", "http://localhost:13305")

        async def fake(**_):
            r = reader.LogRead(
                owner="user", base_url="u", source="stream", available=True
            )
            r.lines = [reader.LogLine("a"), reader.LogLine("b")]
            return r

        monkeypatch.setattr(logs, "read_lemonade_log", fake)
        assert _diag_lemonade_server_log() == "a\nb\n"

    def test_unreadable_users_log_says_why(self, monkeypatch):
        from gaia.cli import _diag_lemonade_server_log

        monkeypatch.setenv("LEMONADE_BASE_URL", "http://localhost:13305")

        async def fake(**_):
            return reader.LogRead(owner="user", base_url="u", reason="not_running")

        monkeypatch.setattr(logs, "read_lemonade_log", fake)
        assert "not_running" in _diag_lemonade_server_log()
