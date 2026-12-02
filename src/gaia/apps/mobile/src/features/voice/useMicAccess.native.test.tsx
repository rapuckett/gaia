// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import type { MicPermission, MicStatus } from './micPermission';
import { type MicAccess, type MicOutcome, useMicAccess } from './useMicAccess';

jest.mock('expo-audio', () => ({ getRecordingPermissionsAsync: jest.fn(), requestRecordingPermissionsAsync: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const hidden = { includeHiddenElements: true };

const wrap = ({ children }: { children: React.ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <UIProvider>{children}</UIProvider>
    </SafeAreaProvider>
);

/** A permission whose `get` answers `now` and whose `request` answers `after`. */
function fakePermission(now: MicStatus, after: MicStatus) {
    const state = { now };
    const permission: MicPermission = {
        get: jest.fn(async () => state.now),
        request: jest.fn(async () => {
            state.now = after;
            return after;
        }),
        openSettings: jest.fn(async () => undefined),
    };
    return { permission, state };
}

let appStateListeners: ((state: AppStateStatus) => void)[] = [];

async function mount(permission: MicPermission, onGranted?: () => void, os?: 'ios' | 'android') {
    const box: { mic: MicAccess } = { mic: undefined as unknown as MicAccess };
    function Harness() {
        box.mic = useMicAccess({ permission, onGranted, os });
        return <>{box.mic.element}</>;
    }
    await render(<Harness />, { wrapper: wrap });
    return box;
}

/** A tap on the mic: starts the flow and reports its outcome when it ends. */
async function tap(box: { mic: MicAccess }): Promise<{ outcome: () => MicOutcome | undefined }> {
    let outcome: MicOutcome | undefined;
    await act(async () => {
        void box.mic.ask().then((o) => (outcome = o));
    });
    return { outcome: () => outcome };
}

describeNative('useMicAccess', () => {
    beforeEach(() => {
        appStateListeners = [];
        jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: AppStateStatus) => void) => {
            appStateListeners.push(listener);
            return { remove: () => (appStateListeners = appStateListeners.filter((l) => l !== listener)) };
        }) as typeof AppState.addEventListener);
    });
    afterEach(() => jest.restoreAllMocks());

    it('goes straight on when the microphone is already allowed', async () => {
        const { permission } = fakePermission('granted', 'granted');
        const box = await mount(permission);
        const tapped = await tap(box);
        expect(tapped.outcome()).toBe('granted');
        expect(screen.queryByTestId('mic-explainer', hidden)).toBeNull();
        expect(permission.request).not.toHaveBeenCalled();
    });

    it('explains first when undetermined, and only Continue raises the system prompt', async () => {
        const { permission } = fakePermission('undetermined', 'granted');
        const box = await mount(permission);
        const tapped = await tap(box);
        expect(screen.getByText(t('mobileApp.mic.title'))).toBeTruthy();
        expect(screen.getByText(t('mobileApp.mic.privacy'))).toBeTruthy();
        expect(permission.request).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.press(screen.getByTestId('mic-continue'));
        });
        expect(permission.request).toHaveBeenCalledTimes(1);
        expect(tapped.outcome()).toBe('granted');
        expect(screen.queryByTestId('mic-explainer', hidden)).toBeNull();
    });

    it('Not now ends the flow without the system prompt', async () => {
        const { permission } = fakePermission('undetermined', 'granted');
        const box = await mount(permission);
        const tapped = await tap(box);
        await act(async () => {
            fireEvent.press(screen.getByTestId('mic-not-now'));
        });
        expect(tapped.outcome()).toBe('dismissed');
        expect(permission.request).not.toHaveBeenCalled();
    });

    it('shows the explainer again after a refusal that can still be asked again, and takes the card down', async () => {
        const { permission } = fakePermission('denied', 'denied');
        const box = await mount(permission);
        const tapped = await tap(box);
        expect(screen.getByTestId('mic-explainer')).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByTestId('mic-continue'));
        });
        expect(tapped.outcome()).toBe('denied');
        expect(screen.queryByTestId('mic-denied', hidden)).toBeNull();
        await tap(box);
        expect(screen.getByTestId('mic-explainer')).toBeTruthy();
    });

    it('shows the denied card for a permanent denial, with no explainer and no prompt', async () => {
        const { permission } = fakePermission('blocked', 'blocked');
        const box = await mount(permission);
        const tapped = await tap(box);
        expect(tapped.outcome()).toBeUndefined();
        expect(screen.getByText(t('voice.error.mic_denied'))).toBeTruthy();
        expect(screen.queryByTestId('mic-explainer', hidden)).toBeNull();
        expect(permission.request).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.press(screen.getByTestId('mic-settings'));
        });
        expect(permission.openSettings).toHaveBeenCalledTimes(1);
        expect(tapped.outcome()).toBeUndefined();
        await act(async () => {
            fireEvent.press(screen.getByTestId('mic-denied-not-now'));
        });
        expect(tapped.outcome()).toBe('dismissed');
        expect(screen.queryByTestId('mic-denied', hidden)).toBeNull();
        expect(permission.request).not.toHaveBeenCalled();
    });

    it('shows the denied card when the system prompt itself ends in a permanent refusal', async () => {
        const { permission } = fakePermission('undetermined', 'blocked');
        const box = await mount(permission);
        const tapped = await tap(box);
        await act(async () => {
            fireEvent.press(screen.getByTestId('mic-continue'));
        });
        expect(screen.getByTestId('mic-denied')).toBeTruthy();
        expect(tapped.outcome()).toBeUndefined();
    });

    it('checks once on return from Settings and carries on only when it is on', async () => {
        const { permission, state } = fakePermission('blocked', 'blocked');
        const onGranted = jest.fn();
        const box = await mount(permission, onGranted);
        const tapped = await tap(box);
        const comeBack = async () => {
            await act(async () => {
                for (const s of ['background', 'active'] as AppStateStatus[]) [...appStateListeners].forEach((l) => l(s));
            });
        };
        const before = (permission.get as jest.Mock).mock.calls.length;
        await comeBack();
        expect((permission.get as jest.Mock).mock.calls.length).toBe(before + 1);
        expect(onGranted).not.toHaveBeenCalled();
        expect(screen.getByTestId('mic-denied')).toBeTruthy();
        expect(permission.request).not.toHaveBeenCalled();
        state.now = 'granted';
        await comeBack();
        expect(onGranted).toHaveBeenCalledTimes(1);
        expect(tapped.outcome()).toBe('granted');
        expect(screen.queryByTestId('mic-denied', hidden)).toBeNull();
    });

    it('shows the Android line when the platform is Android, and the iPhone line otherwise', async () => {
        const { permission } = fakePermission('denied', 'denied');
        const box = await mount(permission, undefined, 'android');
        await tap(box);
        expect(screen.getByText(t('mobileApp.mic.nextAndroid'))).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.mic.nextIos'))).toBeNull();
    });

    it('names each screen for a screen reader and uses the platform text', async () => {
        const { permission } = fakePermission('undetermined', 'granted');
        const box = await mount(permission);
        await tap(box);
        expect(screen.getByRole('button', { name: t('mobileApp.mic.continue') })).toBeTruthy();
        expect(screen.getByRole('button', { name: t('setup.again.notNow') })).toBeTruthy();
        const next = Platform.OS === 'android' ? 'mobileApp.mic.nextAndroid' : 'mobileApp.mic.nextIos';
        expect(screen.getByText(t(next))).toBeTruthy();
    });
});
