// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatSize } from '@webui/components/setup/format';
import { keepTogether, type MessageKey } from '@webui/i18n/registry';
import type { AgentProblem, SetupCatalogEntry, SetupRunStatus, SetupTest } from '@webui/types';

import type { Translate } from '@/i18n/useT';

type Job = SetupTest['job'];

/** The real chat ran on gaiacpp, and that agent, not the model, failed it. */
export const onNative = (r: SetupTest) => r.job === 'agent' && r.agent === 'gaiacpp';

const JOB_ORDER: Job[] = ['server', 'chat', 'vision', 'embedding', 'speech', 'voice', 'image_creation', 'agent'];
const OPTIONAL_ROLES = ['speech', 'voice', 'image_creation'];

const WHY: Record<string, MessageKey> = {
    memory: 'setup.test.why.memory',
    memory_in_use: 'setup.test.why.memoryInUse',
    broken: 'setup.test.why.broken',
    stuck: 'setup.test.why.stuck',
    missing: 'setup.test.why.missing',
    agent: 'setup.test.why.agent',
    answer: 'setup.test.why.answer',
    window: 'setup.test.why.window',
    refused: 'setup.test.why.refused',
};

/** Narrower than the kind: the server, not the file, failed, so the remedy is memory. */
const CAUSE: Record<string, MessageKey> = {
    graphics_memory: 'setup.test.why.graphicsMemory',
    server_crashed: 'setup.test.why.serverCrashed',
};

/** The jobs this run should end up testing, so the bar has a true total: the server, each model's role, the assistant. */
export function expectedTests(run: SetupRunStatus): Job[] {
    const roles = new Set<string>((run.models ?? []).flatMap((m) => m.roles));
    return JOB_ORDER.filter(
        (job) => job === 'server' || job === 'agent' || (job === 'chat' ? !run.skip_chat_model : roles.has(job)),
    );
}

/** A failed test's plain reason, by what went wrong; anything else gets the general one. */
export function whyKey(row: SetupTest, canRedownload: boolean): MessageKey {
    if (row.kind === 'broken' && !canRedownload) return 'setup.test.why.brokenYours';
    return CAUSE[row.cause ?? ''] ?? WHY[row.kind ?? ''] ?? 'setup.test.why.other';
}

function agentWhyKey(kind: string | undefined): MessageKey {
    return kind === 'custom_build' ? 'setup.test.why.customBuild' : kind === 'no_release' ? 'setup.test.why.noRelease' : 'setup.test.why.hub';
}

export interface TestView {
    rows: SetupTest[];
    waiting: Job[];
    finished: number;
    total: number;
    percent: number;
    stopped: boolean;
    /** The assistant never installed (no download server, or no internet): its test can't run. */
    agentNotInstalled: boolean;
    /** Why the assistant never installed: no release carries it, a custom build has none, or the download failed. */
    agentWhy: MessageKey;
    /** The waiting job the run is starting right now. */
    startingJob: Job | undefined;
    /** The sentence under a stopped run. */
    lead: MessageKey | null;
    /** Only a model's own failure is helped by choosing another model; a missing assistant isn't one. */
    modelAtFault: boolean;
    /** Models whose file didn't load, when this PC's server is GAIA's to delete from. */
    broken: string[];
    /** The model passed its own tests and the chat failed on gaiacpp: test again, or on an older PC use the other agent. */
    nativeFailed: boolean;
    /** gaiacpp is missing or damaged: download it again, or on an older PC use Full-featured. */
    recovery: AgentProblem | null;
    /** The model server refused GAIA's key for a model setup needs: its admin key is asked for. */
    refused: boolean;
}

export function testView(run: SetupRunStatus, catalog: SetupCatalogEntry[], canRedownload: boolean): TestView {
    const rows = run.tests ?? [];
    const seen = new Set(rows.map((r) => r.job));
    const waiting = expectedTests(run).filter((job) => !seen.has(job));
    const finished = rows.filter((r) => r.state !== 'running').length;
    const total = Math.max(rows.length + waiting.length, 1);
    // Speech, voice and image creation are extras: a failure there doesn't stop GAIA being ready.
    const required = rows.filter(
        (r) => r.state === 'failed' && !catalog.find((e) => e.id === r.subject)?.roles.some((role) => OPTIONAL_ROLES.includes(role)),
    );
    const stopped = run.state === 'failed' || run.state === 'cancelled';
    const nativeFailed = stopped && run.state === 'failed' && required.some(onNative);
    const recovery = nativeFailed ? (required.find((r) => onNative(r) && r.agent_problem)?.agent_problem ?? null) : null;
    const lead: MessageKey | null = !stopped
        ? null
        : run.state === 'cancelled'
          ? 'setup.test.cancelled'
          : nativeFailed
            ? 'setup.test.failedNative'
            : required.some((r) => r.kind === 'memory_in_use')
              ? 'setup.test.failedMemoryInUse'
              : required.some((r) => r.cause && CAUSE[r.cause])
                ? 'setup.test.failedGraphicsMemory'
                : required.some((r) => r.kind === 'memory')
                ? 'setup.test.failedMemory'
                : 'setup.test.failedHelp';
    return {
        rows,
        waiting,
        finished,
        total,
        percent: Math.round((finished / total) * 100),
        stopped,
        agentNotInstalled: stopped && run.components?.agent === 'failed',
        agentWhy: agentWhyKey(run.component_kinds?.agent),
        startingJob: run.state === 'verifying' && !rows.some((r) => r.state === 'running') ? waiting[0] : undefined,
        lead,
        modelAtFault: required.some((r) => r.subject && r.kind !== 'missing' && !onNative(r)),
        nativeFailed,
        recovery,
        refused: stopped && required.some((r) => r.kind === 'refused'),
        broken: canRedownload
            ? [...new Set(required.filter((r) => r.kind === 'broken' && r.subject).map((r) => r.subject as string))]
            : [],
    };
}

/** What a repeat of the run fetches besides the models it needs anyway: the optional extras it had. */
export function rerunOptions(run: SetupRunStatus, catalog: SetupCatalogEntry[]): { keepTrying: false; extraModels: string[] } {
    const optional = new Set(catalog.filter((e) => e.support === null).map((e) => e.id));
    return { keepTrying: false, extraModels: (run.models ?? []).map((m) => m.id).filter((id) => optional.has(id)) };
}

/** The size carries its parentheses, as one unbreakable unit, so it never splits across lines in Arabic. */
export function redownloadBody(t: Translate, name: string, sizeGb: number | null): string {
    const size = sizeGb != null ? keepTogether(`(${formatSize(sizeGb)})`) : '';
    return t.compose((say) => say('mobileApp.setup.redownload.body', { name, size }));
}
