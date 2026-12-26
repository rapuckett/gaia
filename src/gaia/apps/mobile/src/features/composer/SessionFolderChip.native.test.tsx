// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SessionEnvironment } from '@webui/types/sessionPanel';

import { useSessionEnvironment } from '@/data';
import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import { SessionFolderChip } from './FolderChip';

jest.mock('@/data', () => ({ ...jest.requireActual('@/data'), useSessionEnvironment: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type EnvFolder = SessionEnvironment['folders'][number];
const entry = (path: string, source: EnvFolder['source'], kind: EnvFolder['kind'] = 'folder'): EnvFolder => ({ path, name: null, kind, source, removable: source === 'added' });
const OWN = entry('/Users/me/.gaia/documents', 'gaia_documents');
const WORKING = entry('C:\\Users\\me\\Work\\gaia', 'working_folder');
const HARBOR = entry('/Users/me/Documents/Harbor Coffee', 'added');
const PERMITS = entry('/Users/me/Documents/Permits', 'added');

const t = translator('en');
const picked = (f: EnvFolder) => t('folderChip.picked', { path: f.path });
const worksIn = (f: EnvFolder) => t('folderChip.worksIn', { path: f.path });
const label = (...names: string[]) => t('folderChip.show', { name: names.join(', ') });

async function mount(folders: EnvFolder[] | undefined, onOpen = jest.fn()) {
    jest.mocked(useSessionEnvironment).mockReturnValue({ data: folders ? { folders } : undefined } as never);
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <UIProvider>
                <SessionFolderChip sessionId="s1" onOpen={onOpen} />
            </UIProvider>
        </SafeAreaProvider>,
    );
    return onOpen;
}

// The chip's off-screen measuring copy is hidden from these queries, so each text is found once.
describeNative('SessionFolderChip', () => {
    it('shows a folder the user added when there is no working folder', async () => {
        const onOpen = await mount([OWN, HARBOR]);
        const chip = screen.getByTestId('session-folder-chip');
        expect(screen.getByText('Harbor Coffee')).toBeTruthy();
        expect(screen.queryByTestId('session-folder-chip-count')).toBeNull();
        expect(chip.props.accessibilityLabel).toBe(label('Harbor Coffee'));
        expect(chip.props.accessibilityHint).toBe(picked(HARBOR));
        await fireEvent.press(chip);
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('shows the working folder by name, on Windows paths too', async () => {
        await mount([OWN, WORKING]);
        const chip = screen.getByTestId('session-folder-chip');
        expect(screen.getByText('gaia')).toBeTruthy();
        expect(chip.props.accessibilityLabel).toBe(label('gaia'));
        expect(chip.props.accessibilityHint).toBe(worksIn(WORKING));
    });

    it('puts the added folder before the working folder, with a count of the rest', async () => {
        await mount([WORKING, HARBOR]);
        const chip = screen.getByTestId('session-folder-chip');
        expect(screen.getByText('Harbor Coffee')).toBeTruthy();
        expect(screen.getByTestId('session-folder-chip-count')).toHaveTextContent('+1');
        expect(chip.props.accessibilityLabel).toBe(label('Harbor Coffee', 'gaia'));
        expect(chip.props.accessibilityHint).toBe(`${picked(HARBOR)}\n${worksIn(WORKING)}`);
    });

    it('counts several added folders and names them all', async () => {
        await mount([WORKING, HARBOR, PERMITS]);
        expect(screen.getByTestId('session-folder-chip-count')).toHaveTextContent('+2');
        expect(screen.getByTestId('session-folder-chip').props.accessibilityLabel).toBe(label('Harbor Coffee', 'Permits', 'gaia'));
    });

    it('cuts a long name, never the count', async () => {
        await mount([entry(`/Users/me/${'Quarterly planning '.repeat(5)}`, 'added'), WORKING]);
        expect(screen.getByText(/^Quarterly planning/).props.numberOfLines).toBe(1);
        const styleOf = (node: { parent: unknown }) => (node.parent as { props: { style?: Record<string, unknown> } }).props.style;
        expect(styleOf(screen.getByText(/^Quarterly planning/))).toMatchObject({ flexShrink: 1, maxWidth: expect.any(Number) });
        expect(styleOf(screen.getByTestId('session-folder-chip-count'))).toEqual({ flexShrink: 0 });
    });

    it.each([
        ['before the chat environment is known', undefined],
        ['with no folder the user chose', [OWN, entry('/Users/me/Downloads', 'approved'), entry('/Users/me/a.pdf', 'added', 'file')]],
    ])('is hidden %s', async (_, folders) => {
        await mount(folders);
        expect(screen.queryByTestId('session-folder-chip')).toBeNull();
    });
});
