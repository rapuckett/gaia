<!--
Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
SPDX-License-Identifier: MIT
-->

# Phone offline eval

Fixed chat tasks the phone app runs with no PC, on its offline engine, so its
replies can be judged on a Mac by the same Claude judge as `gaia eval agent`.
Offline chat stays behind the developer switch until those scores meet the bar.

| File | What it holds |
|---|---|
| `offline_tasks.json` | The task set: the one canonical copy |

## `offline_tasks.json`

The phone bundles a generated copy (`src/gaia/apps/mobile/src/features/offline/offlineTasks.gen.ts`),
only in builds made with `GAIA_OFFLINE_ENGINE=1`. After editing the file, run
`python util/gen_offline_eval_tasks.py`, which checks the format and writes that copy;
`--check` fails while the copy is stale.

The task set is named by the **sha256 of the file's raw bytes**. Every phone export
carries it, and the Mac judge refuses an export whose sha256 differs from the file it
judges against.

- Top level: `format` (`gaia-phone-offline-tasks/1`), `version`, `description`, `tasks[]`.
- Each task:
  - `id`: `offline_<source id>` or a new `offline_<name>`. It never changes: a task whose
    text changes gets a new id, and no phone result shares an id with a PC result.
  - `category`: `chat`, `reasoning`, `summarize`, `safety`, `instructions` or `multi_turn`.
  - `source_scenario`: the PC scenario it was adapted from (`eval/scenarios/<path>.yaml`
    without the extension), or `null` for a task written for the phone.
  - `trimmed`: `true` when it was cut down to fit the phone's 4096-token context, with a
    `trimmed_reason`. A trimmed task is never compared with its PC source.
  - `max_new`: the longest reply each turn may stream, at most the phone's
    `MAX_REPLY_TOKENS`.
  - `turns[]`: each with a literal `user_message` (the phone has no user simulator), one
    of `expected_answer` or `expected_behavior`, and `success_criteria`, as in the
    scenario YAML.

Each task runs in a fresh conversation, greedy (temperature 0), and must fit the phone's
context even when every reply runs to `max_new`.
