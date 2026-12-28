// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { stripIsolates } from '@webui/i18n/registry';

import type { DocumentContent, DocumentEvent, StreamEvent } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { IDLE_TURN, writeTurn } from '@/state/chatStreams';
import { useConnectionStore } from '@/state/connection';
import { UIProvider } from '@/ui';

import { DocumentScenes } from './DocumentScenes';
import { DocumentView } from './DocumentView';
import { keepUnsavedDocument, takeUnsavedDocument } from './useArtifact';

jest.mock('react-native-keyboard-controller', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return {
        ...jest.requireActual('react-native-keyboard-controller/jest'),
        KeyboardToolbar: (props: object) => <View testID="number-pad-done-bar" {...props} />,
    };
});
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
// The device listener's answer for this phone; real unless a test says the PC refuses it.
let mockRefusedByListener = false;
jest.mock('@/api/routeAccess', () => {
    const actual = jest.requireActual('@/api/routeAccess');
    return { ...actual, useDeviceRefused: (method: string, path: string) => mockRefusedByListener || actual.useDeviceRefused(method, path) };
});
jest.mock('react-native-safe-area-context', () => ({
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const CHAT = 'chat-1';
const PLAN = '/Users/Shared/GAIA demo/Documents/plan.md';
const KEY = `${CHAT}\n${PLAN}`;
const TEXT = '# Plan\n\nSaturday.\n\nSunday.\n';
const MINE = '# Plan\n\nSaturday, early.\n\nSunday.\n';
const WAIT = { timeout: 15_000 };

jest.setTimeout(30_000);

const doc = (content: string, version = 'v1', readOnly: DocumentContent['read_only_reason'] = null): DocumentContent => ({
    path: PLAN,
    name: 'plan.md',
    kind: 'markdown',
    content,
    version,
    size: content.length,
    modified: 1_764_000_000,
    read_only_reason: readOnly,
});

function conflict(version: string) {
    const message = 'plan.md changed on disk since you started editing it.';
    return new GaiaApiError(409, message, undefined, undefined, { message, status: 'conflict', version });
}

/** Events the test pushes into the watch, as the PC would. */
function watchable(client: ReturnType<typeof createFakeClient>) {
    let push: ((event: DocumentEvent) => void) | null = null;
    client.watchArtifact = async function* (_s, _p, options) {
        const queue: DocumentEvent[] = [];
        let wake: (() => void) | null = null;
        push = (event) => {
            queue.push(event);
            wake?.();
        };
        while (!options?.signal?.aborted) {
            const next = queue.shift();
            if (next) {
                yield next;
                continue;
            }
            await new Promise<void>((resolve) => {
                wake = resolve;
                options?.signal?.addEventListener('abort', () => resolve(), { once: true });
            });
        }
    };
    return async (event: DocumentEvent) => {
        await act(async () => push?.(event));
    };
}

let queryClient: QueryClient;
beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(async () => {
    queryClient.clear();
    await act(async () => writeTurn(CHAT, null));
    takeUnsavedDocument(CHAT, PLAN);
});

function open(data: FakeClientData, props: { initialView?: 'edit' | 'preview'; onClose?: () => void; autosaveMs?: number } = {}) {
    const client = createFakeClient({ artifactContent: { [KEY]: doc(TEXT) }, ...data });
    const push = watchable(client);
    const onClose = props.onClose ?? jest.fn();
    const ui = (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <DocumentView sessionId={CHAT} path={PLAN} onClose={onClose} initialView={props.initialView ?? 'preview'} autosaveMs={props.autosaveMs ?? 10} />
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return { client, push, ui };
}

async function typeInEditor(text: string) {
    const editor = await screen.findByTestId('document-editor', {}, WAIT);
    await fireEvent.changeText(editor, text);
}

const disabled = (testID: string) => {
    const el = screen.getByTestId(testID);
    return el.props.accessibilityState?.disabled ?? el.props['aria-disabled'];
};

describeNative('editing a document', () => {
    it('opens with the caret at the start so a long document shows its first line, and frees it on touch', async () => {
        const { ui } = open({}, { initialView: 'edit' });
        await render(ui);
        const editor = await screen.findByTestId('document-editor', {}, WAIT);
        expect(editor.props.selection).toEqual({ start: 0, end: 0 });
        await fireEvent(editor, 'focus');
        expect(screen.getByTestId('document-editor').props.selection).toBeUndefined();
    });

    (Platform.OS === 'ios' ? it : it.skip)('puts a Done bar over the keyboard inside the document screen while the editor has focus', async () => {
        const { ui } = open({}, { initialView: 'edit' });
        await render(ui);
        const editor = await screen.findByTestId('document-editor', {}, WAIT);
        expect(within(screen.getByTestId('document-view')).queryByTestId('number-pad-done-bar')).toBeNull();
        await fireEvent(editor, 'focus');
        expect(within(screen.getByTestId('document-view')).getByTestId('number-pad-done-bar')).toBeTruthy();
        await fireEvent(editor, 'blur');
        expect(within(screen.getByTestId('document-view')).queryByTestId('number-pad-done-bar')).toBeNull();
    });

    it('saves an edit once typing pauses, naming the version it started from', async () => {
        const { client, ui } = open({});
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        await typeInEditor(MINE);
        await waitFor(() => expect(client.artifactSaves).toEqual([{ sessionId: CHAT, path: PLAN, content: MINE, baseVersion: 'v1' }]), WAIT);
        expect(await screen.findByText(t('docPane.status.saved'), {}, WAIT)).toBeTruthy();
    });

    it('asks when the PC says the file moved on; Keep mine saves over the version it returned', async () => {
        const { client, ui } = open({ artifactSaveAnswers: [conflict('v2')] });
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        await typeInEditor(MINE);
        expect(await screen.findByText(t('docPane.conflict.message'), {}, WAIT)).toBeTruthy();
        expect(screen.getByText(t('docPane.status.changedOnDisk'))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('document-keep-mine'));
        await waitFor(() => expect(client.artifactSaves.at(-1)).toEqual({ sessionId: CHAT, path: PLAN, content: MINE, baseVersion: 'v2' }), WAIT);
        await waitFor(() => expect(screen.queryByText(t('docPane.conflict.message'))).toBeNull(), WAIT);
        expect(client.artifactSaves).toHaveLength(2);
    });

    it('Use the new version drops the typed text for the file on the PC and saves nothing', async () => {
        const theirs = '# Plan\n\nSaturday, late.\n\nSunday.\n';
        const { client, ui } = open({ artifactSaveAnswers: [conflict('v2')] });
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        await typeInEditor(MINE);
        await screen.findByTestId('document-use-theirs', {}, WAIT);
        client.readArtifact = async () => doc(theirs, 'v2');
        await fireEvent.press(screen.getByTestId('document-use-theirs'));
        await waitFor(() => expect(screen.getByTestId('document-editor').props.value).toBe(theirs), WAIT);
        expect(screen.queryByText(t('docPane.conflict.message'))).toBeNull();
        expect(client.artifactSaves).toHaveLength(1);
    });

    it('keeps the text when a save fails, says why, and saves it again on request', async () => {
        const message = 'Could not save plan.md: Permission denied.';
        const { client, ui } = open({ artifactSaveAnswers: [new GaiaApiError(423, message, undefined, undefined, { message, status: 'locked' })] });
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        await typeInEditor(MINE);
        expect(await screen.findByText(t('docPane.error.locked'), {}, WAIT)).toBeTruthy();
        expect(screen.getByTestId('document-editor').props.value).toBe(MINE);
        await fireEvent.press(screen.getByTestId('document-save-again'));
        await waitFor(() => expect(client.artifactSaves).toHaveLength(2), WAIT);
        expect(client.artifactSaves[1]).toMatchObject({ content: MINE, baseVersion: 'v1' });
        await waitFor(() => expect(screen.queryByText(t('docPane.error.locked'))).toBeNull(), WAIT);
    });

    it('pauses editing while GAIA writes the file, keeps the text and saves nothing until it is done', async () => {
        const { client, ui } = open({});
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        const editor = await screen.findByTestId('document-editor', {}, WAIT);
        const draft = { type: 'draft', target: PLAN, text: '# Plan\n\nGAIA is rewriting this.' } as StreamEvent;
        // GAIA starts writing in the same moment the person types.
        await act(async () => {
            editor.props.onChangeText(MINE);
            writeTurn(CHAT, { ...IDLE_TURN, status: 'streaming', events: [{ type: 'tool_start', tool: 'write_file' } as StreamEvent, draft] });
        });
        expect(await screen.findByText(t('docPane.paused'), {}, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('document-editor')).toBeNull();
        expect(disabled('document-views-edit')).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(client.artifactSaves).toEqual([]);
        // The write ends without changing the file: the typed text is still there, and now saves.
        await act(async () => writeTurn(CHAT, { ...IDLE_TURN, status: 'streaming', events: [{ type: 'tool_start', tool: 'write_file' } as StreamEvent, draft, { type: 'tool_result', tool: 'write_file', success: false } as StreamEvent] }));
        await waitFor(() => expect(client.artifactSaves).toEqual([{ sessionId: CHAT, path: PLAN, content: MINE, baseVersion: 'v1' }]), WAIT);
    });

    it('shows a file the PC may not save with Edit off and the reason on screen', async () => {
        await render(<DocumentScenes state="readonly-encoding" />);
        expect(await screen.findByText(t('docPane.readOnly.encoding'), {}, WAIT)).toBeTruthy();
        expect(disabled('document-views-edit')).toBe(true);
        await fireEvent.press(screen.getByTestId('document-views-edit'));
        expect(screen.queryByTestId('document-editor')).toBeNull();
    });

    it('offers Edit on a paired phone, which the PC lets save documents', async () => {
        const before = useConnectionStore.getState().connection;
        await act(async () => useConnectionStore.setState({ connection: { baseUrl: 'https://pc.local:4443', pcId: 'pc-1', pinned: true } }));
        const { ui } = open({});
        await render(ui);
        expect(await screen.findByTestId('document-views-edit', {}, WAIT)).toBeTruthy();
        expect(disabled('document-views-edit')).toBeFalsy();
        expect(screen.queryByText(t('mobileApp.docEdit.onPcOnly'))).toBeNull();
        await act(async () => useConnectionStore.setState({ connection: before }));
    });

    it('hides Preview | Edit where the device listener refuses saves, says where to edit, and never tries to save', async () => {
        mockRefusedByListener = true;
        try {
            // Text kept from an earlier open is shown, but never sent.
            keepUnsavedDocument(CHAT, PLAN, { text: MINE, base: 'v1' });
            const { client, ui } = open({});
            await render(ui);
            expect(await screen.findByText(t('mobileApp.docEdit.onPcOnly'), {}, WAIT)).toBeTruthy();
            expect(screen.queryByTestId('document-views')).toBeNull();
            await new Promise((resolve) => setTimeout(resolve, 100));
            expect(client.artifactSaves).toEqual([]);
            expect(screen.queryByTestId('document-status')).toBeNull();
        } finally {
            mockRefusedByListener = false;
        }
    });

    it('turns editing off when the PC refuses a save, and keeps the typed text', async () => {
        const { ui } = open({ artifactSaveAnswers: [new GaiaApiError(403, 'Only the PC can do this.')] });
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        await typeInEditor(MINE);
        expect(await screen.findByText(t('mobileApp.docEdit.onPcOnly'), {}, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('document-views')).toBeNull();
        expect(screen.getByText('Saturday, early.')).toBeTruthy();
    });

    it('says a document refusal in the PC pane\'s words, not as PC-only, and keeps the text', async () => {
        const message = 'That document is outside the folders GAIA shows.';
        const { ui } = open({ artifactSaveAnswers: [new GaiaApiError(403, message, undefined, undefined, { message, status: 'outside' })] });
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-views-edit', {}, WAIT));
        await typeInEditor(MINE);
        expect(await screen.findByText(t('docPane.error.outside'), {}, WAIT)).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.docEdit.onPcOnly'))).toBeNull();
        expect(screen.getByTestId('document-editor').props.value).toBe(MINE);
    });

    it('follows an Undo that restored the file: reloads it with nothing typed, and keeps typing on other lines', async () => {
        const restored = '# Plan\n\nSaturday.\n\nSunday, late.\n';
        const { client, push, ui } = open({}, { initialView: 'edit', autosaveMs: 60_000 });
        await render(ui);
        await screen.findByTestId('document-editor', {}, WAIT);
        // Undo put the file back on the PC; nothing was typed, so it simply shows.
        client.readArtifact = async () => doc(restored, 'v2');
        await push({ type: 'changed', version: 'v2', size: restored.length });
        await waitFor(() => expect(screen.getByTestId('document-editor').props.value).toBe(restored), WAIT);
        // Another restore lands while the person types a different line: both stand, and nothing is overwritten.
        await fireEvent.changeText(screen.getByTestId('document-editor'), '# Plan\n\nSaturday, early.\n\nSunday, late.\n');
        client.readArtifact = async () => doc('# Plan\n\nSaturday.\n\nSunday, late.\n\nMonday.\n', 'v3');
        await push({ type: 'changed', version: 'v3', size: 40 });
        await waitFor(() => expect(screen.getByTestId('document-editor').props.value).toBe('# Plan\n\nSaturday, early.\n\nSunday, late.\n\nMonday.\n'), WAIT);
        expect(screen.getByText(t('docPane.status.merged'))).toBeTruthy();
        expect(client.artifactSaves).toEqual([]);
    });

    it('leaves on the screen reader\'s escape the way Up does: saving first', async () => {
        const onClose = jest.fn();
        const { client, ui } = open({}, { initialView: 'edit', onClose, autosaveMs: 60_000 });
        await render(ui);
        await typeInEditor(MINE);
        await fireEvent(screen.getByTestId('document-view'), 'accessibilityEscape');
        await waitFor(() => expect(onClose).toHaveBeenCalled(), WAIT);
        expect(client.artifactSaves).toEqual([{ sessionId: CHAT, path: PLAN, content: MINE, baseVersion: 'v1' }]);
    });

    it('asks before leaving text it cannot save, and keeps it for the next open', async () => {
        keepUnsavedDocument(CHAT, PLAN, { text: MINE, base: 'v0' });
        const onClose = jest.fn();
        const { ui } = open({}, { initialView: 'edit', onClose });
        await render(ui);
        expect(await screen.findByText(t('docPane.conflict.message'), {}, WAIT)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('document-back'));
        expect(await screen.findByText(t('mobileApp.docEdit.leave.title'), {}, WAIT)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('document-leave-stay'));
        expect(onClose).not.toHaveBeenCalled();
        // The screen is hidden from assistive tech until the sheet has gone.
        await fireEvent.press(await screen.findByTestId('document-back', {}, WAIT));
        await fireEvent.press(await screen.findByTestId('document-leave-go', {}, WAIT));
        expect(onClose).toHaveBeenCalled();
        await screen.unmount();
        // Still typed over the older file, so reopening asks again instead of saving over the newer one.
        expect(takeUnsavedDocument(CHAT, PLAN)).toEqual({ text: MINE, base: 'v0' });
    });

    it.each(['edit', 'edit-merged', 'edit-unavailable'] as const)('keeps only Up, the title and Copy in the header, and the status on its own line, in %s', async (state) => {
        await render(<DocumentScenes state={state} />);
        const title = await screen.findByTestId('document-title', {}, WAIT);
        expect(title.props.numberOfLines).toBe(2);
        expect(title.props.ellipsizeMode).toBe('middle');
        expect(stripIsolates(([] as unknown[]).concat(title.props.children).join(''))).toBe('trip-plan-lisbon-2027.md');
        // The header is the nearest view holding both Up and the title.
        let header = screen.getByTestId('document-back').parent;
        while (header && !within(header).queryByTestId('document-title')) header = header.parent;
        expect(header).toBeTruthy();
        expect(within(header!).queryByTestId('document-status')).toBeNull();
        expect(within(header!).getByTestId('document-copy')).toBeTruthy();
    });

    it('shows the full status text in a polite line under the header', async () => {
        await render(<DocumentScenes state="edit-merged" />);
        const line = await screen.findByTestId('document-status', {}, WAIT);
        expect(line.props.accessibilityLiveRegion).toBe('polite');
        expect(within(line).getByText(t('docPane.status.merged'))).toBeTruthy();
    });
});

describeNative('Copy on a document with nothing in it', () => {
    it('says there is nothing to copy yet instead of staying disabled', async () => {
        const { ui } = open({ artifactContent: { [KEY]: doc('') } });
        await render(ui);
        await fireEvent.press(await screen.findByTestId('document-copy', {}, WAIT));
        expect(await screen.findByText(t('mobileApp.docs.nothingToCopy'), {}, WAIT)).toBeTruthy();
    });
});
