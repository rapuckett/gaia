// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { cancelConsentAsks, askConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { MicModal } from '@/features/composer/MicModal';
import { ThemeProvider, useTheme } from '@/ui';

import { FakeSpeech } from './fakeSpeech';
import { SpeechOverride } from './speech';
import { VoiceModal } from './VoiceModal';

const mockScreen = { sheetOpen: false, onClose: null as (() => void) | null };
const mockModal: { props: { onRequestClose(): void; onDismiss?(): void; backdropColor?: string } | null } = { props: null };

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: (props: { onRequestClose(): void; onDismiss?(): void; backdropColor?: string; children?: React.ReactNode }) => {
        mockModal.props = props;
        return props.children ?? null;
    },
}));

jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { push: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children }));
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
    await render(
        <SpeechOverride.Provider value={{ speech: new FakeSpeech(), os: 'ios' }}>
            <ThemeProvider>
                <VoiceModal chatId="c1" open onClose={onClose} composer={composer} />
            </ThemeProvider>
        </SpeechOverride.Provider>,
    );
    const modal = () => {
        if (!mockModal.props) throw new Error('the voice modal never rendered');
        return mockModal.props;
    };
    return { onClose, focus: composer.current.focus, modal };
}

describeNative('voice mode as a modal', () => {
    it("shows nothing in a build without the phone's speech", async () => {
        mockModal.props = null;
        await render(
            <SpeechOverride.Provider value={{ speech: null, os: 'ios' }}>
                <ThemeProvider>
                    <VoiceModal chatId="c1" open onClose={jest.fn()} />
                </ThemeProvider>
            </SpeechOverride.Provider>,
        );
        expect(mockModal.props).toBeNull();
    });

    it.each(['voice mode', 'the microphone card'])('%s slides away over the theme, not React Native\'s white', async (which) => {
        let background = '';
        function Background() {
            background = useTheme().colors.bgPrimary;
            return null;
        }
        if (which === 'voice mode') await mount();
        await render(<ThemeProvider><Background />{which === 'voice mode' ? null : <MicModal onClose={jest.fn()}>{null}</MicModal>}</ThemeProvider>);
        expect(background).not.toBe('');
        expect(mockModal.props?.backdropColor).toBe(background);
    });

    it('Android back closes an open sheet first, then voice mode', async () => {
        const { onClose, modal } = await mount();
        mockScreen.sheetOpen = true;
        await act(async () => modal().onRequestClose());
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => modal().onRequestClose());
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('Android back on the cloud question answers no and leaves voice mode and its sheet open', async () => {
        const { onClose, modal } = await mount();
        mockScreen.sheetOpen = true;
        let go: boolean | undefined;
        await act(async () => void askConsent({ key: 'k', about: 'chat', place: { where: 'unknown' } }).then((v) => (go = v)));
        await act(async () => modal().onRequestClose());
        expect(go).toBe(false);
        expect(useCloudConsentPrompt.getState().asks).toEqual([]);
        expect(onClose).not.toHaveBeenCalled();
        expect(mockScreen.sheetOpen).toBe(true);
        mockScreen.sheetOpen = false;
        await act(async () => cancelConsentAsks());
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
