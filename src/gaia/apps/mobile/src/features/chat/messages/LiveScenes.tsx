// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

import type { AgentStep } from '@webui/types';

import type { Message, Session, StreamEvent } from '@/api/client.types';
import { GaiaApiError, GaiaNetworkError, GaiaStreamDroppedError, GaiaTurnError, type GaiaError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ReadAloudButton, ReadAloudErrorNotice } from '@/features/audio/ReadAloud';
import { FileScope } from '@/features/files';
import { readAloudStopped, sceneOs } from '@/features/voice/sceneText';
import { useReadAloudStore } from '@/features/audio/readAloudStore';
import { stampArrival } from '@/state/eventArrival';
import { Copy, Ellipsis, RotateCcw } from '@/ui/icons';
import { Divider, IconButton, Row, Screen, Stack, Text, UIProvider } from '@/ui';

import { GaiaEyes } from '../eyes/GaiaEyes';
import { StartEyes } from '@/features/new-chat/StartEyes';
import { MoodEyes } from '../eyes/Eyes';
import { ActivityTimeline } from '../activity/ActivityTimeline';
import { FIXTURES } from './__fixtures__/messages';
import { MessageListView } from './MessageList';
import { JumpButton } from './JumpButton';
import { MessageActionsContext } from './MessageActionsContext';
import { TailIssues } from '../ReplyErrors';
import { buildTail, serverDownReplyId } from '../tailState';
import type { TurnTail as Tail } from '../tailState';
import { TurnTail } from '../TurnTail';

/**
 * Developer scenes (`/dev/messages?state=`) for how a turn ends and what its activity shows.
 * `stopped` (CV-33): stopped, unconfirmed and stop-failed notes; the first has Continue and Try again.
 * `reply-errors` (CV-40): one failed turn per error kind (stream, context, model server, connection, timeout, unknown).
 * `activity-terminal` (CV-43): `#tap=step-row-0` opens the shell step with its exit code and Copy output.
 * `activity-plan` (CV-44): a live turn with the plan checklist. `activity-thinking` (CV-45): a live thought, then a finished one folded into its call. The live thought opens with `#tap=step-thought-0`; the folded one opens with `#tap=step-row-1`, and its text is `step-thought-1`.
 * `activity-filter` (CV-48): `#tap=steps-summary` opens the seven finished calls and shows the filter.
 * `reply-server-down` (CV-14): a failed latest reply with the model-server fix under it and Try again; `reply-errors` also shows the unexpected-error "Report it on GitHub" link (CV-30, `report-github`).
 * `activity-variants` (CV-42): `#tap=steps-summary` opens a thought-first call, a failed call and a repeated one (x3); `#tap=steps-summary,step-row-1` expands the thought-first call to its thought, tool and arguments (the thought is row 0); `#tap=steps-summary,step-row-2` expands the failed one.
 * `failed-local`: a failed reply on a local model, with Try again, Open Settings and Model server log in the desktop's order.
 * `step-error`: a running Waiting step cut off by a closed connection, then the same step cut off by Stop; both show the interrupted icon and a frozen 13s.
 * `latest-answer` (regenerate): a short exchange; only the latest answer has Try again (`regenerate`), and its retry does nothing.
 * `cited-answer` (CV-27): an answer naming a library document; the name is a link (`citation-link`).
 * `read-aloud-error` (CV-23): the server-down read-aloud notice, Details closed (`#tap=read-aloud-details-toggle` opens it). `read-aloud-loading`: the action row while speech is being made.
 * `activity-timeout` (PRM-05): an unanswered tool approval, Details closed (`#tap=step-warning-details-toggle` opens it).
 * `eyes-live` (CV-72): GAIA's eyes in the thinking line (thinking, then waiting on you) and in running rows (a live thought, reading, a tool, waiting). `eyes-settled`: a folded summary for each final glyph, brain (check) through every reaction icon; `eyes-mood`: a no-steps reply playing GAIA's mood, then still moods. `eyes-warnings`: failed and declined summaries keeping their icons. `eyes-reduced`: the still frames Reduce Motion holds. `eyes-thought`: a finished thought row settled on the brain. `eyes-waiting` (NC-17): the new-chat greeting eyes at their size, idle beside the amber waiting (needs you) state.
 * `activity-auto-approved` (CV-60): one finished group per permission mode, its calls folded into one "ran without asking" chip (Full access, then Auto); `#tap=auto-approved-full-chip` opens the list.
 * `activity-workspace-approved` (PRM-34): one finished group with calls Workspace ran and one Auto ran, each folded into its own chip; `#tap=auto-approved-workspace-chip` opens Workspace's list.
 * `activity-steps-window` (CV-77): a running turn with twelve calls in a window about seven rows tall that follows the newest, then a finished turn of twelve opened with `#tap=steps-summary`.
 * `activity-not-saved` (CV-41): one memory save kept and another refused, folded as "Saved 1 thing to memory (1 not saved)".
 * `activity-vision` (CV-49): the vision offer under a tool step. `many-scrolled-up` (CV-09): the many-messages list with the jump button showing.
 */
export const LIVE_SCENES = [
    'stopped',
    'reply-errors',
    'activity-terminal',
    'activity-plan',
    'activity-thinking',
    'activity-filter',
    'activity-variants',
    'activity-vision',
    'activity-auto-approved',
    'activity-workspace-approved',
    'activity-steps-window',
    'activity-not-saved',
    'eyes-live',
    'eyes-settled',
    'eyes-mood',
    'eyes-warnings',
    'eyes-reduced',
    'eyes-thought',
    'eyes-waiting',
    'activity-timeout',
    'many-scrolled-up',
    'reply-server-down',
    'failed-local',
    'step-error',
    'latest-answer',
    'cited-answer',
    'read-aloud-error',
    'read-aloud-loading',
] as const;
export type LiveScene = (typeof LIVE_SCENES)[number];

const LISTS: readonly LiveScene[] = ['many-scrolled-up', 'reply-server-down', 'latest-answer', 'failed-local', 'cited-answer'];
const noop = () => undefined;
const LATEST_ANSWER_ACTIONS = { send: () => false, retry: () => Promise.resolve(true), busy: false };
const step = (id: number, extra: Partial<AgentStep>): AgentStep => ({ id, type: 'tool', label: 'Using tool', active: false, success: true, timestamp: id, ...extra });

const CITED_ANSWER: Message[] = [
    { id: 1, session_id: 'dev', role: 'user', content: 'How is travel against budget?', created_at: '2026-11-14T10:00:00Z', rag_sources: null },
    { id: 2, session_id: 'dev', role: 'assistant', content: 'According to Q4-budget-review.txt, travel is over budget by 2,200.', created_at: '2026-11-14T10:00:05Z', rag_sources: null },
];
const LIBRARY_DOCS = [{ id: 'doc-1', filename: 'Q4-budget-review.txt', filepath: '/Users/Shared/GAIA demo/Documents/Q4-budget-review.txt', file_size: 2048, chunk_count: 4, indexed_at: '2026-11-14T09:00:00Z', indexing_status: 'complete' }];

const TAIL: Tail = { live: false, text: '', events: [], replyId: 1, canTryAgain: false, canContinue: false };

const ERRORS: [string, GaiaError][] = [
    ['stream', new GaiaStreamDroppedError(new Error('socket closed'))],
    ['context', new GaiaTurnError('request exceeds the available context size')],
    ['model_server', new GaiaTurnError('Lemonade server is not reachable')],
    ['connection', new GaiaNetworkError('http://pc.local', new TypeError('Failed to fetch'))],
    ['timeout', new GaiaTurnError('The request timed out')],
    ['unknown', new GaiaTurnError('Something unexpected')],
];

const TERMINAL: AgentStep[] = [
    step(1, {
        tool: 'run_shell_command',
        narration: 'Listing the reports folder',
        success: false,
        result: 'exit 2',
        commandOutput: { command: 'ls -la ~/Documents/reports', stdout: 'total 16\ndrwxr-xr-x  4 avery  staff  128 Nov 14 10:00 .\n-rw-r--r--  1 avery  staff  2048 Nov 14 10:00 q3.md', stderr: 'ls: ~/Documents/reports/old: Permission denied', returnCode: 2 },
    }),
];

const LIVE_SINCE = 64_000;
const PLAN = (): AgentStep[] => [
    step(1, {
        type: 'plan',
        label: 'Plan',
        planSteps: ['Find the Q3 files', 'Read the summary', 'Draft the update', 'Save it to the folder'],
        planNarrations: ['Finding the Q3 files', 'Reading the summary', 'Drafting the update', 'Saving it to the folder'],
        currentStep: 2,
        active: true,
        timestamp: Date.now() - LIVE_SINCE,
    }),
    step(2, { tool: 'write_file', narration: 'Drafting the update', active: true, success: undefined, timestamp: Date.now() - LIVE_SINCE }),
];

const THINKING_LIVE = (): AgentStep[] => [step(1, { type: 'thinking', label: 'Thinking', detail: 'The summary mentions two forecasts, so I should compare them before drafting.', active: true, success: undefined, timestamp: Date.now() - LIVE_SINCE })];
const THINKING_DONE: AgentStep[] = [
    step(1, { type: 'thinking', label: 'Thinking', detail: 'The file is small enough to read whole, so I will skip searching.', timestamp: 1000 }),
    step(2, { tool: 'read_file', narration: 'Reading forecast.csv', detail: 'path: forecast.csv', result: 'done', timestamp: 4000 }),
];

const NAMES = ['read_file', 'search_files', 'list_dir', 'read_file', 'write_file', 'search_files', 'list_dir'];
const FILTER: AgentStep[] = NAMES.map((tool, i) => step(i + 1, { tool, detail: `path: file-${i + 1}.md`, narration: `Step ${i + 1}`, success: i !== 4, result: i === 4 ? 'Permission denied' : 'done' }));

const VARIANTS: AgentStep[] = [
    step(1, { type: 'thinking', label: 'Thinking', detail: 'The file is small enough to read whole, so I will skip searching.', timestamp: 1000 }),
    step(2, { tool: 'read_file', narration: 'Reading forecast.csv', detail: 'path: forecast.csv', result: 'done', timestamp: 4000 }),
    step(3, { tool: 'write_file', narration: 'Saving the summary', detail: 'path: summary.md', success: false, result: 'Permission denied', timestamp: 5000 }),
    ...[6, 7, 8].map((id) => step(id, { tool: 'search_files', narration: 'Searching the reports folder', detail: 'query: Q3', result: 'done', timestamp: id * 1000 })),
];

const autoNote = (id: number, mode: 'Full access' | 'Auto mode' | 'Workspace access', action: string): AgentStep =>
    step(id, { type: 'status', label: `${mode} is on, so GAIA didn't ask first. ${action}`, success: false, timestamp: id });
const AUTO_CALLS = (mode: 'Full access' | 'Auto mode' | 'Workspace access', first: number): AgentStep[] =>
    [['run_shell_command', 'Running npm test'], ['run_shell_command', 'Running git status'], ['write_file', 'Saving notes.md']].flatMap(([tool, narration], i) => [
        autoNote(first + i * 2, mode, narration!),
        step(first + i * 2 + 1, { tool, narration, detail: `call ${i + 1}`, result: 'done' }),
    ]);
const MANY_CALLS = (running: boolean): AgentStep[] =>
    Array.from({ length: 12 }, (_, i) => step(i + 1, { tool: ['read_file', 'search_files', 'list_dir'][i % 3], narration: `Reading chapter-${i + 1}.md`, detail: `path: chapter-${i + 1}.md`, result: 'done', active: running && i === 11, success: running && i === 11 ? undefined : true, ...(running && i === 11 ? { timestamp: Date.now() - LIVE_SINCE } : {}) }));
const NOT_SAVED: AgentStep[] = [
    step(1, { tool: 'remember', narration: 'Saving to memory: Locker code is 7731', skipped: true, result: "skipped: This is a private chat, so nothing is saved to memory." }),
    step(2, { tool: 'remember', narration: 'Saving to memory: Flight TP 1351', result: 'stored' }),
];

const TIMEOUT: AgentStep[] = [
    step(1, { type: 'status', label: "You didn't answer in time, so GAIA didn't do this step.", detail: 'Tool approval for write_file timed out after 60 s; the call was not run.', success: false }),
];
const VISION: AgentStep[] = [step(1, { tool: 'analyze_image', narration: 'Reading photo.jpg', success: false, needsModel: 'vision', result: 'A vision model is needed.' })];

const CUT_OFF_EVENTS = [{ type: 'tool_start', tool: 'sleep', detail: 'seconds: 60', narration: 'Waiting' }] as StreamEvent[];
const ENDED_AFTER_MS = 13_000;

const EYES_GLYPH_LIST = ['brain', 'question', 'heart', 'exclaim', 'star', 'sun', 'note', 'tear', 'bolt', 'cloud', 'sprout', 'moon', 'check'] as const;
const SETTLED = (): AgentStep[] => [
    step(1, { type: 'thinking', label: 'Thinking', detail: 'I should read the file first.', timestamp: 1000 }),
    step(2, { tool: 'read_file', narration: 'Reading forecast.csv', detail: 'path: forecast.csv', result: 'done', timestamp: 4000 }),
    step(3, { type: 'thinking', label: 'Thinking', detail: 'Now I can answer.', timestamp: 6000 }),
];
const DECLINED: AgentStep[] = [
    step(1, { tool: 'read_file', narration: 'Reading forecast.csv', result: 'done', timestamp: 1000 }),
    step(2, { tool: 'write_file', narration: 'Saving the summary', declined: true, success: false, timestamp: 2000 }),
];
const FAILED: AgentStep[] = [
    step(1, { tool: 'read_file', narration: 'Reading forecast.csv', result: 'done', timestamp: 1000 }),
    step(2, { type: 'error', label: 'The model stopped', detail: 'The model server closed the connection.', success: false, timestamp: 2000 }),
];
const RUNNING = (tool: string, narration: string): AgentStep[] => [step(1, { tool, narration, active: true, success: undefined, timestamp: Date.now() - 12_000 })];
const LIVE_EVENTS = (message: string) => [{ type: 'status', message }] as StreamEvent[];

function EyesScene({ state }: { state: 'eyes-live' | 'eyes-settled' | 'eyes-mood' | 'eyes-warnings' | 'eyes-reduced' | 'eyes-thought' | 'eyes-waiting' }) {
    const live: Tail = { ...TAIL, live: true };
    const caption = (text: string) => <Text role="caption" tone="muted">{text}</Text>;
    if (state === 'eyes-live') {
        return (
            <Stack gap="md">
                {caption('Thinking line')}
                <TurnTail tail={live} line={null} onTryAgain={noop} onContinue={noop} />
                {caption('Thinking line, reading')}
                <TurnTail tail={{ ...live, events: LIVE_EVENTS('Reading your request') }} line="Reading your request" onTryAgain={noop} onContinue={noop} />
                {caption('Thinking line, waiting on you')}
                <TurnTail tail={live} line="Waiting for you" awaitingUser onTryAgain={noop} onContinue={noop} />
                <Divider />
                {caption('Live thought')}
                <ActivityTimeline steps={THINKING_LIVE()} running />
                <Divider />
                {caption('Running tool row')}
                <ActivityTimeline steps={RUNNING('search_files', 'Searching the reports folder')} running />
                <Divider />
                {caption('Running tool row, waiting on you')}
                <ActivityTimeline steps={RUNNING('write_file', 'Saving the summary')} running awaitingUser />
            </Stack>
        );
    }
    if (state === 'eyes-settled') {
        return (
            <Stack gap="md">
                {EYES_GLYPH_LIST.map((glyph) => (
                    <Stack key={glyph} gap="xs" testID={`eyes-settled-${glyph}`}>
                        {caption(glyph)}
                        <ActivityTimeline steps={SETTLED()} finalGlyph={glyph} />
                    </Stack>
                ))}
            </Stack>
        );
    }
    if (state === 'eyes-waiting') {
        return (
            <Stack gap="md">
                {caption('Idle greeting')}
                <GaiaEyes state="happy" scale={3} />
                <Divider />
                {caption('Needs you: amber, waiting')}
                <GaiaEyes state="wait" scale={3} tone="waiting" />
                <Divider />
                {caption('Above the new-chat greeting, waiting')}
                <StartEyes text="" waiting />
            </Stack>
        );
    }
    if (state === 'eyes-thought') {
        return (
            <Stack gap="md">
                {caption('A finished thought settles on the brain')}
                <ActivityTimeline steps={[step(1, { type: 'thinking', label: 'Thinking', detail: 'The file is small enough to read whole.', timestamp: 1000, latencyMs: 12_000 })]} />
            </Stack>
        );
    }
    if (state === 'eyes-warnings') {
        return (
            <Stack gap="md">
                {caption('Declined')}
                <ActivityTimeline steps={DECLINED} finalGlyph="sun" />
                <Divider />
                {caption('Failed')}
                <ActivityTimeline steps={FAILED} finalGlyph="sun" />
            </Stack>
        );
    }
    if (state === 'eyes-mood') {
        return (
            <Stack gap="md">
                {caption('A reply with no steps plays her mood, then folds away')}
                <MoodEyes mood="happy" />
                <Text role="body">Hello! Happy to help with the Q3 reports.</Text>
                <Divider />
                {caption('Moods, resting')}
                <Row gap="md" wrap>
                    {(['happy', 'worried', 'apologetic', 'curious', 'excited', 'sad'] as const).map((m) => (
                        <GaiaEyes key={m} state={m} still />
                    ))}
                </Row>
            </Stack>
        );
    }
    return (
        <Stack gap="md">
            {caption('Reduce Motion holds each state on its still frame')}
            <Row gap="md" wrap>
                {(['think', 'read', 'tool', 'wait', 'happy', 'brain', 'question', 'heart'] as const).map((s) => (
                    <GaiaEyes key={s} state={s} still />
                ))}
            </Row>
        </Stack>
    );
}

const SPEAK_ID = 'dev:1';
const VOICE_FAILED = readAloudStopped(sceneOs());

function ReadAloudScene({ state }: { state: 'read-aloud-error' | 'read-aloud-loading' }) {
    useState(() => {
        if (state === 'read-aloud-error') useReadAloudStore.setState({ messageId: null, status: null, error: { messageId: SPEAK_ID, kind: 'other', cause: new Error(VOICE_FAILED) } });
        else useReadAloudStore.setState({ messageId: SPEAK_ID, status: 'loading', error: null });
        return null;
    });
    const control = { active: state === 'read-aloud-loading', loading: state === 'read-aloud-loading', label: state === 'read-aloud-loading' ? 'Stop reading' : 'Read aloud', toggle: noop };
    return (
        <Stack gap="md">
            <Row>
                <ReadAloudButton control={control} />
                <IconButton icon={Copy} label="Copy" size="sm" onPress={noop} />
                <IconButton icon={RotateCcw} label="Try again" size="sm" onPress={noop} />
                <IconButton icon={Ellipsis} label="More" size="sm" onPress={noop} />
            </Row>
            <ReadAloudErrorNotice messageId={SPEAK_ID} />
        </Stack>
    );
}

function Body({ state }: { state: LiveScene }) {
    const [endedAt] = useState(() => Date.now() + ENDED_AFTER_MS);
    const [cutEvents] = useState(() => CUT_OFF_EVENTS.map((e) => stampArrival({ ...e }, endedAt - ENDED_AFTER_MS)));
    if (state === 'read-aloud-error' || state === 'read-aloud-loading') return <ReadAloudScene state={state} />;
    if (state.startsWith('eyes-')) return <EyesScene state={state as Parameters<typeof EyesScene>[0]['state']} />;
    if (state === 'step-error') {
        const cut: Tail = { ...TAIL, events: cutEvents };
        return (
            <Stack gap="md">
                <TurnTail tail={{ ...cut, error: new GaiaStreamDroppedError(new Error('socket closed')), failedReply: true, canTryAgain: true }} line={null} endedAt={endedAt} onTryAgain={noop} onContinue={noop} />
                <Divider />
                <TurnTail tail={{ ...cut, stop: { state: 'stopped' }, canTryAgain: true }} line={null} endedAt={endedAt} onTryAgain={noop} onContinue={noop} />
            </Stack>
        );
    }
    if (state === 'stopped') {
        return (
            <Stack gap="md">
                <TurnTail tail={{ ...TAIL, stop: { state: 'stopped' }, canContinue: true, canTryAgain: true }} line={null} onTryAgain={noop} onContinue={noop} />
                <Divider />
                <TurnTail tail={{ ...TAIL, stop: { state: 'unconfirmed' } }} line={null} onTryAgain={noop} onContinue={noop} />
                <Divider />
                <TurnTail tail={{ ...TAIL, stop: { state: 'stopped', error: new GaiaApiError(500, 'stop failed') } }} line={null} onTryAgain={noop} onContinue={noop} />
            </Stack>
        );
    }
    if (state === 'reply-errors') {
        return (
            <Stack gap="md">
                {ERRORS.map(([kind, error]) => {
                    const tail: Tail = { ...TAIL, error, failedReply: true, canTryAgain: true };
                    return (
                        <Stack key={kind} gap="xs" testID={`reply-error-${kind}`}>
                            <TurnTail tail={tail} line={null} onTryAgain={noop} onContinue={noop} />
                            <TailIssues tail={tail} local={false} />
                            <Divider />
                        </Stack>
                    );
                })}
            </Stack>
        );
    }
    if (state === 'reply-server-down') {
        const messages = FIXTURES['failed-report'].messages;
        const tail = buildTail(messages, { status: 'idle', liveText: '', events: [], error: null, failed: true, failure: 'model_server_down', policyAlert: undefined, stopState: undefined, stopError: undefined });
        return (
            <MessageListView
                messages={messages}
                loading={false}
                fixShownBelowId={serverDownReplyId(tail)}
                live={
                    tail ? (
                        <>
                            <TurnTail tail={tail} line={null} onTryAgain={noop} onContinue={noop} />
                            <TailIssues tail={tail} local={false} />
                        </>
                    ) : undefined
                }
            />
        );
    }
    if (state === 'failed-local') {
        return <MessageListView messages={FIXTURES['failed-model-load'].messages} loading={false} />;
    }
    if (state === 'latest-answer') {
        return (
            <MessageActionsContext.Provider value={LATEST_ANSWER_ACTIONS}>
                <MessageListView messages={FIXTURES.short.messages} loading={false} />
            </MessageActionsContext.Provider>
        );
    }
    if (state === 'cited-answer') {
        return (
            <FileScope sessionId="dev">
                <MessageListView messages={CITED_ANSWER} loading={false} />
            </FileScope>
        );
    }
    if (state === 'many-scrolled-up') {
        return (
            <Stack flex={1}>
                <MessageListView messages={FIXTURES.many.messages} loading={false} />
                <JumpButton visible onPress={noop} areaHeight={600} />
            </Stack>
        );
    }
    if (state === 'activity-thinking') {
        return (
            <Stack gap="md">
                <ActivityTimeline steps={THINKING_LIVE()} running />
                <Divider />
                <ActivityTimeline steps={THINKING_DONE} />
            </Stack>
        );
    }
    if (state === 'activity-auto-approved') {
        return (
            <Stack gap="md">
                <ActivityTimeline steps={AUTO_CALLS('Full access', 1)} />
                <Divider />
                <ActivityTimeline steps={AUTO_CALLS('Auto mode', 1)} />
            </Stack>
        );
    }
    if (state === 'activity-workspace-approved') {
        return <ActivityTimeline steps={[...AUTO_CALLS('Workspace access', 1), ...AUTO_CALLS('Auto mode', 7).slice(0, 2)]} />;
    }
    if (state === 'activity-steps-window') {
        return (
            <Stack gap="md">
                <ActivityTimeline steps={MANY_CALLS(true)} running />
                <Divider />
                <ActivityTimeline steps={MANY_CALLS(false)} />
            </Stack>
        );
    }
    const steps = state === 'activity-not-saved' ? NOT_SAVED : state === 'activity-terminal' ? TERMINAL : state === 'activity-plan' ? PLAN() : state === 'activity-filter' ? FILTER : state === 'activity-variants' ? VARIANTS : state === 'activity-timeout' ? TIMEOUT : VISION;
    return <ActivityTimeline steps={steps} running={state === 'activity-plan'} />;
}

export function LiveScenes({ state }: { state: LiveScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => createFakeClient({ documents: { documents: LIBRARY_DOCS, total: 1, total_chunks: 4, total_size_bytes: 2048 }, sessions: [{ id: 'dev', title: 'Quarterly reports', created_at: '2026-11-14T10:00:00Z', updated_at: '2026-11-14T10:00:00Z', message_count: 2, document_ids: [], agent_type: 'gaia', inference_remote: false, model: 'Gemma-4-E4B-it-GGUF', system_prompt: null } as Session] }));
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <Screen scroll={!LISTS.includes(state)}>
                        <Stack gap="md" paddingX="gutter" paddingY="md" flex={LISTS.includes(state) ? 1 : undefined}>
                            <Body state={state} />
                        </Stack>
                    </Screen>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
