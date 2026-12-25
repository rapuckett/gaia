// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Alert, Linking, Platform } from 'react-native';

import { useDemoStore } from '@/state/demo';

import { useReportAnswer } from './useReportAnswer';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.2.3' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('Report this answer', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        useDemoStore.setState(useDemoStore.getInitialState());
    });

    it('opens a mail draft straight away, with nothing in between', async () => {
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        const { result } = await renderHook(() => useReportAnswer('Two.', 'glm'));
        await act(async () => result.current.report());
        expect(open).toHaveBeenCalledWith(expect.stringMatching(/^mailto:support@extropolis\.ai\?subject=GAIA%20answer%20report&body=/));
        expect(alert).not.toHaveBeenCalled();
        expect(decodeURIComponent(open.mock.calls[0]![0])).not.toContain('demo');
    });

    it.each([['a real chat', 'off'], ['the demo', 'on']] as const)('offers to copy the report when no mail app takes it, in %s', async (_where, phase) => {
        useDemoStore.setState({ phase });
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no app'));
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        const { result } = await renderHook(() => useReportAnswer('Two.', 'glm'));
        await act(async () => result.current.report());
        const [title, message, buttons] = alert.mock.calls[0]!;
        expect(title).toBe('No email app is set up.');
        expect(message).toBe('support@extropolis.ai');
        expect(buttons!.map((b) => b.text)).toEqual(['Cancel', 'Copy the report']);
        expect(result.current.copied).toBe(false);
        await act(async () => buttons![1]!.onPress!());
        expect(result.current.copied).toBe(true);
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith(expect.stringContaining('The answer:\nTwo.'));
        const copied = jest.mocked(Clipboard.setStringAsync).mock.lastCall![0];
        expect(copied.includes('This answer came from the GAIA demo.')).toBe(phase === 'on');
    });
});
