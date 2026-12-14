// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import type { StreamEvent } from '@/api/client.types';
import { translator } from '@/i18n/useT';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';

import { StoppedNote } from '../EndingNotes';
import { ActivityTimeline } from './ActivityTimeline';
import { stepsFromEvents } from './stepsFromEvents';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const LONG = `Downloaded the speech model, one time only. ${'It now runs on this PC. '.repeat(6)}`.trim();

type Node = { parent: Node | null; props: Record<string, unknown> };

// The row that holds the mark must align to its start, so the mark is never centered on the whole text block.
function rowAlignOf(box: Node): unknown {
    for (let n = box.parent; n; n = n.parent) {
        const align = StyleSheet.flatten(n.props.style as never)?.alignItems;
        if (align !== undefined) return align;
    }
    return undefined;
}

function expectFirstLineMark(row: Node, inset: number) {
    const box = within(row as never).getByTestId('first-line');
    const style = StyleSheet.flatten(box.props.style);
    expect(style.marginTop).toBe(inset);
    expect(style.minHeight).toBeGreaterThan(0);
    expect(style.justifyContent).toBe('center');
    expect(rowAlignOf(box as unknown as Node)).toBe('flex-start');
}

describeNative('hand-built rows in the chat put their icon on the first line of a wrapped label', () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([
        ['default text', 1],
        ['large text', AX_FONT_SCALE],
    ])('a kept activity step at %s', async (_name, scale) => {
        if (scale !== 1) atFontScale(scale);
        const events = [
            { type: 'status', status: 'working', phase: 'speech_model_download', message: 'Downloading the speech model, one time (2.4 GB)' },
            { type: 'status', status: 'working', phase: 'speech_model_downloaded', message: LONG },
            { type: 'tool_start', tool: 'transcribe_media', detail: 'path: a.wav', narration: 'Transcribing a.wav' },
            { type: 'tool_result', success: true, summary: 'done' },
        ] as StreamEvent[];
        const steps = stepsFromEvents(events, translator('en'));
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByRole('button'));
        expect(screen.getByText(LONG)).toBeTruthy();
        expectFirstLineMark(screen.getByTestId('kept-step') as unknown as Node, 0);
    });

    it('the stopped note, with a long reason', async () => {
        atFontScale(AX_FONT_SCALE);
        await render(<StoppedNote stop={{ state: 'unconfirmed' }} />, { wrapper: ThemeProvider });
        expectFirstLineMark(screen.getByTestId('stopped-note') as unknown as Node, 0);
    });
});
