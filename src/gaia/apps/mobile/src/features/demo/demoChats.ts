// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { stripIsolates } from '@webui/i18n/registry';
import { foldText, splitMatch } from '@webui/utils/chatSearch';
import { documentName } from '@webui/utils/documentPath.core';
import { FLAGSHIP_AGENT_ID } from '@webui/utils/newTask';

import type { DefaultPermissionMode, GaiaClient, Message, PermissionMode, SavedGrant, Session, SessionPermissions, SessionSearchResult, StreamEvent } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { endRunningSteps, stepsFromEvents } from '@/features/chat/activity/stepsFromEvents';
import type { Translate } from '@/i18n/useT';

import type { DemoFiles } from './demoFiles';
import { LiveTurn } from './liveTurn';
import { GARDEN_CHAT, NOTES_CHAT, type SampleText } from './sample';
import { DOCUMENTS, LEASES } from './sample/files';
import { sampleAsked, scriptFor, writeStart, type ChatSample, type Script } from './scripts';

const MINUTE_MS = 60_000;
/** The PC's own limit on an unanswered approval. */
const APPROVAL_MS = 10 * MINUTE_MS;
const TITLE_CHARS = 60;

/** How long each step and word takes to appear; zero in tests. */
export interface Pace {
    step: number;
    word: number;
}

export const DEMO_PACE: Pace = { step: 450, word: 28 };

const yesterdayAt = (now: number, hour: number, minute: number): number => {
    const day = new Date(now);
    day.setDate(day.getDate() - 1);
    return day.setHours(hour, minute, 0, 0);
};

/** Newest last, so each chat's ids and times run the same way. */
const seeds = (now: number): { id: string; sample: ChatSample; at: number }[] => [
    { id: 'demo-bike', sample: 'bike', at: yesterdayAt(now, 12, 12) },
    { id: 'demo-dinner', sample: 'dinner', at: yesterdayAt(now, 16, 12) },
    { id: 'demo-deck', sample: 'deck', at: yesterdayAt(now, 18, 12) },
    { id: NOTES_CHAT, sample: 'notes', at: now - 25 * MINUTE_MS },
    { id: 'demo-lease', sample: 'lease', at: now - 12 * MINUTE_MS },
    { id: 'demo-crew', sample: 'crew', at: now - 6 * MINUTE_MS },
    { id: 'demo-trail', sample: 'trail', at: now - 4 * MINUTE_MS },
    { id: GARDEN_CHAT, sample: 'garden', at: now - 2 * MINUTE_MS },
];

/** Words with the space before them, so the pieces join back to the text. */
const words = (text: string) => text.match(/\s*\S+/g) ?? [];

const missing = (what: string) => new GaiaApiError(404, `${what} is no longer in the demo.`);

interface DemoChatsOptions {
    text: SampleText;
    files: DemoFiles;
    /** The language the app shows now; it can change while the demo runs. */
    translate: () => Translate;
    pace: Pace;
    now: number;
}

/** The sample chats, in memory: reading, changing and asking in them, with scripted answers. */
export class DemoChats {
    private sessions: Session[] = [];
    private readonly messages = new Map<string, Message[]>();
    private readonly turns = new Map<string, LiveTurn>();
    private readonly modes = new Map<string, PermissionMode>();
    private readonly grants = new Map<string, Set<string>>();
    private saved: SavedGrant[] = [];
    private defaultMode: DefaultPermissionMode = 'ask';
    private lastId = 0;

    constructor(private readonly options: DemoChatsOptions) {
        for (const seed of seeds(options.now)) this.seed(seed.id, seed.sample, seed.at);
    }

    private readonly say = (...args: Parameters<Translate['bare']>) => this.options.translate().bare(...args);

    private seed(id: string, sample: ChatSample, at: number): void {
        const { text, files } = this.options;
        const chat = text[sample];
        const script = scriptFor(sample, text, this.say);
        this.sessions.unshift(this.newSession(id, script.title, at, script.documents));
        this.save(id, 'user', chat.ask, at - 20_000);
        const steps = [...script.events];
        if (script.write) {
            const { path, content } = script.write;
            steps.push(...writeStart(path, content, this.say), this.savedResult());
        }
        const reply = this.saveReply(id, chat.answer, steps, script, at);
        if (script.write) files.claim(script.write.path, { sessionId: id, messageId: reply.id });
    }

    private newSession(id: string, title: string, at: number, documents: string[] = []): Session {
        const stamp = new Date(at).toISOString();
        return {
            id,
            title: stripIsolates(title),
            created_at: stamp,
            updated_at: stamp,
            model: '',
            system_prompt: null,
            message_count: 0,
            document_ids: documents,
            agent_type: FLAGSHIP_AGENT_ID,
            inference_remote: false,
        };
    }

    private find(id: string): Session {
        const session = this.sessions.find((s) => s.id === id);
        if (!session) throw missing('This chat');
        return session;
    }

    private patch(id: string, change: Partial<Session>): Session {
        const next = { ...this.find(id), ...change };
        this.sessions = this.sessions.map((s) => (s.id === id ? next : s));
        return { ...next };
    }

    private list(id: string): Message[] {
        return this.messages.get(id) ?? [];
    }

    /** Every answer so far, the samples' and the demo's own; Private chats aren't counted, as on a PC. */
    answers(): Message[] {
        return this.sessions.filter((s) => !s.private).flatMap((s) => this.list(s.id).filter((m) => m.role === 'assistant'));
    }

    private save(sessionId: string, role: Message['role'], content: string, at: number, extra: Partial<Message> = {}): Message {
        const message: Message = { id: ++this.lastId, session_id: sessionId, role, content, created_at: new Date(at).toISOString(), rag_sources: null, ...extra };
        const list = [...this.list(sessionId), message];
        this.messages.set(sessionId, list);
        this.patch(sessionId, { message_count: list.length, updated_at: message.created_at });
        return message;
    }

    private saveReply(sessionId: string, content: string, events: readonly StreamEvent[], script: Partial<Script>, at: number, extra: Partial<Message> = {}): Message {
        const { path } = script.write ?? {};
        const read = LEASES.filter((l) => script.documents?.includes(l.id));
        return this.save(sessionId, 'assistant', content, at, {
            agentSteps: endRunningSteps(stepsFromEvents(events, this.options.translate()), at),
            turnSummary: {
                cost: { kind: 'local' },
                files: path ? [{ name: documentName(path), path, openable: true }] : [],
                documents: read.map((l) => ({ name: l.name, path: `${DOCUMENTS}/${l.name}`, pages: [2], passages: 1 })),
            },
            ...extra,
        });
    }

    private savedResult(): StreamEvent {
        return { type: 'tool_result', tool: 'write_file', success: true, narration: this.say('mobileApp.demo.savedStep') };
    }

    private mode(sessionId: string): PermissionMode {
        return this.modes.get(sessionId) ?? this.defaultMode;
    }

    private permissions(sessionId: string): SessionPermissions {
        const mode = this.mode(sessionId);
        const view: SessionPermissions = { session_id: sessionId, mode, grants: [...(this.grants.get(sessionId) ?? [])].map((label) => ({ key: label, label })) };
        return mode === 'workspace' ? { ...view, workspace_folders: [DOCUMENTS], commands_ask: null } : view;
    }

    private isAllowed(sessionId: string, scope: string): boolean {
        return this.mode(sessionId) !== 'ask' || !!this.grants.get(sessionId)?.has(scope) || this.saved.some((g) => g.key === scope);
    }

    /** The real approval card for a file that only ever goes into this demo; returns what GAIA says after it. */
    private async writeFile(sessionId: string, turn: LiveTurn, { path, content }: NonNullable<Script['write']>): Promise<{ answer: string; wrote: boolean }> {
        const tool = 'write_file';
        const folder = path.slice(0, path.lastIndexOf('/'));
        const scope = `changes to files in ${folder}`;
        for (const event of writeStart(path, content, this.say)) turn.push(event);
        let approval: Awaited<ReturnType<LiveTurn['ask']>> = 'allowed';
        if (!this.isAllowed(sessionId, scope)) {
            const id = `demo-approval-${++this.lastId}`;
            const answered = turn.ask(id, APPROVAL_MS);
            turn.push({
                type: 'permission_request',
                confirm_id: id,
                tool,
                tool_label: this.say('tool.write_file.action'),
                args: { file_path: path, content },
                always_scope: scope,
                timeout_seconds: APPROVAL_MS / 1000,
                expires_at: (Date.now() + APPROVAL_MS) / 1000,
            });
            approval = await answered;
        }
        if (approval === 'stopped') return { answer: '', wrote: false };
        if (approval !== 'allowed') {
            turn.push({ type: 'tool_result', tool, success: false, status: 'denied', ...(approval === 'expired' ? { timed_out: true } : {}) });
            return { answer: this.say('mobileApp.demo.notSaved'), wrote: false };
        }
        this.options.files.write(path, content, { sessionId, messageId: null });
        turn.push(this.savedResult());
        // As the PC names it: a folder trail, never a path.
        const trail = folder.replace('~/', '').split('/').join(' › ');
        return { answer: this.say('mobileApp.demo.savedReply', { name: documentName(path), folder: trail }), wrote: true };
    }

    private async answer(sessionId: string, turn: LiveTurn, message: string, aside: Message[]): Promise<void> {
        const { text, files, pace } = this.options;
        const sample = sampleAsked(message);
        const script: Script = sample ? scriptFor(sample, text, this.say) : { title: '', events: [], answer: this.say('mobileApp.demo.onlySamples') };
        if (!this.find(sessionId).title) this.patch(sessionId, { title: stripIsolates(script.title || message.slice(0, TITLE_CHARS)) });
        if (script.documents) this.patch(sessionId, { document_ids: script.documents });
        turn.push({ type: 'status', status: 'working', message: this.say('activity.thinking') });
        await turn.pause(pace.step);
        for (const event of script.events) {
            if (turn.stopped) break;
            turn.push(event);
            await turn.pause(pace.step);
        }
        let answer = script.answer ?? '';
        let wrote = false;
        if (script.write && !turn.stopped) ({ answer, wrote } = await this.writeFile(sessionId, turn, script.write));
        let said = '';
        for (const word of words(answer)) {
            if (turn.stopped) break;
            said += word;
            turn.push({ type: 'chunk', content: word });
            await turn.pause(pace.word);
        }
        // The chat may have been deleted while its answer ran.
        if (!this.sessions.some((s) => s.id === sessionId)) {
            turn.close();
            return;
        }
        if (turn.stopped && !said && aside.length > 0) this.messages.set(sessionId, [...this.list(sessionId), ...aside].sort((a, b) => a.id - b.id));
        const reply = this.saveReply(sessionId, said, turn.events, wrote ? script : { ...script, write: undefined }, Date.now(), turn.stopped ? { stopState: 'stopped' } : {});
        if (wrote) files.claim(script.write!.path, { sessionId, messageId: reply.id });
        turn.push({ type: 'done', message_id: reply.id, content: said, ...(turn.stopped ? { cancelled: true } : {}), turn_summary: reply.turnSummary });
    }

    private start(sessionId: string, message: string, replaceFrom?: number): LiveTurn {
        this.find(sessionId);
        if (this.turns.has(sessionId)) throw new GaiaApiError(409, 'This chat is already answering.');
        const list = this.list(sessionId);
        const at = replaceFrom === undefined ? -1 : list.findIndex((m) => m.id === replaceFrom);
        const aside = at < 0 ? [] : list.slice(at);
        if (at >= 0) this.messages.set(sessionId, list.slice(0, at));
        this.save(sessionId, 'user', message, Date.now());
        const turn = new LiveTurn();
        this.turns.set(sessionId, turn);
        void this.answer(sessionId, turn, message, aside)
            .catch((error: unknown) => {
                console.error('A demo answer failed', error);
                turn.push({ type: 'error', content: String(error) });
            })
            .finally(() => {
                this.turns.delete(sessionId);
                turn.close();
            });
        return turn;
    }

    methods() {
        const { text } = this.options;
        const running = (id: string) => this.turns.get(id);
        const start = (id: string, message: string, from?: number) => this.start(id, message, from);
        return {
            listSessions: async () => {
                const sessions = [...this.sessions].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
                return { sessions, total: sessions.length };
            },
            getSession: async (id) => ({ ...this.find(id) }),
            createSession: async (request = {}) => {
                const session = { ...this.newSession(`demo-chat-${++this.lastId}`, request.title ?? '', Date.now(), request.document_ids ?? []), private: request.private ?? false };
                this.sessions = [session, ...this.sessions];
                return { ...session };
            },
            updateSession: async (id, change) => this.patch(id, change),
            setSessionPinned: async (id, pinned) => this.patch(id, { pinned }),
            toggleSessionPrivate: async (id) => this.patch(id, { private: !this.find(id).private }),
            markSessionRead: async (id) => this.patch(id, { unread: false }),
            deleteSession: async (id) => {
                this.find(id);
                running(id)?.stop();
                this.sessions = this.sessions.filter((s) => s.id !== id);
                this.messages.delete(id);
                return { deleted: true };
            },
            exportSessionMarkdown: async (id) => ({ content: [`# ${this.find(id).title}`, ...this.list(id).map((m) => m.content)].join('\n\n') }),
            searchSessions: async (query) => {
                const needle = foldText(query.trim());
                const results: SessionSearchResult[] = [];
                for (const { id, title } of needle ? this.sessions : []) {
                    const found = splitMatch(title, query);
                    if (found) {
                        results.push({ session_id: id, title, field: 'title', snippet: found });
                        continue;
                    }
                    const snippet = this.list(id).reduce<ReturnType<typeof splitMatch>>((hit, m) => hit ?? splitMatch(m.content, query), null);
                    if (snippet) results.push({ session_id: id, title, field: 'message', snippet });
                }
                return { query, results, truncated: false };
            },
            getMessages: async (id) => {
                this.find(id);
                const messages = [...this.list(id)];
                return { messages, total: messages.length };
            },
            deleteMessage: async (id, messageId) => {
                if (!this.list(id).some((m) => m.id === messageId)) throw missing('This message');
                this.messages.set(id, this.list(id).filter((m) => m.id !== messageId));
                return { deleted: true };
            },
            deleteMessagesFrom: async (id, messageId) => {
                const list = this.list(id);
                const at = list.findIndex((m) => m.id === messageId);
                if (at < 0) throw missing('This message');
                this.messages.set(id, list.slice(0, at));
                return { deleted: true, count: list.length - at };
            },
            attachDocument: async (id, docId) => {
                this.patch(id, { document_ids: [...new Set([...this.find(id).document_ids, docId])] });
            },
            detachDocument: async (id, docId) => {
                this.patch(id, { document_ids: this.find(id).document_ids.filter((d) => d !== docId) });
            },
            getActiveRuns: async () => ({ session_ids: [...this.turns.keys()], queued: [], awaiting_user: {} }),
            async *sendMessage(id, message, { signal, replaceFrom } = {}) {
                yield* start(id, message, replaceFrom).follow(signal);
            },
            async *attachToRun(id, { signal } = {}) {
                yield* running(id)?.follow(signal) ?? [];
            },
            cancelChat: async (id) => {
                const turn = running(id);
                if (!turn) throw new GaiaApiError(404, 'Nothing is running in this chat.');
                turn.stop();
                return { status: 'ok', cancelled: true };
            },
            // The message waits its turn instead.
            sendFollowUp: async () => ({ delivered: false }),
            getFollowUpOutcome: async () => ({ taken: [], returned: [] }),
            confirmTool: async ({ session_id, confirm_id, approved, always, everywhere }) => {
                const turn = running(session_id);
                if (!turn?.isAsking(confirm_id)) throw new GaiaApiError(404, 'This request is no longer waiting.');
                const scope = [...turn.events].reverse().find((e) => e.type === 'permission_request')?.always_scope;
                const granted = approved && always && scope ? scope : null;
                if (granted) {
                    this.grants.set(session_id, new Set([...(this.grants.get(session_id) ?? []), granted]));
                    if (everywhere) this.saved = [...this.saved.filter((g) => g.key !== granted), { key: granted, label: granted, at: Date.now() / 1000 }];
                }
                turn.answer(approved);
                return { status: 'ok', approved, granted, ...(granted && everywhere ? { everywhere: true } : {}) };
            },
            getPermissions: async (id) => this.permissions(id),
            setPermissionMode: async (id, mode) => {
                this.modes.set(id, mode);
                return this.permissions(id);
            },
            revokeGrants: async (id, key) => {
                const held = this.grants.get(id);
                if (key === undefined) held?.clear();
                else held?.delete(key);
                return this.permissions(id);
            },
            listAllPermissions: async () => ({
                default_mode: this.defaultMode,
                sessions: this.sessions.map((s) => this.permissions(s.id)).filter((p) => p.mode !== 'ask' || p.grants.length > 0),
                saved: [...this.saved],
            }),
            setDefaultPermissionMode: async (mode) => {
                this.defaultMode = mode;
                return { default_mode: mode };
            },
            removeSavedGrants: async (key) => {
                this.saved = key === undefined ? [] : this.saved.filter((g) => g.key !== key);
                return { saved: [...this.saved] };
            },
            // New chat's own starters, filled with what the demo can answer.
            getStartScreen: async () => ({
                cards: (['lease', 'trail'] as const).map((id) => ({ skill: `demo-${id}`, title: stripIsolates(text[id].title), note: '', prompt: text[id].ask, needs_input: false })),
                working_folder: { path: DOCUMENTS, name: 'Documents', gaia_folder: true, choosable: true },
            }),
        } satisfies Partial<GaiaClient>;
    }
}
