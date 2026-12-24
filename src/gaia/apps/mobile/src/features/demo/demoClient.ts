// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaClient, RequestOptions, SetupCheck, SystemStatus } from '@/api/client.types';
import { GaiaError } from '@/api/errors';

const needsPc = () => new GaiaError('mobileApp.noPc.needs');

/** The client's streams; everything else on it answers with a promise. */
export const STREAM_METHODS = ['watchArtifact', 'sendMessage', 'attachToRun', 'watchSessionEvents', 'streamMemoryDiscovery', 'streamMemoryInference'] as const satisfies readonly (keyof GaiaClient)[];

const READY: SetupCheck = { ready: true, steps: [] };

const STATUS: SystemStatus = {
    lemonade_running: true,
    model_loaded: null,
    embedding_model_loaded: false,
    disk_space_gb: 0,
    memory_available_gb: null,
    initialized: true,
    version: '',
    lemonade_version: null,
    model_size_gb: null,
    model_device: null,
    model_context_size: null,
    model_labels: null,
    gpu_name: null,
    gpu_vram_gb: null,
    tokens_per_second: null,
    time_to_first_token: null,
    processor_name: null,
    context_size_sufficient: true,
    model_downloaded: null,
    default_model_name: null,
    default_model_size_gb: null,
    lemonade_url: null,
    expected_model_loaded: true,
    download_progress: null,
    init_state: 'ready',
    active_profile: '',
};

/** Open until the app lets go, as the PC's own event stream is. */
async function* quiet({ signal }: RequestOptions = {}): AsyncGenerator<never> {
    await new Promise<void>((resolve) => {
        if (signal?.aborted) resolve();
        else signal?.addEventListener('abort', () => resolve(), { once: true });
    });
}

function scripted(): Partial<GaiaClient> {
    return {
        checkSetup: async () => READY,
        getSystemStatus: async () => STATUS,
        listSessions: async () => ({ sessions: [], total: 0 }),
        getActiveRuns: async () => ({ session_ids: [], queued: [], awaiting_user: {} }),
        watchSessionEvents: (options) => quiet(options),
    };
}

async function* refusedStream(): AsyncGenerator<never> {
    throw needsPc();
}

/**
 * The client behind the demo: sample data in memory, and no way to a network or a PC.
 * A method it has no sample for says that it needs the PC, so a new one never hangs or crashes a screen.
 */
export function createDemoClient(): GaiaClient {
    const streams: ReadonlySet<string> = new Set(STREAM_METHODS);
    return new Proxy(scripted() as GaiaClient, {
        get(target, name, receiver) {
            // `then` stays undefined, or awaiting the client would call it.
            if (typeof name === 'symbol' || name === 'then' || name === 'toJSON' || name in target) return Reflect.get(target, name, receiver) as unknown;
            return streams.has(name) ? refusedStream : async () => Promise.reject(needsPc());
        },
    });
}
