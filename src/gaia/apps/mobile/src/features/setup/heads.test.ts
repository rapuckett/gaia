// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SetupCatalogEntry, SetupRunStatus } from '@webui/types';
import { testHeading } from '@webui/components/setup/testHeading.core';

import { checkHead, downloadHead, isBlocked, planHead, READY_HEAD, testHead } from './heads';

const chat = { id: 'm', name: 'Qwen', fits: true } as SetupCatalogEntry;
const plan = { chat, chatChosen: false, blocked: false, diskShort: false, short: false, remote: false };

describe('checkHead', () => {
    it('reads while checking, waits when done and is happy when the PC can run GAIA', () => {
        const base = { serverRun: null, failed: false, lede: null };
        expect(checkHead({ ...base, checksDone: false, canRun: false })).toMatchObject({ title: 'setup.check.heading', eyes: { phase: 'read' } });
        expect(checkHead({ ...base, checksDone: true, canRun: false })).toMatchObject({ title: 'setup.check.headingDone', eyes: { phase: 'wait' } });
        expect(checkHead({ ...base, checksDone: true, canRun: true })).toMatchObject({ title: 'setup.check.headingGood', eyes: { mood: 'happy' } });
    });

    it('names the server problem and looks worried on a failure', () => {
        const run = (r: Partial<SetupRunStatus>) => ({ serverRun: r as SetupRunStatus, failed: true, checksDone: false, canRun: false, lede: null });
        expect(checkHead(run({ state: 'cancelled' }))).toMatchObject({ title: 'setup.check.headingStopped', eyes: { mood: 'worried' } });
        expect(checkHead(run({ state: 'failed', problem: { kind: 'server_too_old' } as never })).title).toBe('setup.check.headingTooOld');
        expect(checkHead(run({ state: 'failed', problem: { kind: 'unreachable' } as never })).title).toBe('setup.check.headingNoAnswer');
        expect(checkHead(run({ state: 'failed' })).title).toBe('setup.check.headingNoServer');
    });
});

describe('planHead', () => {
    it('names the best match, or the one the user picked', () => {
        expect(planHead(plan)).toMatchObject({ title: 'setup.plan.titleBest', params: { name: 'Qwen' }, lede: 'setup.plan.lede', eyes: { mood: 'happy' } });
        expect(planHead({ ...plan, chatChosen: true })).toMatchObject({ title: 'setup.plan.titleYours', lede: 'setup.plan.ledeChange' });
        expect(planHead({ ...plan, remote: true }).lede).toBe('setup.plan.ledeRemote');
    });

    it('falls back to the plain title when the model will not fit, and waits', () => {
        expect(planHead({ ...plan, chat: { ...chat, fits: false } })).toMatchObject({ title: 'setup.plan.title', eyes: { phase: 'wait' } });
        expect(planHead({ ...plan, short: true })).toMatchObject({ eyes: { phase: 'wait' } });
    });

    it('is worried when blocked, with the low-disk title when the disk is the cause', () => {
        expect(planHead({ ...plan, blocked: true })).toMatchObject({ title: 'setup.plan.title', eyes: { mood: 'worried' } });
        expect(planHead({ ...plan, blocked: true, diskShort: true }).title).toBe('setup.confirm.lowDiskTitle');
    });
});

describe('isBlocked', () => {
    const report = { compatible: false, blockers: ['x'], disk_short: { model: 'big' } } as never;
    it('does not block a model other than the one the disk is short for', () => {
        expect(isBlocked(report, 'big')).toBe(true);
        expect(isBlocked(report, 'small')).toBe(false);
        expect(isBlocked({ compatible: true, blockers: [] } as never, 'big')).toBe(false);
    });
});

describe('downloadHead', () => {
    it('uses the your-PC close note while moving, and the kept line otherwise', () => {
        expect(downloadHead({ stopped: false, active: true, failed: false })).toMatchObject({ title: 'setup.download.title', lede: 'setup.download.closeUnknown', eyes: { phase: 'tool' } });
        expect(downloadHead({ stopped: false, active: false, failed: false })).toMatchObject({ lede: 'setup.download.ledeKept', eyes: { phase: 'wait' } });
    });

    it('says it stopped, worried only when it failed', () => {
        expect(downloadHead({ stopped: true, active: false, failed: true })).toMatchObject({ title: 'setup.download.titleStopped', eyes: { mood: 'worried' } });
        expect(downloadHead({ stopped: true, active: false, failed: false }).eyes).toEqual({ phase: 'wait' });
    });
});

describe('testHead and READY_HEAD', () => {
    const run = (state: SetupRunStatus['state']) => ({ state, tests: [] }) as unknown as SetupRunStatus;
    it('thinks while testing, waits when cancelled, worries on a failure', () => {
        expect(testHead(null, null)).toMatchObject({ title: 'setup.test.title', eyes: { phase: 'think' } });
        expect(testHead(run('verifying'), testHeading(run('verifying'), []))).toMatchObject({ title: 'setup.test.title', eyes: { phase: 'think' } });
        expect(testHead(run('cancelled'), testHeading(run('cancelled'), []))).toMatchObject({ title: 'setup.test.titleStopped', eyes: { phase: 'wait' } });
        expect(testHead(run('failed'), testHeading(run('failed'), []))).toMatchObject({ title: 'setup.test.titleFailed', eyes: { mood: 'worried' } });
    });

    it('greets on Ready', () => {
        expect(READY_HEAD).toMatchObject({ title: 'setup.ready.heading', lede: 'setup.ready.lede', eyes: { mood: 'greet' } });
    });
});
