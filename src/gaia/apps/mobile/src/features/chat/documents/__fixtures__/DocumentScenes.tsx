// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { DocumentContent, StreamEvent } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { IDLE_TURN, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { ScreenBannerProvider, UIProvider } from '@/ui';

import { DocumentView } from '../DocumentView';
import { keepUnsavedDocument } from '../useArtifact';

/**
 * The document view in one state, for tests, over a fake PC.
 * `stopped`, `declined`: after the write failed, and after the user declined it. `deleted`: the PC reports the file gone.
 * `error-large`, `error-other`: the PC's refusals. `edit`: typed, not saved yet.
 * `edit-merged`: GAIA changed another line while this one was typed. `readonly-encoding`: a file the PC can show but not save.
 * `edit-unavailable`: the PC doesn't take this phone's saves.
 */
export type DocScene = 'stopped' | 'declined' | 'deleted' | 'error-large' | 'error-other' | 'edit' | 'edit-merged' | 'readonly-encoding' | 'edit-unavailable';

const CHAT = 'chat-1';
const PLAN = '/Users/Shared/GAIA demo/Documents/Trips/trip-plan-lisbon-2027.md';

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

const content = (path: string, text: string, version = 'v1', readOnly: DocumentContent['read_only_reason'] = null): DocumentContent => ({
    path,
    name: path.split('/').pop() ?? path,
    kind: 'markdown',
    content: text,
    version,
    size: text.length,
    modified: 1_764_000_000,
    read_only_reason: readOnly,
});

/** The plan with the dates moved a day, as the person types it. */
const EDITED_TEXT = PLAN_TEXT.replace('Dates: April 14 to 18', 'Dates: April 15 to 19');
/** GAIA's newer plan: an answer to the first open question, a line the person didn't touch. */
const GAIA_TEXT = PLAN_TEXT.replace('1. Does the venue have a projector?', '1. The venue has a projector and two screens.');

/** Edit states: the typed text kept from before, and the file's version it was typed over. */
const EDITS: Partial<Record<DocScene, { text: string; base: string }>> = {
    edit: { text: EDITED_TEXT, base: 'v1' },
    'edit-merged': { text: EDITED_TEXT, base: 'v1' },
};

/** Long enough that no scene saves by itself; a day, under the timer's limit. */
const HOLD_MS = 86_400_000;

const draftEvent = (text: string): StreamEvent => ({ type: 'draft', target: PLAN, text }) as StreamEvent;
const START: StreamEvent = { type: 'tool_start', tool: 'write_file' } as StreamEvent;
const RESULT = (success: boolean): StreamEvent => ({ type: 'tool_result', tool: 'write_file', success }) as StreamEvent;
const DECLINED: StreamEvent = { type: 'tool_result', tool: 'write_file', success: false, status: 'denied', summary: 'Declined by user' } as StreamEvent;
const PART = PLAN_TEXT.split('\n').slice(0, 13).join('\n');

function refusal(status: string, message: string) {
    return new GaiaApiError(status === 'too_large' ? 413 : 404, message, undefined, undefined, { message, status });
}

function clientFor(scene: DocScene) {
    const read = (text: string) => ({ [`${CHAT}\n${PLAN}`]: content(PLAN, text) });
    switch (scene) {
        case 'deleted':
            return createFakeClient({ artifactContent: read(PLAN_TEXT), artifactEvents: { [`${CHAT}\n${PLAN}`]: { events: [{ type: 'deleted' }], hang: true } } });
        case 'error-large':
            return createFakeClient({ artifactContent: { [`${CHAT}\n${PLAN}`]: refusal('too_large', 'This file is too large to show here.') } });
        case 'error-other':
            return createFakeClient({ artifactContent: { [`${CHAT}\n${PLAN}`]: new GaiaApiError(500, 'Could not open this document: disk read failed') } });
        case 'edit':
        case 'edit-unavailable':
            return createFakeClient({ artifactContent: read(PLAN_TEXT), artifactEvents: { [`${CHAT}\n${PLAN}`]: { events: [], hang: true } } });
        case 'edit-merged': {
            // The PC reports GAIA's newer version once the document is open.
            const client = createFakeClient({ artifactEvents: { [`${CHAT}\n${PLAN}`]: { events: [{ type: 'changed', version: 'v2', size: GAIA_TEXT.length }], hang: true } } });
            let reads = 0;
            client.readArtifact = async () => (reads++ === 0 ? content(PLAN, PLAN_TEXT) : content(PLAN, GAIA_TEXT, 'v2'));
            return client;
        }
        case 'readonly-encoding':
            return createFakeClient({ artifactContent: { [`${CHAT}\n${PLAN}`]: content(PLAN, PLAN_TEXT, 'v1', 'encoding') } });
        default:
            // The file is not on the PC yet while GAIA writes it, and a stopped draft never gets there.
            return createFakeClient({});
    }
}

const TURN_EVENTS: Partial<Record<DocScene, StreamEvent[]>> = {
    stopped: [START, draftEvent(PART), RESULT(false)],
    declined: [START, draftEvent(PART), DECLINED],
};

export function DocumentScenes({ state }: { state: DocScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => clientFor(state));
    // Seeded after mounting and shown once seeded: a store write while rendering would update the drawer mid-render.
    const seeded = useChatStreamStore((s) => !TURN_EVENTS[state] || s.turns[CHAT] !== undefined);
    // Text typed before the scene opens; the store it lands in has no subscribers, so seeding it first is safe.
    useState(() => {
        const edit = EDITS[state];
        if (edit) keepUnsavedDocument(CHAT, PLAN, { text: edit.text, base: edit.base });
        return true;
    });
    useEffect(() => {
        const events = TURN_EVENTS[state];
        if (events) writeTurn(CHAT, { ...IDLE_TURN, status: 'streaming', events });
        return () => writeTurn(CHAT, null);
    }, [state]);
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        {!seeded ? null : (
                            <DocumentView
                                sessionId={CHAT}
                                path={PLAN}
                                onClose={() => {}}
                                initialView={EDITS[state] ? 'edit' : 'preview'}
                                autosaveMs={HOLD_MS}
                                editRefused={state === 'edit-unavailable'}
                            />
                        )}
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
