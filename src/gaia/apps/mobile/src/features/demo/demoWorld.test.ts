// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { WHEN_PRESETS } from '@webui/utils/scheduleForm.core';

import { breadcrumbs } from '@/features/files/fileBrowserModel';
import { useLocaleStore } from '@/state/locale';

import { createDemoClient } from './demoClient';
import { DemoRefusal } from './refusal';
import { nextRun, readWhen } from './demoSchedules';
import { SAMPLE_TEXTS } from './sample';
import { DOCUMENTS, GARDEN_FOLDER } from './sample/files';

const text = SAMPLE_TEXTS.en!;
const demo = () => createDemoClient({ step: 0, word: 0 });

beforeEach(() => useLocaleStore.setState({ locale: 'en' }));

describe('schedules in the demo', () => {
    it('has two, each with a real next time and no run', async () => {
        const { schedules } = await demo().listSchedules();
        expect(schedules.map((s) => s.name)).toEqual([text.morning.name, text.review.name]);
        for (const s of schedules) {
            expect(Date.parse(s.next_run_at!)).toBeGreaterThan(Date.now());
            expect(s).toMatchObject({ run_count: 0, last_run_at: null, status: 'active' });
        }
        expect(new Date(schedules[0]!.next_run_at!).getHours()).toBe(8);
        const review = new Date(schedules[1]!.next_run_at!);
        expect([review.getDay(), review.getHours(), review.getMinutes()]).toEqual([5, 16, 0]);
    });

    it('adds, pauses, edits and deletes', async () => {
        const client = demo();
        await client.createSchedule({ name: 'Water', interval: 'weekdays at 9am', prompt: 'Remind me.', timezone: undefined });
        await expect(client.createSchedule({ name: 'Water', interval: 'daily', prompt: 'x', timezone: undefined })).rejects.toMatchObject({ status: 409 });
        expect((await client.updateScheduleStatus('Water', 'paused')).status).toBe('paused');
        expect(await client.editSchedule('Water', { interval: 'every 2 hours', prompt: 'Now.', timezone: undefined })).toMatchObject({ interval_seconds: 7200, prompt: 'Now.' });
        await client.deleteSchedule('Water');
        expect((await client.listSchedules()).total).toBe(2);
        await expect(client.runSchedule(text.morning.name)).rejects.toBeInstanceOf(DemoRefusal);
    });

    it('reads every quick pick, and refuses what it does not know', () => {
        for (const { value } of WHEN_PRESETS) expect(readWhen(value)).not.toBeNull();
        expect(readWhen('every monday at 3:30 pm')).toEqual({ seconds: 604800, parts: expect.objectContaining({ kind: 'days', days: [0], time: '15:30' }) });
        for (const bad of ['', 'tomorrow', 'daily at 9', 'daily at 25:00', 'every 0 hours', 'soon at 9am']) expect(readWhen(bad)).toBeNull();
    });

    it('puts the next run on the right day', () => {
        const friday = new Date(2026, 11, 25, 10, 0).getTime();
        const at = (input: string) => new Date(nextRun(readWhen(input)!, friday));
        expect(at('daily at 8am')).toEqual(new Date(2026, 11, 26, 8, 0));
        expect(at('daily at 11am')).toEqual(new Date(2026, 11, 25, 11, 0));
        expect(at('weekdays at 9am')).toEqual(new Date(2026, 11, 28, 9, 0));
        expect(at('every 7 days').getTime()).toBe(friday + 7 * 86_400_000);
    });
});

describe('usage in the demo', () => {
    it('counts the sample chats on the days they were, on the PC and at no cost', async () => {
        const report = await demo().getUsage(7);
        const chats = (await demo().listSessions()).sessions.length;
        expect(report.totals.local.answers).toBe(chats);
        expect(report.by_day).toHaveLength(7);
        expect(report.by_day.reduce((sum, d) => sum + d.local.tokens_out, 0)).toBe(report.totals.local.tokens_out);
        expect(report.by_day[5]!.local.answers).toBeGreaterThanOrEqual(3);
        expect(report.totals.cloud).toMatchObject({ answers: 0, usd: 0, unpriced: 0 });
        expect(report.models).toEqual([expect.objectContaining({ local: true, answers: chats, usd: null })]);
        expect(report.rate_cards).toEqual([]);
    });

    it('is cleared for this demo only', async () => {
        const client = demo();
        const { cleared } = await client.clearUsage();
        expect(cleared).toBeGreaterThan(0);
        expect(await client.getUsage(30)).toMatchObject({ totals: { local: { answers: 0 } }, models: [], speed_by_day: [] });
        expect((await demo().getUsage(30)).totals.local.answers).toBe(cleared);
    });
});

describe('memory in the demo', () => {
    it('views, adds, changes and forgets, for this demo only', async () => {
        const client = demo();
        const start = (await client.listMemoryKnowledge({})).total!;
        expect(start).toBe(text.memories.length);
        const { knowledge_id } = await client.addMemoryKnowledge({ content: 'Likes tea' });
        await client.updateMemoryKnowledge(knowledge_id, { content: 'Likes green tea' });
        expect((await client.listMemoryKnowledge({ search: 'green' })).items.map((i) => i.id)).toEqual([knowledge_id]);
        await client.deleteMemoryKnowledge(knowledge_id);
        await expect(client.deleteMemoryKnowledge(knowledge_id)).rejects.toMatchObject({ status: 404 });
        expect((await client.getMemoryStats()).knowledge.total).toBe(start);
        await client.clearAllMemory();
        expect((await client.listMemoryKnowledge({})).total).toBe(0);
        expect((await demo().listMemoryKnowledge({})).total).toBe(start);
    });
});

describe('files in the demo', () => {
    it('browses, finds and indexes the sample files, and nothing else', async () => {
        const client = demo();
        const top = await client.browseFiles(null, undefined);
        expect(top.current_path).toBe(DOCUMENTS);
        expect(top.entries.map((e) => e.name)).toEqual(expect.arrayContaining(['Garden', 'Maple-Street-lease.pdf', 'tools.txt']));
        expect((await client.browseFiles(null, GARDEN_FOLDER)).parent_path).toBe(DOCUMENTS);
        const reached = await Promise.all(breadcrumbs(GARDEN_FOLDER).map((crumb) => client.browseFiles(null, crumb.path)));
        expect(reached.map((r) => r.current_path)).toEqual(['~', DOCUMENTS, GARDEN_FOLDER]);
        await expect(client.browseFiles(null, '/etc')).rejects.toMatchObject({ status: 404 });
        expect((await client.searchFiles('demo-garden', 'lease', '.pdf', 10)).total).toBe(2);
        await client.uploadDocumentByPath(`${DOCUMENTS}/tools.txt`, 'demo-garden');
        expect((await client.listDocuments()).total).toBe(3);
        await client.deleteDocument('maple-street-lease');
        expect((await client.listDocuments()).total).toBe(2);
        await expect(client.uploadDocumentByPath('/etc/hosts', 'demo-garden')).rejects.toMatchObject({ status: 404 });
    });
});

describe('settings in the demo', () => {
    it('keeps what is changed, and leaves the rest to a PC', async () => {
        const client = demo();
        await client.setNetworkPolicy('local_ai_only');
        expect((await client.getSettings()).network_policy).toBe('local_ai_only');
        expect((await client.selectModel('Gemma-4-E4B-it-GGUF')).display_name).toBe('Gemma 4 E4B');
        expect((await client.getRunModes()).modes[0]!.chat.customized).toBe(true);
        await client.setInternet('demo-garden', false);
        expect((await client.getEnvironment('demo-garden')).internet).toBe(false);
        expect((await client.getEnvironment('demo-lease')).internet).toBe(true);
        expect((await client.updateHarness({ mode: 'light', overrides: {} })).parts.memory).toBe(false);
        for (const call of [() => client.connectProvider('fireworks', { apiKey: 'x' }), () => client.downloadModel('Qwen3.5-4B-GGUF'), () => client.sendTestPush(), () => client.testConnector('google')])
            await expect(call()).rejects.toBeInstanceOf(DemoRefusal);
    });

    it('offers no paid provider or connector as set up', async () => {
        const client = demo();
        expect((await client.listProviderSummaries()).providers.filter((p) => p.remote && p.configured)).toEqual([]);
        expect((await client.listConnectors()).connectors.every((c) => 'configured' in c && !c.configured)).toBe(true);
    });
});
