// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { FakeVoiceNative } from './fakeVoiceNative';
import { VoiceModal } from './VoiceModal';

const mockScreen = { sheetOpen: false, onClose: null as (() => void) | null };
const mockModal: { props: { onRequestClose(): void; onDismiss?(): void } | null } = { props: null };

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: (props: { onRequestClose(): void; onDismiss?(): void; children?: React.ReactNode }) => {
        mockModal.props = props;
        return props.children ?? null;
    },
}));

jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { push: jest.fn() } }));
jest.mock('./VoiceMode', () => ({
    VoiceMode: (props: { backStepRef: { current: (() => boolean) | null }; onClose: () => void }) => {
        mockScreen.onClose = props.onClose;
        props.backStepRef.current = () => {
            if (!mockScreen.sheetOpen) return false;
            mockScreen.sheetOpen = false;
            return true;
        };
        return null;
    },
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

async function mount() {
    const onClose = jest.fn();
    const composer = { current: { focus: jest.fn() } };
    await render(<VoiceModal chatId="c1" open onClose={onClose} composer={composer} engine={new FakeVoiceNative()} />);
    const modal = () => {
        if (!mockModal.props) throw new Error('the voice modal never rendered');
        return mockModal.props;
    };
    return { onClose, focus: composer.current.focus, modal };
}

describeNative('voice mode as a modal', () => {
    it('Android back closes an open sheet first, then voice mode', async () => {
        const { onClose, modal } = await mount();
        mockScreen.sheetOpen = true;
        await act(async () => modal().onRequestClose());
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => modal().onRequestClose());
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closing voice mode puts the cursor in the message box', async () => {
        const { focus, modal } = await mount();
        await act(async () => mockScreen.onClose?.());
        if (Platform.OS === 'ios') {
            // iOS can focus only once the modal has gone.
            expect(focus).not.toHaveBeenCalled();
            await act(async () => modal().onDismiss?.());
        }
        expect(focus).toHaveBeenCalledTimes(1);
    });
});
