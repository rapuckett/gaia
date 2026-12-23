// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey, Params } from '@webui/i18n/registry';
import type { PreflightReport, SetupCatalogEntry, SetupRunStatus } from '@webui/types';

import type { HeadEyes } from './SetupHead';

/** A setup screen's head: its title (with any parameters), the line under it, and what the eyes act out. */
export interface Head {
    title: MessageKey;
    params?: Params;
    lede?: MessageKey;
    eyes: HeadEyes;
}

/** The PC can't run GAIA; a bigger disk for another chat model doesn't count against the model picked. */
export function isBlocked(hardware: PreflightReport | null | undefined, chatId: string | null | undefined): boolean {
    if (!hardware || hardware.compatible || hardware.blockers.length === 0) return false;
    const shortFor = hardware.disk_short?.model;
    return !(shortFor && chatId && shortFor !== chatId);
}

/** Step 1: checking, then what was found; a failed server install names the problem. */
export function checkHead(i: {
    checksDone: boolean;
    canRun: boolean;
    serverRun: SetupRunStatus | null;
    failed: boolean;
    lede: MessageKey | null;
}): Head {
    const lede = i.lede ?? undefined;
    if (i.failed) {
        const title: MessageKey = i.serverRun?.state === 'cancelled' ? 'setup.check.headingStopped'
            : i.serverRun?.problem?.kind === 'server_too_old' ? 'setup.check.headingTooOld'
                : i.serverRun?.problem ? 'setup.check.headingNoAnswer' : 'setup.check.headingNoServer';
        return { title, lede, eyes: { mood: 'worried' } };
    }
    if (i.canRun) return { title: 'setup.check.headingGood', lede, eyes: { mood: 'happy' } };
    return { title: i.checksDone ? 'setup.check.headingDone' : 'setup.check.heading', lede, eyes: { phase: i.checksDone ? 'wait' : 'read' } };
}

/** Step 2: the best match by name; a blocked PC or a model that won't fit gets the plain title. */
export function planHead(i: {
    chat: SetupCatalogEntry | undefined;
    chatChosen: boolean;
    blocked: boolean;
    diskShort: boolean;
    /** The ticked downloads don't fit the disk. */
    short: boolean;
    remote: boolean;
}): Head {
    const wontFit = i.chat?.fits === false;
    const eyes: HeadEyes = i.blocked ? { mood: 'worried' } : i.short || wontFit ? { phase: 'wait' } : { mood: 'happy' };
    const lede: MessageKey = i.blocked || i.short || i.chatChosen || wontFit ? 'setup.plan.ledeChange'
        : i.remote ? 'setup.plan.ledeRemote' : 'setup.plan.lede';
    if (i.blocked && i.diskShort) return { title: 'setup.confirm.lowDiskTitle', lede, eyes };
    if (i.blocked || !i.chat || wontFit) return { title: 'setup.plan.title', lede, eyes };
    return { title: i.chatChosen ? 'setup.plan.titleYours' : 'setup.plan.titleBest', params: { name: i.chat.name }, lede, eyes };
}

/** What closing the app does to a download: on a phone it never stops the PC's. */
export const CLOSE_NOTE: MessageKey = 'setup.download.closeUnknown';

/** Step 3: bringing GAIA to the PC, or what stopped it. */
export function downloadHead(i: { stopped: boolean; active: boolean; failed: boolean }): Head {
    return {
        title: i.stopped ? 'setup.download.titleStopped' : 'setup.download.title',
        lede: i.active ? CLOSE_NOTE : 'setup.download.ledeKept',
        eyes: i.failed && !i.active ? { mood: 'worried' } : i.active ? { phase: 'tool' } : { phase: 'wait' },
    };
}

/** Step 4: trying everything, or the problem by name. */
export function testHead(run: SetupRunStatus | null, heading: { title: MessageKey; params?: Params; lede: MessageKey } | null): Head {
    if (!run || !heading) return { title: 'setup.test.title', lede: 'setup.test.lede', eyes: { phase: 'think' } };
    return {
        ...heading,
        eyes: run.state === 'failed' ? { mood: 'worried' } : run.state === 'cancelled' ? { phase: 'wait' } : { phase: 'think' },
    };
}

/** Step 5: hello. */
export const READY_HEAD: Head = { title: 'setup.ready.heading', lede: 'setup.ready.lede', eyes: { mood: 'greet' } };
