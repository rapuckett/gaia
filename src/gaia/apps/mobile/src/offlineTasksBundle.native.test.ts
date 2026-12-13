// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/* eslint-disable @typescript-eslint/no-require-imports */
import { resolve } from 'node:path';

const TASKS = resolve(__dirname, 'features/offline/offlineTasks.gen.ts');
const OTHER = resolve(__dirname, 'features/offline/engineConfig.ts');

type Resolution = { type: string; filePath?: string };
type ResolveRequest = (context: unknown, moduleName: string, platform: string | null) => Resolution;

/** metro.config.js's resolver under one build's environment, with Metro's own resolution stubbed to `filePath`. */
function resolveWith(env: { APP_ENV?: string; GAIA_OFFLINE_ENGINE?: string }, filePath: string): Resolution {
    const saved = { APP_ENV: process.env.APP_ENV, GAIA_OFFLINE_ENGINE: process.env.GAIA_OFFLINE_ENGINE };
    for (const name of ['APP_ENV', 'GAIA_OFFLINE_ENGINE'] as const) {
        if (env[name] === undefined) delete process.env[name];
        else process.env[name] = env[name];
    }
    try {
        let resolveRequest: ResolveRequest | undefined;
        jest.isolateModules(() => {
            resolveRequest = require('../metro.config.js').resolver.resolveRequest;
        });
        const context = { resolveRequest: () => ({ type: 'sourceFile', filePath }) };
        return resolveRequest!(context, './offlineTasks.gen', 'ios');
    } finally {
        for (const name of ['APP_ENV', 'GAIA_OFFLINE_ENGINE'] as const) {
            if (saved[name] === undefined) delete process.env[name];
            else process.env[name] = saved[name];
        }
    }
}

describe('the offline eval task set in a bundle', () => {
    it('ships in a production build made with GAIA_OFFLINE_ENGINE=1', () => {
        expect(resolveWith({ APP_ENV: 'production', GAIA_OFFLINE_ENGINE: '1' }, TASKS)).toEqual({ type: 'sourceFile', filePath: TASKS });
    });

    it('is left out of every other production build, and nothing else is', () => {
        for (const flag of [undefined, '', '0']) {
            expect(resolveWith({ APP_ENV: 'production', GAIA_OFFLINE_ENGINE: flag }, TASKS)).toEqual({ type: 'empty' });
        }
        expect(resolveWith({ APP_ENV: 'production' }, OTHER)).toEqual({ type: 'sourceFile', filePath: OTHER });
    });

    it('stays in development builds, for the dev gallery', () => {
        expect(resolveWith({ APP_ENV: 'development' }, TASKS)).toEqual({ type: 'sourceFile', filePath: TASKS });
    });
});
