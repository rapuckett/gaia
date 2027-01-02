// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import type { FileDiff, Session, TurnChanges } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider, useRefreshTurnChanges } from '@/data';
import { Button, Screen, Stack, UIProvider } from '@/ui';

import { ChangesReview } from '../changes/ChangesReview';
import { TurnChanges as TurnChangesRow } from '../changes/TurnChanges';
import { ChatHeader } from '../header/ChatHeader';
import { DocsBar } from '../header/DocsBar';

/**
 * Developer scenes (`/dev/messages?state=`) for what a turn changed (PRM-13 to 16, CV-60; `turn-changes-untracked` is PRM-18, the untracked-work warning as a chip, opened with `#tap=turn-changes-untracked-chip`; `turn-changes-no-undo` is the Fast and light no-undo chip, `#tap=turn-changes-native-no-undo-chip`), the export-chat error (CV-05) and the documents bar limit notices (CV-63); `docs-waiting` is DOC-41 (a document waiting on the model server).
 * CMP-27: `#tap=docs-manage` on `docs-past-cap` opens the document library for the chat.
 * Taps: `turn-changes` and `turn-changes-undone` open the review with `#tap=turn-changes-review`; `turn-changes` shows the undo confirm after `#tap=turn-changes-undo`;
 * `turn-undo-conflict` shows the conflict (Keep them), and `turn-undo-outside` and `turn-undo-unsafe` a refusal, after the same two taps; `turn-undo-done` (the done line) and `turn-undo-partial` (stopped part-way) after the same two taps; `turn-undo-many` and `turn-undo-one` show the confirmation after `#tap=turn-changes-undo`; `turn-undo-hang` shows "Undoing…" after `#tap=turn-changes-undo` then `#tap=turn-changes-confirm`; the export errors show after `#tap=export-chat`.
 * `turn-undo-original-*` have files that also changed while GAIA worked: the boxes show after `#tap=turn-changes-undo` and the saved copies' folder after `#tap=turn-changes-confirm`.
 */
export const TURN_SCENES = [
    'turn-changes',
    'turn-changes-undone',
    'turn-changes-untracked',
    'turn-changes-error',
    'turn-review',
    'turn-review-loading',
    'turn-review-error',
    'turn-undo-hang',
    'turn-undo-conflict',
    'turn-undo-outside',
    'turn-undo-unsafe',
    'turn-undo-done',
    'turn-undo-partial',
    'turn-undo-many',
    'turn-undo-one',
    'turn-undo-original-one',
    'turn-undo-original-mixed',
    'turn-undo-original-new',
    'turn-undo-original-long',
    'turn-undo-original-alike',
    'turn-undo-original-changed',
    'turn-undo-original-refused',
    'turn-undo-original-unread',
    'export-error-http',
    'export-error-unreachable',
    'docs-past-cap',
    'docs-past-size',
    'docs-waiting',
] as const;
export type TurnScene = (typeof TURN_SCENES)[number];

const NOW = '2026-11-16T09:00:00Z';
const SESSION = (documents: string[] = []): Session => ({
    id: 's1',
    title: 'Quarterly reports',
    created_at: NOW,
    updated_at: NOW,
    model: '',
    system_prompt: null,
    message_count: 2,
    document_ids: documents,
});

const TURN = (restored: boolean, untracked: TurnChanges['untracked'] = []): TurnChanges => ({
    turn_id: 't1',
    session_id: 's1',
    message_id: 7,
    started_at: NOW,
    finished_at: NOW,
    restored_at: restored ? NOW : null,
    files: [
        { path: '/Users/Shared/GAIA demo/Documents/Quarterly reports/q3-summary.md', change: 'edited', tool: 'write_file' },
        { path: '/Users/Shared/GAIA demo/Documents/Quarterly reports/forecast.csv', change: 'created', tool: 'write_file' },
    ],
    untracked,
    incomplete: untracked.length > 0,
});

const UNTRACKED: TurnChanges['untracked'] = [
    { kind: 'shell', detail: 'rm -rf build && ./scripts/package.sh', paths: ['/Users/Shared/GAIA demo/Documents/Quarterly reports/build'], may_write: true },
    { kind: 'run_python', detail: 'counts errors by hour', paths: [], may_write: true },
    { kind: 'run_python', detail: 'renames the exported files', paths: [], may_write: true },
];

const DIFF = '@@ -1,3 +1,3 @@\n # Q3 summary\n-Revenue was flat.\n+Revenue grew 4%.\n Costs held steady.\n';
const LONG_DIFF = '@@ -1,3 +1,3 @@\n # Q3 summary\n-Revenue was flat.\n+Revenue grew 4% year over year, driven by the new enterprise tier and a smaller churn rate in the second half of the quarter.\n Costs held steady.\n';
const FILE = (path: string, change: FileDiff['change'], extra: Partial<FileDiff> = {}): FileDiff => ({ path, change, unified: DIFF, binary: false, too_large: false, truncated: false, before_size: 120, after_size: 140, ...extra });
const DIFFS: FileDiff[] = [
    FILE('/Users/Shared/GAIA demo/Documents/Quarterly reports/q3-summary.md', 'edited', { unified: LONG_DIFF }),
    FILE('/Users/Shared/GAIA demo/Documents/Quarterly reports/forecast.csv', 'created', { truncated: true }),
    FILE('/Users/Shared/GAIA demo/Documents/Quarterly reports/old-draft.txt', 'deleted'),
    FILE('/Users/Shared/GAIA demo/Documents/Quarterly reports/chart.png', 'created', { binary: true, unified: '' }),
    FILE('/Users/Shared/GAIA demo/Documents/Quarterly reports/raw-export.json', 'edited', { too_large: true, unified: '', before_size: 9_000_000, after_size: 9_100_000 }),
];

const DOC = (n: number, chunks: number) => ({
    id: `d${n}`,
    filename: `report-${n}.pdf`,
    filepath: `/Users/Shared/GAIA demo/Documents/report-${n}.pdf`,
    file_size: 20_000,
    chunk_count: chunks,
    indexed_at: NOW,
    indexing_status: 'complete',
});

function libraryOf(count: number, chunks: number) {
    const documents = Array.from({ length: count }, (_, i) => DOC(i + 1, chunks));
    return { session: SESSION(documents.map((d) => d.id)), documents: { documents, total: count, total_chunks: count * chunks, total_size_bytes: count * 20_000 } };
}

const never = () => new Promise<never>(() => undefined);

// As the PC shows /Users/Shared to a phone.
const REPORTS = '[a home folder]/GAIA demo/Documents/Quarterly reports';
const SUMMARY: TurnChanges['files'][number] = { path: `${REPORTS}/q3-summary.md`, change: 'edited', tool: 'write_file', turn_start: 'restore' };
const FORECAST: TurnChanges['files'][number] = { path: `${REPORTS}/forecast.csv`, change: 'created', tool: 'write_file', turn_start: 'remove' };
const ORIGINALS: Partial<Record<TurnScene, TurnChanges['files']>> = {
    'turn-undo-original-one': [SUMMARY],
    'turn-undo-original-new': [FORECAST],
    'turn-undo-original-mixed': [
        SUMMARY,
        { path: `${REPORTS}/plan.md`, change: 'edited', tool: 'write_file' },
        FORECAST,
        { path: `${REPORTS}/old-draft.txt`, change: 'deleted', tool: 'delete_file', turn_start: 'restore' },
    ],
    'turn-undo-original-long': [
        { ...SUMMARY, path: `${REPORTS}/Board meetings and investor updates/2026 third quarter/Drafts for review/a-very-long-quarterly-revenue-report-edited-for-the-board.md` },
        { ...SUMMARY, path: `${REPORTS}/Board meetings and investor updates/2026 second quarter/Final/summary.md` },
    ],
    'turn-undo-original-alike': [SUMMARY, { ...SUMMARY, path: '[a home folder]/Documents/budget.csv' }, { ...SUMMARY, path: '[a home folder]/Documents/budget.csv' }],
    'turn-undo-original-changed': [SUMMARY],
    'turn-undo-original-refused': [SUMMARY],
    'turn-undo-original-unread': [SUMMARY],
};

const UNKNOWN_ORIGINAL = { status: 'undo_unknown_original', message: 'A selected file is not in this turn. Nothing was restored.' };

/** `changed`: every listing after the first has one more file. `refused`: the PC doesn't know the ticked file. `unread`: the list can't be read after the undo. */
function originalsClient(files: TurnChanges['files'], state: TurnScene) {
    const changing = state === 'turn-undo-original-changed';
    const undoConflict = state === 'turn-undo-original-refused' ? new GaiaApiError(409, UNKNOWN_ORIGINAL.message, undefined, undefined, UNKNOWN_ORIGINAL) : undefined;
    const fake = createFakeClient({ sessions: [SESSION()], turnChanges: { s1: [{ ...TURN(false), files }] }, undoConflict });
    const kept_copies = files.filter((f) => f.turn_start).map((f) => `[GAIA's folder]/snapshots/quarterly-reports/turn-3/kept/${f.path.split('/').pop()}`);
    let reads = 0;
    const unread = () => state === 'turn-undo-original-unread' && fake.undone.length > 0;
    return {
        ...fake,
        listTurnChanges: async () => {
            reads += 1;
            if (unread()) throw new GaiaApiError(500, 'database is locked');
            return changing && reads > 1 ? { turns: [{ ...TURN(false), files: [...files, FORECAST] }] } : fake.listTurnChanges('s1');
        },
        undoTurn: async (...args: Parameters<typeof fake.undoTurn>) => ({ ...(await fake.undoTurn(...args)), kept_copies }),
    };
}

/** Scene `turn-undo-original-changed`: `#tap=reread` reads the list again under the open question. */
function Reread() {
    const reread = useRefreshTurnChanges('s1');
    return <Button size="sm" variant="ghost" label="Read the list again" onPress={() => void reread()} testID="reread" />;
}

function clientFor(state: TurnScene) {
    if (state === 'docs-waiting') {
        const waiting = { ...DOC(2, 0), filename: 'supplier-contracts.pdf', filepath: '/Users/Shared/Documents/supplier-contracts.pdf', indexing_status: 'failed', error_kind: 'model_server_down', last_error: 'RAG indexing failed for supplier-contracts.pdf: connection refused by the model server' };
        const documents = [DOC(1, 5), waiting];
        return createFakeClient({ sessions: [SESSION(documents.map((d) => d.id))], documents: { documents, total: 2, total_chunks: 5, total_size_bytes: 40_000 } });
    }
    if (state === 'docs-past-cap' || state === 'docs-past-size') {
        const { session, documents } = libraryOf(state === 'docs-past-cap' ? 101 : 3, state === 'docs-past-cap' ? 5 : 4000);
        return createFakeClient({ sessions: [session], documents });
    }
    const fake = createFakeClient({ sessions: [SESSION()], turnChanges: { s1: [TURN(state === 'turn-changes-undone', state === 'turn-changes-untracked' ? UNTRACKED : [])] }, turnDiffs: { t1: DIFFS } });
    if (state === 'turn-changes-error') return { ...fake, listTurnChanges: () => Promise.reject(new GaiaApiError(500, 'database is locked')) };
    if (state === 'turn-review-loading') return { ...fake, getTurnDiff: never };
    if (state === 'turn-review-error') return { ...fake, getTurnDiff: () => Promise.reject(new GaiaApiError(500, 'diff store unreadable')) };
    if (state === 'turn-undo-conflict') {
        const body = { status: 'conflict', message: 'q3-summary.md changed after this turn', conflicts: [{ path: TURN(false).files[0]!.path }] };
        return createFakeClient({ sessions: [SESSION()], turnChanges: { s1: [TURN(false)] }, undoConflict: new GaiaApiError(409, body.message, undefined, undefined, body) });
    }
    if (state === 'turn-undo-outside' || state === 'turn-undo-unsafe') {
        const [status, code] = state === 'turn-undo-outside' ? [403, 'undo_outside_folders'] : [409, 'undo_unsafe_record'];
        return createFakeClient({ sessions: [SESSION()], turnChanges: { s1: [TURN(false)] }, undoConflict: new GaiaApiError(status, code, undefined, undefined, { status: code }) });
    }
    if (state === 'turn-undo-done' || state === 'turn-undo-partial') {
        const turn = TURN(false);
        const files: TurnChanges['files'] = [...turn.files, { path: '/Users/Shared/GAIA demo/Documents/Quarterly reports/old-draft.txt', change: 'deleted', tool: 'delete_file' }];
        const body = { status: 'undo_partial', message: 'Undo failed: a file is in use. Putting the files back also failed.', put_back: 1, total: files.length, not_changed: files.slice(1).map((f) => f.path) };
        const undoConflict = state === 'turn-undo-partial' ? new GaiaApiError(409, body.message, undefined, undefined, body) : undefined;
        return createFakeClient({ sessions: [SESSION()], turnChanges: { s1: [{ ...turn, files }] }, undoConflict });
    }
    if (state === 'turn-undo-many' || state === 'turn-undo-one') {
        const dir = '/Users/Shared/GAIA demo/Documents';
        const many = (names: string[], change: 'edited' | 'created' | 'deleted') => names.map((name) => ({ path: `${dir}/${name}`, change, tool: 'write_file' }));
        const files: TurnChanges['files'] = state === 'turn-undo-one'
            ? many(['Quarterly reports/q3-summary.md'], 'edited')
            : [
                  ...many(['2025/summary.md', '2026/summary.md', 'a-very-long-quarterly-revenue-report-edited-for-the-board.md', 'notes.md', 'plan.md', 'budget.csv', 'agenda.md'], 'edited'),
                  ...many(['forecast.csv', 'chart.png', 'totals.csv', 'draft.md', 'outline.md', 'index.md'], 'created'),
                  ...many(['old-draft.txt', 'scratch.txt', 'tmp-1.log', 'tmp-2.log', 'tmp-3.log', 'tmp-4.log'], 'deleted'),
              ];
        return createFakeClient({ sessions: [SESSION()], turnChanges: { s1: [{ ...TURN(false), files }] } });
    }
    const originals = ORIGINALS[state];
    if (originals) return originalsClient(originals, state);
    if (state === 'turn-undo-hang') return { ...fake, undoTurn: never };
    if (state === 'export-error-http') return { ...fake, exportSessionMarkdown: () => Promise.reject(new GaiaApiError(500, 'export failed')) };
    if (state === 'export-error-unreachable') return { ...fake, exportSessionMarkdown: () => Promise.reject(new Error('network')) };
    return fake;
}

function Body({ state }: { state: TurnScene }) {
    const router = useRouter();
    if (state === 'docs-past-cap' || state === 'docs-past-size' || state === 'docs-waiting') {
        return <DocsBar sessionId="s1" onFailed={() => undefined} onManage={() => router.push({ pathname: '/documents', params: { chat: 's1' } })} />;
    }
    if (state === 'export-error-http' || state === 'export-error-unreachable') return <ChatHeader sessionId="s1" />;
    if (state === 'turn-review' || state === 'turn-review-loading' || state === 'turn-review-error') return <ChangesReview sessionId="s1" turn={TURN(false)} onClose={() => undefined} />;
    return (
        <>
            <TurnChangesRow sessionId="s1" messageId={7} />
            {state === 'turn-undo-original-changed' ? <Reread /> : null}
        </>
    );
}

export function TurnScenes({ state }: { state: TurnScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => clientFor(state));
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <Screen scroll={state.startsWith('turn-undo')}>
                        <Stack gap="md" paddingX="gutter" paddingY="md">
                            <Body state={state} />
                        </Stack>
                    </Screen>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
