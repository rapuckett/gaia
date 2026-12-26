// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { isolate } from '@webui/i18n/registry';
import { middleTruncate } from '@webui/utils/format';

import type { TurnChanges as Turn } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider, breakPath, useTheme } from '@/ui';

import { TurnChanges } from './TurnChanges';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const t = translator('en');
const turn: Turn = {
    turn_id: 't1',
    session_id: 's1',
    message_id: 7,
    started_at: '2026-11-15T00:00:00Z',
    finished_at: '2026-11-15T00:01:00Z',
    restored_at: null,
    files: [{ path: '/work/a.txt', change: 'edited', tool: 'write_file' }],
    untracked: [],
    incomplete: false,
};

function Probe({ onColors }: { onColors: (c: { warning: string; danger: string }) => void }) {
    const { colors } = useTheme();
    onColors({ warning: colors.accentYellowDim, danger: colors.dangerDim });
    return null;
}

const refusal = (status: number, code: string) =>
    new GaiaApiError(status, "the PC's own words", undefined, undefined, { status: code, message: "the PC's own words", restored: [], removed: [] });

async function undoAgainst(error: GaiaApiError) {
    const client = createFakeClient({ turnChanges: { s1: [turn] }, undoConflict: error });
    let colors = { warning: '', danger: '' };
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <Probe onColors={(c) => (colors = c)} />
                    <TurnChanges sessionId="s1" messageId={7} />
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await fireEvent.press(await screen.findByTestId('turn-changes-undo'));
    await fireEvent.press(screen.getByTestId('turn-changes-confirm'));
    const notice = await screen.findByTestId('turn-changes-message');
    const fill = () => StyleSheet.flatten(notice.props.style).backgroundColor;
    return { client, fill, colors: () => colors };
}

(Platform.OS === 'web' ? describe.skip : describe)('Undo this turn, refused', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it.each([
        [403, 'undo_outside_folders', 'changes.undoOutsideFolders'],
        [403, 'undo_force_on_pc', 'changes.undoForceOnPc'],
        [409, 'undo_unsafe_record', 'changes.undoUnsafeRecordShort'],
    ] as const)('%i %s is said in amber, in our words, and Undo stays usable', async (status, code, key) => {
        const { client, fill, colors } = await undoAgainst(refusal(status, code));
        screen.getByText(t(key));
        expect(screen.queryByText("the PC's own words")).toBeNull();
        expect(fill()).toBe(colors().warning);
        expect(screen.queryByTestId('turn-changes-force')).toBeNull();
        expect(client.undone).toEqual([{ sessionId: 's1', turnId: 't1' }]);
        await fireEvent.press(screen.getByTestId('turn-changes-undo'));
        screen.getByTestId('turn-changes-confirm');
    });

    it("says a refusal in the app's language", async () => {
        useLocaleStore.getState().setLocale('ar');
        await undoAgainst(refusal(403, 'undo_outside_folders'));
        screen.getByText(translator('ar').bare('changes.undoOutsideFolders'), { exact: false });
    });

    it('shows a status it does not know as an ordinary failure, in red', async () => {
        const { fill, colors } = await undoAgainst(refusal(403, 'undo_something_new'));
        screen.getByText(t('mobileApp.error.httpNoDetail'));
        screen.getByText("the PC's own words");
        expect(fill()).toBe(colors().danger);
    });

    it('after a conflict says in amber that it has to be finished on the PC, offers to keep the changes, and names the files under Details', async () => {
        const sentenceFromPc = '2 file(s) changed: /work/a.txt. Nothing was restored.';
        const long = 'a-very-long-quarterly-report-name-edited-by-hand.txt';
        const conflict = new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict', conflicts: [{ path: '/work/a.txt', reason: 'edited' }, { path: `C:\\work\\${long}`, reason: 'edited' }] });
        const { client, fill, colors } = await undoAgainst(conflict);
        screen.getByText(t.compose((say) => `${say('mobileApp.changes.undoTurnConflict')} ${say('changes.undoForceOnPc')}`));
        expect(fill()).toBe(colors().warning);
        expect(screen.queryByTestId('turn-changes-force')).toBeNull();
        expect(screen.queryByText(t('chg.undoAnyway'))).toBeNull();
        expect(screen.queryByTestId('turn-changes-details-text')).toBeNull();
        await fireEvent.press(screen.getByTestId('turn-changes-details-toggle'));
        const list = within(await screen.findByTestId('turn-changes-details-text'));
        list.getByText(isolate('a.txt', 'ltr'));
        list.getByText(isolate(middleTruncate(long), 'ltr'));
        list.getByLabelText(long);
        expect(screen.queryByText(sentenceFromPc)).toBeNull();
        expect(client.undone).toEqual([{ sessionId: 's1', turnId: 't1' }]);

        await fireEvent.press(screen.getByTestId('turn-changes-keep'));
        expect(screen.queryByTestId('turn-changes-message')).toBeNull();
        screen.getByTestId('turn-changes-undo');
    });

    it('shows the PC sentence whole under Details when the conflict has no list of files', async () => {
        const sentenceFromPc = 'You changed /work/reports/a.txt since. Nothing was restored.';
        await undoAgainst(new GaiaApiError(409, sentenceFromPc, undefined, undefined, { status: 'conflict' }));
        expect(screen.queryByTestId('turn-changes-details-text')).toBeNull();
        await fireEvent.press(screen.getByTestId('turn-changes-details-toggle'));
        const detail = await screen.findByTestId('turn-changes-details-text');
        expect(detail.props.children).toBe(breakPath(sentenceFromPc));
        expect(detail.props.accessibilityLabel).toBe(sentenceFromPc);
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('Incomplete turn notice', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it("keeps the PC's descriptions in the LTR detail, out of the Arabic message", async () => {
        useLocaleStore.getState().setLocale('ar');
        const incomplete: Turn = {
            ...turn,
            files: [],
            incomplete: true,
            untracked: [
                { kind: 'run_python', detail: 'save totals to totals.csv', paths: [] },
                { kind: 'run_python', detail: 'write the chart', paths: [] },
                { kind: 'run_python', detail: 'write the chart', paths: [] },
            ],
        };
        const client = createFakeClient({ turnChanges: { s1: [incomplete] } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );

        await fireEvent.press(await screen.findByTestId('turn-changes-untracked-chip'));
        const detail = await screen.findByText('save totals to totals.csv; write the chart \u00d72');
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
        expect(screen.queryByText(/write the chart/, { exact: false })).toBe(detail);
        expect(screen.queryByText(/No description/)).toBeNull();
    });

    it('puts the English after the whole Arabic chip, not inside it', async () => {
        useLocaleStore.getState().setLocale('ar');
        const untracked = [{ kind: 'shell', detail: 'ls', paths: [] }, { kind: 'shell', detail: 'pwd', paths: [] }];
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({ turnChanges: { s1: [{ ...turn, incomplete: true, untracked }] } })}>
                    <ThemeProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByTestId('turn-changes-untracked-chip')).toHaveTextContent(/^[^(]*\(2 commands outside Undo\)[^(]*$/);
    });

    it('folds the warning into one chip that opens to the sentence and the grouped list', async () => {
        const incomplete: Turn = {
            ...turn,
            incomplete: true,
            untracked: [
                { kind: 'shell', detail: 'rm -rf build', paths: [] },
                { kind: 'shell', detail: 'ls', paths: [] },
            ],
        };
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({ turnChanges: { s1: [incomplete] } })}>
                    <ThemeProvider>
                        <TurnChanges sessionId="s1" messageId={7} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByText(/outside Undo/);
        expect(screen.queryByText(/Undo only restores files/)).toBeNull();
        await fireEvent.press(screen.getByTestId('turn-changes-untracked-chip'));
        expect(await screen.findByText(/Undo only restores files/)).toBeTruthy();
        expect(screen.getByText(/rm -rf build/)).toBeTruthy();
    });
});
