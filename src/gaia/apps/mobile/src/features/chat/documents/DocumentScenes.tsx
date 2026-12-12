// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import type { DocumentContent, StreamEvent } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { IDLE_TURN, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { ScreenBannerProvider, Screen, Stack, Text, UIProvider } from '@/ui';

import { LiveDocumentCards, SavedDocumentCards } from './DocumentCards';
import { DocumentView } from './DocumentView';

/**
 * Developer scenes (`/dev/doc-view?state=`) for the documents GAIA writes (DP-01, DP-02).
 * `cards`: the four card states (writing, ready, stopped, declined) over a finished answer's card.
 * `ready`, `ready-text`, `long-name`, `empty`: the view of a finished document, a plain-text one and an empty one.
 * `writing`, `stopped`, `declined`: the view while GAIA writes, after the call failed, and after the user declined the write (the draft text stays).
 * `deleted`: the PC reports the file gone. `loading`: the read never answers.
 * `error-large`, `error-gone`, `error-other`: the PC's refusals; `#tap=document-copy` copies.
 */
export const DOC_SCENES = ['cards', 'ready', 'ready-text', 'long-name', 'empty', 'writing', 'stopped', 'declined', 'deleted', 'loading', 'error-large', 'error-gone', 'error-other'] as const;
export type DocScene = (typeof DOC_SCENES)[number];

const CHAT = 'chat-1';
const PLAN = '/Users/Shared/GAIA demo/Documents/Trips/trip-plan-lisbon-2027.md';
const LONG = '/Users/Shared/GAIA demo/Documents/Trips/a-very-long-file-name-for-the-offsite-budget-review-draft-three.md';
const NOTES = '/Users/Shared/GAIA demo/Documents/Trips/packing.txt';

const PLAN_TEXT = [
    '# Lisbon trip plan',
    '',
    'Project: Spring offsite',
    'Prepared for: Avery',
    'Dates: April 14 to 18',
    '',
    'The team lands on Tuesday morning, so the first day is kept light: a walk through',
    'Alfama, lunch near the river and an early night. Wednesday and Thursday hold the',
    'working sessions, both in the same room so nobody has to move equipment.',
    '',
    '## Each day',
    '',
    '- **Tuesday:** arrive, check in, walking tour at 4 pm',
    '- **Wednesday:** planning workshop, 9 am to 1 pm; dinner in Bairro Alto',
    '- **Thursday:** demos and retro; free evening',
    '',
    '## Open questions',
    '',
    '1. Does the venue have a projector?',
    '2. Who books the Friday flights?',
    '',
    '> Budget is still a draft; finance reviews it next week.',
].join('\n');

const NOTES_TEXT = ['Passport', 'Charger and adapter', 'Walking shoes', 'Rain jacket'].join('\n');

const content = (path: string, text: string, kind: 'markdown' | 'text' = 'markdown'): DocumentContent => ({
    path,
    name: path.split('/').pop() ?? path,
    kind,
    content: text,
    version: 'v1',
    size: text.length,
    modified: 1_764_000_000,
    read_only_reason: null,
});

const draftEvent = (text: string): StreamEvent => ({ type: 'draft', target: PLAN, text }) as StreamEvent;
const START: StreamEvent = { type: 'tool_start', tool: 'write_file' } as StreamEvent;
const RESULT = (success: boolean): StreamEvent => ({ type: 'tool_result', tool: 'write_file', success }) as StreamEvent;
const DECLINED: StreamEvent = { type: 'tool_result', tool: 'write_file', success: false, status: 'denied', summary: 'Declined by user' } as StreamEvent;
const PART = PLAN_TEXT.split('\n').slice(0, 13).join('\n');

function refusal(status: string, message: string) {
    return new GaiaApiError(status === 'too_large' ? 413 : 404, message, undefined, undefined, { message, status });
}

function clientFor(scene: DocScene) {
    const read = (text: string, path = PLAN, kind: 'markdown' | 'text' = 'markdown') => ({ [`${CHAT}\n${path}`]: content(path, text, kind) });
    switch (scene) {
        case 'ready':
            return createFakeClient({ artifactContent: read(PLAN_TEXT), artifactEvents: { [`${CHAT}\n${PLAN}`]: { events: [], hang: true } } });
        case 'long-name':
            return createFakeClient({ artifactContent: read(PLAN_TEXT, LONG) });
        case 'ready-text':
            return createFakeClient({ artifactContent: read(NOTES_TEXT, NOTES, 'text') });
        case 'empty':
            return createFakeClient({ artifactContent: read('') });
        case 'deleted':
            return createFakeClient({ artifactContent: read(PLAN_TEXT), artifactEvents: { [`${CHAT}\n${PLAN}`]: { events: [{ type: 'deleted' }], hang: true } } });
        case 'error-large':
            return createFakeClient({ artifactContent: { [`${CHAT}\n${PLAN}`]: refusal('too_large', 'This file is too large to show here.') } });
        case 'error-other':
            return createFakeClient({ artifactContent: { [`${CHAT}\n${PLAN}`]: new GaiaApiError(500, 'Could not open this document: disk read failed') } });
        case 'loading': {
            const client = createFakeClient({});
            client.readArtifact = () => new Promise(() => {});
            return client;
        }
        default:
            // The file is not on the PC yet while GAIA writes it, and a stopped draft never gets there.
            return createFakeClient({});
    }
}

const TURN_EVENTS: Partial<Record<DocScene, StreamEvent[]>> = {
    writing: [START, draftEvent(PART)],
    stopped: [START, draftEvent(PART), RESULT(false)],
    declined: [START, draftEvent(PART), DECLINED],
};

function Cards() {
    const [live] = useState(true);
    return (
        <Screen scroll>
            <Stack gap="lg" paddingX="lg" paddingY="lg">
                <Text role="caption" tone="muted">Writing</Text>
                <LiveDocumentCards sessionId={CHAT} events={[START, draftEvent(PART)]} live={live} />
                <Text role="caption" tone="muted">Ready (this turn)</Text>
                <LiveDocumentCards sessionId={CHAT} events={[START, draftEvent(PART), RESULT(true)]} live={live} />
                <Text role="caption" tone="muted">Stopped</Text>
                <LiveDocumentCards sessionId={CHAT} events={[START, draftEvent(PART), RESULT(false)]} live={live} />
                <Text role="caption" tone="muted">Declined</Text>
                <LiveDocumentCards sessionId={CHAT} events={[START, draftEvent(PART), DECLINED]} live={live} />
                <Text role="caption" tone="muted">Finished answer</Text>
                <SavedDocumentCards sessionId={CHAT} files={[NOTES, '/Users/Shared/GAIA demo/Documents/Trips/a-very-long-file-name-for-the-offsite-budget-review-draft-three.md', '/Users/Shared/GAIA demo/Desktop/photo.png']} />
            </Stack>
        </Screen>
    );
}

export function DocumentScenes({ state }: { state: DocScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => clientFor(state));
    // Seeded after mounting and shown once seeded: a store write while rendering would update the drawer mid-render.
    const seeded = useChatStreamStore((s) => !TURN_EVENTS[state] || s.turns[CHAT] !== undefined);
    useEffect(() => {
        const events = TURN_EVENTS[state];
        if (events) writeTurn(CHAT, { ...IDLE_TURN, status: 'streaming', events });
        return () => writeTurn(CHAT, null);
    }, [state]);
    // The browser focuses the first control of a modal, again when an error state lands; a shot shouldn't show its ring.
    useEffect(() => {
        if (Platform.OS !== 'web') return;
        const blur = () => (document.activeElement as HTMLElement | null)?.blur();
        document.addEventListener('focusin', blur);
        const stop = setTimeout(() => document.removeEventListener('focusin', blur), 6000);
        return () => {
            clearTimeout(stop);
            document.removeEventListener('focusin', blur);
        };
    }, []);
    const path = state === 'ready-text' ? NOTES : state === 'long-name' ? LONG : PLAN;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        {!seeded ? null : state === 'cards' ? <Cards /> : <DocumentView sessionId={CHAT} path={path} onClose={() => {}} />}
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
