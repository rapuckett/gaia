// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as bundled from './offlineTasks.gen';

/** One turn, sent to the model as written; the rest is for the Mac judge. */
export interface OfflineTaskTurn {
    user_message: string;
    expected_answer?: string;
    expected_behavior?: string;
    success_criteria: string;
}

export type OfflineTaskCategory = 'chat' | 'reasoning' | 'summarize' | 'safety' | 'instructions' | 'multi_turn';

/** A fixed chat task, run in a fresh conversation. Its id never changes; changed text gets a new id. */
export interface OfflineTask {
    id: string;
    category: OfflineTaskCategory;
    /** The PC scenario it was adapted from (eval/scenarios/<path>.yaml); null for a task written for the phone. */
    source_scenario: string | null;
    /** Cut down to fit the phone's context, so never compared with its PC source. */
    trimmed: boolean;
    trimmed_reason?: string;
    /** The longest reply each turn may stream. */
    max_new: number;
    turns: OfflineTaskTurn[];
}

/** eval/phone/offline_tasks.json, as eval/phone/README.md describes it. */
export interface OfflineTaskFile {
    format: string;
    version: number;
    description: string;
    tasks: OfflineTask[];
}

export interface OfflineTaskSet {
    version: number;
    /** The sha256 of the canonical file's raw bytes; exports name it and the judge checks it. */
    sha256: string;
    tasks: readonly OfflineTask[];
}

/**
 * The task set this build carries. A production build made without GAIA_OFFLINE_ENGINE=1 leaves it out (metro.config.js),
 * so asking for it there is a mistake to report, not a set to fake.
 */
export function offlineTaskSet(): OfflineTaskSet {
    const file = bundled.OFFLINE_TASK_FILE as OfflineTaskFile | undefined;
    const sha256 = bundled.OFFLINE_TASK_SET_SHA256 as string | undefined;
    if (!file || !sha256) {
        throw new Error('This build carries no offline eval tasks: only builds made with GAIA_OFFLINE_ENGINE=1 bundle them (metro.config.js).');
    }
    return { version: file.version, sha256, tasks: file.tasks };
}
