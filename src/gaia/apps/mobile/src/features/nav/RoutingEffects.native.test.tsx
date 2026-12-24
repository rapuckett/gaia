// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render } from '@testing-library/react-native';

import { useLastChatStore } from '@/state/lastChat';
import { usePcReachStore } from '@/state/pcReach';
import { useStartupHoldStore } from '@/state/startupHold';

import { RoutingEffects } from './RoutingEffects';

const mockReplace = jest.fn();
let mockPath = '/';
let mockParams: { session?: string } = {};
let mockList: { data?: { sessions: { id: string }[] }; isError: boolean } = { isError: false };
jest.mock('expo-router', () => ({
    useGlobalSearchParams: () => mockParams,
    usePathname: () => mockPath,
    useRouter: () => ({ replace: mockReplace }),
}));
jest.mock('@/data', () => ({ useSessions: () => mockList, useSessionSync: () => undefined }));
jest.mock('./quickActions', () => ({ useQuickActionRouting: () => undefined }));
jest.mock('./settingsReturn', () => ({ RouteMemory: () => null }));

const LAST = { pathname: '/chat/[id]', params: { id: 'last' } };
const store = useLastChatStore.getState();

describe('the last chat at launch', () => {
    let view: Awaited<ReturnType<typeof render>>;
    beforeEach(async () => {
        mockReplace.mockClear();
        mockPath = '/';
        mockParams = {};
        mockList = { isError: false };
        useLastChatStore.setState({ ...store, loaded: true, lastChatId: 'last', load: async () => undefined }, true);
        useStartupHoldStore.setState({ held: false, chat: false, up: true });
        usePcReachStore.setState({ reach: 'unknown' });
    });
    afterEach(async () => {
        await view.unmount();
        usePcReachStore.setState({ reach: 'answered' });
    });
    const launch = async () => void (view = await render(<RoutingEffects />));
    const answers = async () => {
        mockList = { data: { sessions: [{ id: 'last' }, { id: 'other' }] }, isError: false };
        await act(async () => usePcReachStore.setState({ reach: 'answered' }));
        await view.rerender(<RoutingEffects />);
    };
    const startScreenGoes = () => act(async () => useStartupHoldStore.setState({ up: false }));

    it('opens when the PC answers while the start screen is up, which waits for the list', async () => {
        await launch();
        expect(useStartupHoldStore.getState().chat).toBe(false);
        await act(async () => usePcReachStore.setState({ reach: 'answered' }));
        expect(useStartupHoldStore.getState().chat).toBe(true);
        await answers();
        expect(mockReplace).toHaveBeenCalledWith(LAST);
        expect(useStartupHoldStore.getState().chat).toBe(false);
    });

    it.each(['just after', 'minutes after'])('stays on New chat when the PC answers %s the start screen went', async (when) => {
        jest.useFakeTimers();
        await launch();
        await startScreenGoes();
        await act(async () => void (await jest.advanceTimersByTimeAsync(when === 'just after' ? 20 : 300_000)));
        await answers();
        await act(async () => void (await jest.advanceTimersByTimeAsync(10_000)));
        jest.useRealTimers();
        expect(mockReplace).not.toHaveBeenCalled();
        // The next launch still knows the chat.
        expect(useLastChatStore.getState().lastChatId).toBe('last');
    });

    it('opens the chat of a link the person tapped, however late the PC answers', async () => {
        mockParams = { session: 'other' };
        await launch();
        await startScreenGoes();
        await answers();
        expect(mockReplace).toHaveBeenCalledWith({ ...LAST, params: { id: 'other' } });
    });

    it('opens the chat of a link tapped while the app was already waiting for the PC', async () => {
        await launch();
        await startScreenGoes();
        mockParams = { session: 'other' };
        await view.rerender(<RoutingEffects />);
        await answers();
        expect(mockReplace).toHaveBeenCalledWith({ ...LAST, params: { id: 'other' } });
    });

    it('leaves a chat opened from a notification alone', async () => {
        mockPath = '/chat/other';
        await launch();
        await answers();
        await startScreenGoes();
        expect(mockReplace).not.toHaveBeenCalled();
    });
});
