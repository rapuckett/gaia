// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The keys GAIA adds to a prompt's arguments for its own use: PROMPT_ONLY_ARGS in agents/base/tool_grants.py, held to it by a test. */
export const PROMPT_ONLY_ARGS: ReadonlySet<string> = new Set([
    '_risk_note',
    '_scratch_dir',
    '_exact_text',
    '_image_reader',
    '_resolved_file_path',
    '_needs_person',
    '_rerun_question',
    '_script',
    '_site',
]);
