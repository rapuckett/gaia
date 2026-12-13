import { act, render, screen, waitFor } from '@testing-library/react-native';
import { FlatList, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { GaiaClientProvider } from '@/data';
import { createFakeClient } from '@/api/fake';
import { useNotificationStore } from '@/state/notifications';
import { ThemeProvider } from '@/ui';
import type { GaiaNotification } from '@webui/types/agent';

import { NotificationCenterScreen } from './NotificationCenterScreen';

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const seed = (count: number): GaiaNotification[] =>
    Array.from({ length: count }, (_, i) => ({
        id: `n-${i}`, agentId: 'gaia', agentName: 'GAIA', type: 'info' as const, title: `Item ${i}`, message: `Body ${i}`,
        timestamp: Date.now() - i * 60_000, read: false, dismissed: false, priority: 'medium' as const,
        ...(i === 250 ? { type: 'policy_alert' as const, receiptId: 'rcpt-old' } : {}),
    }));

const mount = async (receiptId?: string) => {
    useNotificationStore.setState({ items: seed(300), filter: null });
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient()}>
                <GaiaClientProvider client={createFakeClient({})}>
                    <ThemeProvider>
                        <NotificationCenterScreen onBack={() => undefined} onOpenChat={() => undefined} receiptId={receiptId} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
};

describeNative('notification center virtualization', () => {
    afterEach(() => jest.restoreAllMocks());

    it('mounts a window of 300 notifications, not all of them', async () => {
        await mount();
        const mounted = screen.queryAllByTestId(/^ntf-n-\d+$/).length;
        expect(mounted).toBeGreaterThan(0);
        expect(mounted).toBeLessThan(100);
    });

    it('scrolls a deep link to an old notification to its index', async () => {
        const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
        await mount('rcpt-old');
        await waitFor(() => expect(scrollToIndex).toHaveBeenCalledWith({ index: 250, viewPosition: 0.5, animated: true }));
        expect(screen.queryByTestId('ntf-receipt-missing')).toBeNull();
        await act(async () => undefined);
    });
});
