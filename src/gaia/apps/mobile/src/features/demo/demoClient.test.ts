// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { LOCALES, translateBare } from '@webui/i18n/registry';

import type { GaiaClient, StreamEvent } from '@/api/client.types';
import { useLocaleStore } from '@/state/locale';

import { createDemoClient } from './demoClient';
import { GARDEN_CHAT, NOTES_CHAT, SAMPLE_TEXTS, type SampleText } from './sample';
import { CHECKLIST_FILE, LEASES, NOTES_FILE, pdfBytes, TRAIL_FILES } from './sample/files';
import { sampleAsked } from './scripts';

const text = SAMPLE_TEXTS.en!;
const demo = () => createDemoClient({ step: 0, word: 0 });

/** Reads a turn to its end, answering the approval it stops at. */
async function ask(client: GaiaClient, chat: string, message: string, answer?: (request: StreamEvent) => unknown): Promise<StreamEvent[]> {
    const seen: StreamEvent[] = [];
    for await (const event of client.sendMessage(chat, message)) {
        seen.push(event);
        if (event.type === 'permission_request') await answer?.(event);
    }
    return seen;
}

const said = (events: StreamEvent[]) => events.filter((e) => e.type === 'chunk').map((e) => e.content).join('');
const allow = (client: GaiaClient, chat: string, extra = {}) => (e: StreamEvent) => client.confirmTool({ session_id: chat, confirm_id: e.confirm_id, approved: true, ...extra });

beforeEach(() => useLocaleStore.setState({ locale: 'en' }));

describe('the sample chats', () => {
    it('lists eight, newest first, opening with the garden plan', async () => {
        const { sessions } = await demo().listSessions();
        expect(sessions).toHaveLength(8);
        expect(sessions[0]).toMatchObject({ id: GARDEN_CHAT, title: 'Garden cleanup plan', message_count: 2 });
        expect(sessions.at(-1)!.title).toBe('Bike tune-up');
    });

    it('finds, renames, pins and deletes, for this demo only', async () => {
        const client = demo();
        expect((await client.searchSessions('compost', false)).results.map((r) => r.session_id)).toEqual([GARDEN_CHAT]);
        await client.updateSession(GARDEN_CHAT, { title: 'Yard' });
        expect((await client.setSessionPinned(GARDEN_CHAT, true)).title).toBe('Yard');
        await client.deleteSession(GARDEN_CHAT);
        expect((await client.listSessions()).total).toBe(7);
        await expect(client.getMessages(GARDEN_CHAT)).rejects.toMatchObject({ status: 404 });
        expect((await demo().listSessions()).total).toBe(8);
    });

    it('shows the steps behind the lease and trail answers', async () => {
        const client = demo();
        const lease = (await client.getMessages('demo-lease')).messages[1]!;
        expect(lease.agentSteps).toMatchObject([{ type: 'tool', tool: 'query_documents', success: true, active: false }]);
        expect(lease.agentSteps![0]!.retrievalChunks).toHaveLength(2);
        const trail = (await client.getMessages('demo-trail')).messages[1]!;
        expect(trail.agentSteps!.map((s) => s.type)).toEqual(['plan', 'tool', 'tool', 'tool', 'tool']);
    });
});

describe('asking in the demo', () => {
    it('answers a sample question, then saves both sides', async () => {
        const client = demo();
        const chat = await client.createSession({});
        const events = await ask(client, chat.id, text.lease.ask);
        expect(said(events)).toBe(text.lease.answer);
        const { messages } = await client.getMessages(chat.id);
        expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
        expect(events.at(-1)).toMatchObject({ type: 'done', message_id: messages[1]!.id });
        expect(await client.getSession(chat.id)).toMatchObject({ title: text.lease.title, document_ids: LEASES.map((l) => l.id) });
    });

    it('says anything else needs the PC', async () => {
        const client = demo();
        const events = await ask(client, GARDEN_CHAT, 'What is the capital of France?');
        expect(said(events)).toBe('This is a demo, so I can only give sample answers. Pair your PC to ask GAIA anything.');
        expect(await client.getActiveRuns()).toMatchObject({ session_ids: [] });
    });

    it('asks before saving, saves into the demo when allowed, and says it is only there', async () => {
        const client = demo();
        const events = await ask(client, GARDEN_CHAT, text.saveChecklist, async (e) => {
            await expect(client.readArtifact(GARDEN_CHAT, CHECKLIST_FILE)).rejects.toMatchObject({ status: 404 });
            await allow(client, GARDEN_CHAT)(e);
        });
        expect(events.find((e) => e.type === 'permission_request')).toMatchObject({ tool: 'write_file', timeout_seconds: 600, args: { file_path: CHECKLIST_FILE } });
        expect(said(events)).toBe('Done, in the demo only: garden-cleanup-checklist.md is in the sample files now. With your PC paired, GAIA would save it in ~/Documents/Garden on your PC.');
        const reply = (await client.getMessages(GARDEN_CHAT)).messages.at(-1)!;
        expect(reply.agentSteps!.at(-1)).toMatchObject({ narration: 'Saved in the demo only', success: true });
        expect(reply.turnSummary!.files).toMatchObject([{ path: CHECKLIST_FILE }]);
        expect((await client.listArtifacts(GARDEN_CHAT)).items).toMatchObject([{ path: CHECKLIST_FILE, message_id: reply.id }]);
        expect((await client.readArtifact(GARDEN_CHAT, CHECKLIST_FILE)).content).toBe(text.checklistFile);
    });

    it('saves nothing when denied', async () => {
        const client = demo();
        const events = await ask(client, NOTES_CHAT, text.saveNotes, (e) => client.confirmTool({ session_id: NOTES_CHAT, confirm_id: e.confirm_id, approved: false }));
        expect(said(events)).toBe("Okay, I won't save it.");
        expect((await client.getMessages(NOTES_CHAT)).messages.at(-1)!.agentSteps!.at(-1)).toMatchObject({ declined: true });
        await expect(client.readArtifact(NOTES_CHAT, NOTES_FILE)).rejects.toMatchObject({ status: 404 });
    });

    it('stops asking after Always, in that chat or in every chat', async () => {
        const client = demo();
        const asked = jest.fn();
        await ask(client, NOTES_CHAT, text.saveNotes, allow(client, NOTES_CHAT, { always: true }));
        await ask(client, NOTES_CHAT, text.saveNotes, asked);
        expect(asked).not.toHaveBeenCalled();
        const other = await client.createSession({});
        await ask(client, other.id, text.saveNotes, allow(client, other.id, { always: true, everywhere: true }));
        await ask(client, 'demo-crew', text.crew.ask, asked);
        expect(asked).not.toHaveBeenCalled();
        expect((await client.listAllPermissions()).saved).toHaveLength(1);
    });

    it('refuses an answer to a request that is over', async () => {
        await expect(demo().confirmTool({ session_id: GARDEN_CHAT, confirm_id: 'x', approved: true })).rejects.toMatchObject({ status: 404 });
    });

    it('stops when told to, also at an approval', async () => {
        const client = demo();
        const events = await ask(client, GARDEN_CHAT, text.saveChecklist, () => client.cancelChat(GARDEN_CHAT));
        expect(events.at(-1)).toMatchObject({ type: 'done', cancelled: true });
        expect((await client.getMessages(GARDEN_CHAT)).messages.at(-1)).toMatchObject({ stopState: 'stopped' });
        await expect(client.cancelChat(GARDEN_CHAT)).rejects.toMatchObject({ status: 404 });
    });

    it('goes on while no screen follows it, and replays from the start', async () => {
        const client = demo();
        const view = new AbortController();
        for await (const event of client.sendMessage(GARDEN_CHAT, text.saveChecklist, { signal: view.signal })) if (event.type === 'permission_request') break;
        view.abort();
        const replay: StreamEvent[] = [];
        for await (const event of client.attachToRun(GARDEN_CHAT)) {
            replay.push(event);
            if (event.type === 'permission_request') await allow(client, GARDEN_CHAT)(event);
        }
        expect(replay[0]!.type).toBe('status');
        expect(replay.at(-1)!.type).toBe('done');
    });

    it('asks a question again in its place', async () => {
        const client = demo();
        const [first] = (await client.getMessages(GARDEN_CHAT)).messages;
        for await (const event of client.sendMessage(GARDEN_CHAT, text.garden.ask, { replaceFrom: first!.id })) void event;
        const { messages } = await client.getMessages(GARDEN_CHAT);
        expect(messages.map((m) => m.content)).toEqual([text.garden.ask, text.garden.answer]);
        expect(messages[0]!.id).not.toBe(first!.id);
    });
});

describe('the sample content', () => {
    const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(leaves) : []);

    it.each(LOCALES.map((l) => l.meta.code))('is complete in %s, and each question is known', (code) => {
        const own = SAMPLE_TEXTS[code] as SampleText;
        expect(leaves(own)).toHaveLength(leaves(text).length);
        for (const line of leaves(own)) expect(line.trim()).not.toBe('');
        for (const id of ['garden', 'lease', 'trail', 'crew', 'notes', 'deck', 'dinner', 'bike'] as const) expect(sampleAsked(own[id].ask)).toBe(id);
        expect(sampleAsked(own.saveChecklist)).toBe('saveChecklist');
        expect(sampleAsked(own.saveNotes)).toBe('saveNotes');
        expect(sampleAsked(translateBare(code, 'cards.try.recipePrompt'))).toBe('bread');
    });

    it('keeps the checklist to what the plan says', () => {
        const plan = text.garden.answer.toLowerCase();
        const items = text.checklistFile.match(/- \[ \] .+/g)!.map((l) => l.slice(6).toLowerCase());
        expect(items.length).toBeGreaterThan(10);
        for (const word of items.map((i) => i.split(' ').at(-1)!)) expect(plan).toContain(word);
    });

    it('plans the trail crew only from its four files', () => {
        const source = Object.values(TRAIL_FILES).join(' ').toLowerCase();
        for (const n of text.trail.answer.match(/\d+(:\d+)?/g)!) expect(source).toContain(n);
        for (const word of ['loppers', 'rakes', 'saws', 'gloves', 'north gate', 'extra water', 'dry']) {
            expect(source).toContain(word);
            expect(text.trail.answer.toLowerCase()).toContain(word);
        }
    });

    it('makes a PDF whose offsets hold', () => {
        const pdf = String.fromCharCode(...pdfBytes(LEASES[0].pages));
        expect(pdf.startsWith('%PDF-1.4')).toBe(true);
        expect(pdf).toContain('one cat is allowed');
        const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
        expect(pdf.slice(xref, xref + 4)).toBe('xref');
        [...pdf.matchAll(/^(\d{10}) 00000 n /gm)].forEach((m, i) => expect(pdf.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
    });
});
