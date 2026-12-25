// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaClient, RequestOptions, SetupCheck } from '@/api/client.types';
import { deviceLocaleCode, translator } from '@/i18n/useT';
import { useDemoStore } from '@/state/demo';
import { useLocaleStore } from '@/state/locale';

import { DEMO_PACE, DemoChats, type Pace } from './demoChats';
import { DemoFiles } from './demoFiles';
import { DemoMemory } from './demoMemory';
import { DemoPc } from './demoPc';
import { DemoSchedules } from './demoSchedules';
import { DemoUsage } from './demoUsage';
import { refusal } from './refusal';
import { sampleText } from './sample';

/** The client's streams; everything else on it answers with a promise. */
export const STREAM_METHODS = ['watchArtifact', 'sendMessage', 'attachToRun', 'watchSessionEvents', 'streamMemoryDiscovery', 'streamMemoryInference'] as const satisfies readonly (keyof GaiaClient)[];

const READY: SetupCheck = { ready: true, steps: [] };

/** Open until the app lets go, as the PC's own event stream is. */
async function* quiet({ signal }: RequestOptions = {}): AsyncGenerator<never> {
    await new Promise<void>((resolve) => {
        if (signal?.aborted) resolve();
        else signal?.addEventListener('abort', () => resolve(), { once: true });
    });
}

const localeNow = () => useLocaleStore.getState().locale ?? deviceLocaleCode();

function scripted(pace: Pace): Partial<GaiaClient> {
    const now = Date.now();
    const files = new DemoFiles(now);
    // The samples keep the language the demo started in; what GAIA says next follows the app's.
    const text = sampleText(localeNow());
    const chats = new DemoChats({ text, files, translate: () => translator(localeNow()), pace, now });
    return {
        ...files.methods(),
        ...chats.methods(),
        ...new DemoSchedules(text, now).methods(),
        ...new DemoMemory(text, now).methods(),
        ...new DemoPc().methods(),
        ...new DemoUsage(() => chats.answers()).methods(),
        checkSetup: async () => READY,
        watchSessionEvents: (options) => quiet(options),
    };
}

/** What adds, changes or removes something, told from the method's name. */
const CHANGES = /^(add|attach(?!ToRun)|choose|clear|create|delete|detach|edit|remove|reset|revoke|save|select|send|set|toggle|update|upload)[A-Z]/;

const noteChange = () => useDemoStore.setState({ changed: true });

async function* refusedStream(name: string): AsyncGenerator<never> {
    throw refusal(name);
}

/**
 * The client behind the demo: sample data in memory, and no way to a network or a PC.
 * A method it has no sample for says that it needs the PC, so a new one never hangs or crashes a screen.
 */
export function createDemoClient(pace: Pace = DEMO_PACE): GaiaClient {
    const streams: ReadonlySet<string> = new Set(STREAM_METHODS);
    return new Proxy(scripted(pace) as GaiaClient, {
        get(target, name, receiver) {
            // `then` stays undefined, or awaiting the client would call it.
            if (typeof name === 'symbol' || name === 'then' || name === 'toJSON' || name in target) {
                const found = Reflect.get(target, name, receiver) as unknown;
                if (typeof found !== 'function' || !CHANGES.test(String(name))) return found;
                return (...args: unknown[]) => {
                    const answer = found.apply(target, args) as unknown;
                    if (answer instanceof Promise) answer.then(noteChange, () => undefined);
                    else noteChange();
                    return answer;
                };
            }
            return streams.has(name) ? () => refusedStream(name) : async () => Promise.reject(refusal(name));
        },
    });
}
