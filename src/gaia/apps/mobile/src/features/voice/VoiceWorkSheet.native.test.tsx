// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen, within } from '@testing-library/react-native';
import type { AgentStep } from '@webui/types';
import { Platform } from 'react-native';

import { useVoiceStore, VOICE_START, type VoiceLogRow } from '@/state/voice';
import { SheetScope, ThemeProvider } from '@/ui';

import { VoiceWorkSheet } from './VoiceWorkSheet';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
// Glyphs that can be found and whose color can be read.
jest.mock('lucide-react-native', () => new Proxy({ __esModule: true }, {
    get: (target: Record<string | symbol, unknown>, name) =>
        name in target ? target[name] : (props: { color: string }) =>
            jest.requireActual('react').createElement(jest.requireActual('react-native').View, { testID: `icon-${String(name)}`, color: props.color }),
}));

const step = (end: Partial<AgentStep>): AgentStep => ({ id: 1, type: 'tool', label: 'Tool', tool: 'run_shell_command', active: false, timestamp: 1, ...end });
const ran = (label: string, result: string, end: Partial<AgentStep>): VoiceLogRow =>
    ({ id: 1, kind: 'tool', text: '', tool: 'run_shell_command', label, result, done: true, ok: false, step: step(end) });

async function show(row: VoiceLogRow) {
    useVoiceStore.setState({ ...VOICE_START, log: [row] });
    await render(<ThemeProvider><SheetScope><VoiceWorkSheet open onClose={jest.fn()} /></SheetScope></ThemeProvider>);
}

// The sheet's own close button is a cross too: look inside the step's row.
const cross = () => within(screen.getByTestId('voice-log-tool')).getByTestId('icon-X', { includeHiddenElements: true }).props.color as string;
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('VoiceWorkSheet tool steps', () => {
    let failedCross = '';

    it.each([
        ['failed', 'Failed: Deleting notes.txt', { success: false }],
        ['timed out', 'Timed out: Deleting notes.txt', { timedOut: true }],
    ])('a step that %s keeps its raw line and a danger cross', async (_, label, end) => {
        await show(ran(label, 'rm: notes.txt: No such file', end));
        expect(screen.getByText('rm: notes.txt: No such file')).toBeTruthy();
        failedCross = cross();
    });

    it('a step you declined is only the plain sentence, with a muted cross', async () => {
        await show(ran('You declined: Deleting notes.txt', 'denied: declined by the user', { declined: true }));
        // The name is drawn left to right, between invisible marks.
        expect(screen.getByText('You declined: Deleting \u2066notes.txt\u2069')).toBeTruthy();
        expect(screen.queryByText('denied: declined by the user')).toBeNull();
        expect(cross()).not.toBe(failedCross);
        expect(screen.queryByLabelText(/failed/i)).toBeNull();
    });
});
