// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { stripIsolates } from '@webui/i18n/registry';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { sessionChangesKeys } from '@/data/sessionChanges';
import { turnChangesKeys } from '@/data/turnChanges';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { ChangesSection } from '../session-panel/ChangesSection';
import { TurnChanges } from './TurnChanges';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const EDITED = { path: '/work/reports/a.txt', change: 'edited', tool: null, turn_start: 'restore' };
const CREATED = { path: '/work/reports/new.txt', change: 'created', tool: null, turn_start: 'remove' };
const PLAIN = { path: '/work/reports/plain.txt', change: 'edited', tool: null, turn_start: null };
const AT_HOME = { ...EDITED, path: '[your home folder]/Documents/budget.csv' };
const KEPT = '/work/GAIA home/snapshots/s1/t1/kept';
const RESULT = { turn_id: 't1', turn_ids: ['t1'], restored: [EDITED.path, PLAIN.path], removed: [], brought_back: [], unchanged: 0, kept_folders: [], kept_copies: [`${KEPT}/a.txt`], untracked: [], incomplete: false };

// As restore_turn and restore_session in agents/base/file_snapshots.py word them.
const REFUSALS = { turn: 'A selected file is not in this turn. Nothing was restored.', chat: 'No separate original for a selected file. Nothing was restored.' };
/** An unknown original as this PC sends it, and as an older one does. */
const unknownOriginal = {
    status: (kind: keyof typeof REFUSALS) => jsonResponse({ detail: { status: 'undo_unknown_original', message: REFUSALS[kind] } }, 409),
    sentence: (kind: keyof typeof REFUSALS) => jsonResponse({ detail: REFUSALS[kind] }, 409),
};

type File = { path: string; change: string; turn_start?: string | null };

const VIEWS = {
    turn: { view: <TurnChanges sessionId="s1" messageId={7} />, url: '/api/sessions/s1/changes/t1/undo', open: 'turn-changes-undo', confirm: 'turn-changes-confirm', box: 'turn-changes-original', onPc: 'turn-changes-original-on-pc', again: 'turn-changes-again', changed: 'turn-changes-changed', message: 'turn-changes-message', partial: 'turn-changes-partial', loadError: 'turn-changes-load-error', key: turnChangesKeys.chat('s1') },
    chat: { view: <ChangesSection sessionId="s1" live={false} />, url: '/api/sessions/s1/changes/undo', open: 'changes-undo-all', confirm: 'changes-undo-confirm', box: 'changes-original', onPc: 'changes-original-on-pc', again: 'changes-undo-again', changed: 'changes-undo-changed', message: 'changes-undo-message', partial: 'changes-undo-partial', loadError: 'changes-error', key: sessionChangesKeys.total('s1') },
} as const;

/** One PC over real requests: `pc.files` is what it lists, `pc.answer` what it says to an undo. */
async function open(kind: keyof typeof VIEWS, files: File[]) {
    const v = VIEWS[kind];
    const pc = { files, answer: () => jsonResponse(RESULT), unreadable: false };
    const { fetch, calls } = createRecordingFetch(({ url, method }) => {
        if (method === 'POST') return pc.answer();
        if (pc.unreadable) return jsonResponse({ detail: 'database is locked' }, 500);
        if (url.endsWith('/changes')) return jsonResponse({ turns: [{ turn_id: 't1', session_id: 's1', message_id: 7, started_at: '', finished_at: '', restored_at: null, files: pc.files, untracked: [], incomplete: false }] });
        if (url.endsWith('/changes/git')) return jsonResponse({ available: false, repos: [] });
        return jsonResponse({
            files: pc.files.map((f) => ({ unified: '', binary: false, too_large: false, truncated: false, additions: 1, deletions: 0, before_size: 1, after_size: 2, message_ids: [7], changed_since: null, ...f })),
            totals: { files: pc.files.length, additions: 1, deletions: 0, uncounted: 0 },
            turns: 1,
            pending: false,
            untracked: [],
            incomplete: false,
        });
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch })}>
                <ThemeProvider>{v.view}</ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await fireEvent.press(await screen.findByTestId(v.open));
    const posts = () => calls.filter((c) => c.method === 'POST').map((c) => ({ path: c.url.replace('http://192.168.1.20:4200', ''), body: JSON.parse(c.body!) }));
    return { v, pc, posts, tick: (f: File) => fireEvent.press(screen.getByTestId(`${v.box}-option-${f.path}`)), undo: () => fireEvent.press(screen.getByTestId(v.confirm)), reread: () => act(async () => void (await queryClient.invalidateQueries({ queryKey: v.key }))) };
}

const shownText = (root: unknown) => {
    const text: string[] = [];
    type Node = { children: (Node | string)[] };
    const walk = (node: Node | string) => (typeof node === 'string' ? text.push(node) : node.children.forEach(walk));
    walk(root as Node);
    return text.join('');
};
const shown = (testID: string) => stripIsolates(shownText(screen.getByTestId(testID))).replace(/\u200B/g, '');

describeNative.each(['turn', 'chat'] as const)('Undo of files that also changed while GAIA worked: %s', (kind) => {
    beforeEach(() => useLocaleStore.getState().setLocale(null));

    it('starts with nothing ticked, and sends no choice when nothing is', async () => {
        const { v, posts, undo } = await open(kind, [EDITED, PLAIN]);
        const boxes = screen.getAllByRole('checkbox');
        expect(boxes).toHaveLength(1);
        expect(boxes[0]).not.toBeChecked();
        screen.getByText(t(kind === 'turn' ? 'turnChanges.versions' : 'chg.versions'));
        await undo();
        await screen.findByTestId(v.message);
        expect(posts()).toEqual([{ path: v.url, body: {} }]);
    });

    it('sends exactly the ticked files, and not one that was unticked again', async () => {
        const third = { ...EDITED, path: '/work/reports/c.txt' };
        const { v, posts, undo, tick } = await open(kind, [EDITED, PLAIN, CREATED, third]);
        await tick(EDITED);
        await tick(CREATED);
        await tick(third);
        await tick(EDITED);
        expect(screen.getByTestId(`${v.box}-option-${CREATED.path}`)).toBeChecked();
        expect(screen.getByTestId(`${v.box}-option-${EDITED.path}`)).not.toBeChecked();
        await undo();
        await screen.findByTestId(v.message);
        expect(posts()).toEqual([{ path: v.url, body: { original_paths: [CREATED.path, third.path] } }]);
    });

    it('names the file in each box, by what ticking it does', async () => {
        await open(kind, [EDITED, CREATED]);
        const names = screen.getAllByRole('checkbox').map((box) => stripIsolates(box.props.accessibilityLabel));
        expect(names).toEqual([`Restore the original file. ${EDITED.path}`, `Remove this new file. ${CREATED.path}`]);
    });

    it('keeps a name that fits its row whole at the largest text', async () => {
        atFontScale(AX_FONT_SCALE);
        const path = '/work/reports/q3-summary.md';
        await open(kind, [{ ...EDITED, path }]);
        const box = within(screen.getByRole('checkbox'));
        // What a 375 pt screen leaves beside the box.
        await fireEvent(box.getByLabelText(path), 'layout', { nativeEvent: { layout: { width: 287 } } });
        box.getByText(/q3\u2011summary\.md/);
        jest.restoreAllMocks();
    });

    it('draws the file under what ticking it does, whole, growing as far as the label', async () => {
        await open(kind, [EDITED]);
        const box = within(screen.getByRole('checkbox'));
        box.getByText('Restore the original file');
        const file = box.getByText(/a\.txt/);
        expect(stripIsolates(shownText(file)).replace(/\u200B/g, '')).toBe('a.txt \u00b7 /work/reports');
        expect(file.props.numberOfLines).toBeUndefined();
        for (const line of [box.getByText('Restore the original file'), file]) expect(line.props.maxFontSizeMultiplier).toBe(TITLE_MAX_FONT_SCALE);
    });

    it('starts over unticked when it is closed and opened again', async () => {
        const { v, tick } = await open(kind, [EDITED]);
        await tick(EDITED);
        await fireEvent.press(screen.getByText(t('mobileApp.changes.cancel')));
        await fireEvent.press(screen.getByTestId(v.open));
        expect(screen.getByRole('checkbox')).not.toBeChecked();
    });

    it('asks an older PC for no originals, and asks again when its list changes', async () => {
        const old = [{ path: EDITED.path, change: 'edited' }];
        const { v, pc, posts, undo, reread } = await open(kind, old);
        expect(screen.queryByRole('checkbox')).toBeNull();
        pc.files = [...old, { path: PLAIN.path, change: 'edited' }];
        await reread();
        await screen.findByTestId(v.changed);
        expect(screen.queryByTestId(v.confirm)).toBeNull();
        expect(posts()).toEqual([]);
        await fireEvent.press(screen.getByTestId(v.again));
        expect(screen.queryByRole('checkbox')).toBeNull();
        pc.answer = () => jsonResponse({ ...RESULT, kept_copies: undefined });
        await undo();
        await screen.findByTestId(v.message);
        expect(posts()).toEqual([{ path: v.url, body: {} }]);
        expect(shown(v.message)).toBe('Put back 2 files: 2 restored.');
    });

    it('asks again with nothing ticked when the list changes under the question, and sends nothing meanwhile', async () => {
        const { v, pc, posts, undo, tick, reread } = await open(kind, [EDITED]);
        await tick(EDITED);
        pc.files = [EDITED, CREATED];
        await reread();
        await screen.findByTestId(v.changed);
        expect(screen.queryByTestId(v.confirm)).toBeNull();
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(posts()).toEqual([]);
        await fireEvent.press(screen.getByTestId(v.again));
        for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
        await tick(CREATED);
        await undo();
        await screen.findByTestId(v.message);
        expect(posts()).toEqual([{ path: v.url, body: { original_paths: [CREATED.path] } }]);
    });

    it('keeps the ticks when the same list is read again', async () => {
        const { tick, reread } = await open(kind, [EDITED]);
        await tick(EDITED);
        await reread();
        expect(screen.getByRole('checkbox')).toBeChecked();
    });

    it('sends a file in the home folder back by the path the PC showed', async () => {
        const { v, posts, undo, tick } = await open(kind, [EDITED, AT_HOME]);
        expect(screen.queryByTestId(v.onPc)).toBeNull();
        await tick(AT_HOME);
        await undo();
        await screen.findByTestId(v.message);
        expect(posts()).toEqual([{ path: v.url, body: { original_paths: [AT_HOME.path] } }]);
    });

    it('lists a path several files are shown with once, with their number and where to choose', async () => {
        const plainTwin = { ...AT_HOME, turn_start: null };
        for (const twins of [[AT_HOME], [plainTwin], [plainTwin, AT_HOME]]) {
            const { v, posts, undo, tick } = await open(kind, [EDITED, AT_HOME, ...twins]);
            expect(screen.getAllByRole('checkbox')).toHaveLength(1);
            const note = within(screen.getByTestId(v.onPc));
            expect(note.queryByText(t('mobileApp.changes.originalOnPc'))).toBeNull();
            expect(note.getAllByLabelText(AT_HOME.path)).toHaveLength(1);
            for (const line of [note.getByText(/budget\.csv/), note.getByText(/look the same/)]) expect(line.props.maxFontSizeMultiplier).toBe(TITLE_MAX_FONT_SCALE);
            expect(shown(v.onPc)).toBe(`budget.csv \u00b7 [your\u00a0home\u00a0folder]/Documents${twins.length + 1} files look the same on your phone. Undo on your PC to choose between them.`);
            await tick(EDITED);
            await undo();
            await screen.findByTestId(v.message);
            expect(posts()).toEqual([{ path: v.url, body: { original_paths: [EDITED.path] } }]);
            await screen.unmount();
        }
    });

    it.each(['status', 'sentence'] as const)('says the PC could not match a ticked file, and stops offering it: by its %s', async (by) => {
        const { v, pc, posts, undo, tick } = await open(kind, [EDITED, AT_HOME]);
        await tick(EDITED);
        await tick(AT_HOME);
        pc.answer = () => unknownOriginal[by](kind);
        await undo();
        await screen.findByText(t('mobileApp.changes.originalRefused'));
        expect(screen.queryByText(REFUSALS[kind])).toBeNull();
        pc.answer = () => jsonResponse(RESULT);
        await fireEvent.press(await screen.findByTestId(v.open));
        const note = within(screen.getByTestId(v.onPc));
        note.getByText(t('mobileApp.changes.originalOnPc'));
        note.getByLabelText(AT_HOME.path);
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        await tick(EDITED);
        await undo();
        await screen.findByText(/The other version is saved/);
        expect(posts().map((p) => p.body)).toEqual([{ original_paths: [EDITED.path, AT_HOME.path] }, { original_paths: [EDITED.path] }]);
    });

    it('keeps what the last attempt said above the choices until the new one ends', async () => {
        const { v, pc, undo, tick } = await open(kind, [EDITED, AT_HOME]);
        await tick(AT_HOME);
        pc.answer = () => unknownOriginal.status(kind);
        await undo();
        const note = await screen.findByTestId(v.message);
        await fireEvent.press(await screen.findByTestId(v.open));
        // The same view: opening the question doesn't draw the note anew.
        expect(screen.getByTestId(v.message)).toBe(note);
        const order = JSON.stringify(screen.toJSON());
        const question = t(kind === 'turn' ? 'mobileApp.changes.confirm.other' : 'chg.versions', { n: 2 });
        const places = [`["${question}"]`, `"testID":"${v.message}"`, `"testID":"${v.box}-option-`].map((part) => order.indexOf(part));
        expect(places).not.toContain(-1);
        expect(places).toEqual([...places].sort((a, b) => a - b));

        let answer: (response: Response) => void = () => undefined;
        pc.answer = (() => new Promise<Response>((resolve) => (answer = resolve))) as unknown as typeof pc.answer;
        await undo();
        screen.getByText(t('mobileApp.changes.originalRefused'));
        await act(async () => answer(jsonResponse(RESULT) as unknown as Response));
        await screen.findByText(/The other version is saved/);
        expect(screen.queryByText(t('mobileApp.changes.originalRefused'))).toBeNull();
        expect(screen.getAllByTestId(v.message)).toHaveLength(1);
    });

    it('keeps the result and the copies\u2019 folder when the list can\u2019t be read again', async () => {
        const { v, pc, undo } = await open(kind, [EDITED]);
        pc.unreadable = true;
        await undo();
        await screen.findByTestId(v.loadError);
        expect(shown(v.message)).toContain(`The other version is saved in ${KEPT}`);
        expect(screen.queryByTestId(v.open)).toBeNull();
    });

    it('says in full where the other version is saved', async () => {
        const { v, undo } = await open(kind, [EDITED, PLAIN]);
        await undo();
        await screen.findByTestId(v.message);
        expect(shown(v.message)).toBe(`Put back 2 files: 2 restored. The other version is saved in ${KEPT} for as long as undo history is kept.`);
        const line = screen.getByText(/The other version is saved/);
        expect(line.props.numberOfLines).toBeUndefined();
        expect(StyleSheet.flatten(line.props.style).overflow).not.toBe('hidden');
    });

    it('says any other refusal in the PC\u2019s words, and can be tried again', async () => {
        const { v, pc, posts, undo, tick, reread } = await open(kind, [EDITED]);
        await tick(EDITED);
        pc.answer = () => jsonResponse({ detail: 'GAIA is still working in this chat. Undo once it finishes.' }, 409);
        pc.files = [PLAIN];
        await undo();
        await screen.findByText('GAIA is still working in this chat. Undo once it finishes.');
        await reread();
        await fireEvent.press(await screen.findByTestId(v.open));
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(posts()).toHaveLength(1);
    });

    it('lists what a part-way undo left, with the choice sent once', async () => {
        const { v, pc, posts, undo, tick } = await open(kind, [EDITED, PLAIN]);
        await tick(EDITED);
        pc.answer = () => jsonResponse({ detail: { status: 'undo_partial', message: 'Undo failed.', put_back: 1, total: 2, not_changed: [PLAIN.path] } }, 409);
        await undo();
        await screen.findByTestId(v.partial);
        screen.getByText("GAIA put back 1 of 2 files. These weren't changed:");
        expect(posts()).toEqual([{ path: v.url, body: { original_paths: [EDITED.path] } }]);
        screen.getByTestId(v.open);
    });

    it('keeps names left to right in Arabic', async () => {
        useLocaleStore.getState().setLocale('ar');
        await open(kind, [EDITED]);
        const line = within(screen.getByRole('checkbox')).getByText(/a\.txt/);
        expect(StyleSheet.flatten(line.props.style)).toMatchObject({ writingDirection: 'ltr' });
        // The folder is part of the same left-to-right line.
        within(line).getByText(/reports/);
    });
});
