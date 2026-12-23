// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { GaiaClient } from '@/api';
import { fetchStatus } from '@/data/queries';
import { createStatusHealth } from '@/data/statusHealth';
import { useConnectionStore } from '@/state/connection';

import { clearPcLastReached, LAST_REACHED_WRITE_MS, markPcReached, readLastReached, resetLastReachedThrottle } from './pcLastReached';

const flush = () => new Promise((r) => setTimeout(r, 30));
const clientWith = (getSystemStatus: jest.Mock) => ({ getSystemStatus }) as unknown as GaiaClient;

describe('pcLastReached', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        resetLastReachedThrottle();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://192.168.1.20:4243', pcId: 'mine' });
    });

    it('is set by a successful status check and not by a failed one', async () => {
        const ok = jest.fn(async () => ({}));
        await fetchStatus(clientWith(ok), new AbortController().signal, createStatusHealth());
        await flush();
        expect(Object.keys(await readLastReached())).toEqual(['mine']);

        await AsyncStorage.clear();
        resetLastReachedThrottle();
        const bad = jest.fn(async () => { throw new Error('down'); });
        await expect(fetchStatus(clientWith(bad), new AbortController().signal, createStatusHealth())).rejects.toThrow('down');
        await flush();
        expect(await readLastReached()).toEqual({});
    });

    it('writes at most once a minute per PC', async () => {
        const t0 = Date.parse('2026-12-22T12:00:00Z');
        markPcReached('a', t0);
        await flush();
        markPcReached('a', t0 + 5_000);
        await flush();
        expect((await readLastReached()).a).toBe(new Date(t0).toISOString());
        markPcReached('a', t0 + LAST_REACHED_WRITE_MS);
        await flush();
        expect((await readLastReached()).a).toBe(new Date(t0 + LAST_REACHED_WRITE_MS).toISOString());
    });

    it('is removed when the PC is forgotten', async () => {
        markPcReached('a');
        markPcReached('b');
        await flush();
        await clearPcLastReached('a');
        expect(Object.keys(await readLastReached())).toEqual(['b']);
    });

    it('is never part of a request body', async () => {
        const getSystemStatus = jest.fn(async (..._args: unknown[]) => ({}));
        await fetchStatus(clientWith(getSystemStatus), new AbortController().signal, createStatusHealth());
        expect(JSON.stringify(getSystemStatus.mock.calls)).not.toMatch(/reach/i);
    });
});
