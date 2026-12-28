// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';

import { AppDrawer } from '@/features/nav/AppDrawer';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { DocumentScenes } from './DocumentScenes';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native-safe-area-context', () => ({
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));
jest.mock('expo-router/drawer', () => ({ useDrawerStatus: () => 'closed' }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, usePathname: () => '/dev/doc-view', useRouter: () => ({ push: jest.fn() }), useNavigation: () => ({}) }));
jest.mock('@/features/chats/ChatDrawerContent', () => ({ ChatDrawerContent: () => null }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('document view', () => {
    it('shows a refusal in the PC\'s sentence with no Try again when a retry cannot help', async () => {
        await render(<DocumentScenes state="error-large" />);
        expect(await screen.findByText(t('docPane.error.tooLarge'))).toBeTruthy();
        expect(screen.queryByText(t('msg.tryAgain'))).toBeNull();
    });

    it('puts an unknown failure\'s PC text on a detail line under a plain sentence, with Try again', async () => {
        await render(<DocumentScenes state="error-other" />);
        expect(await screen.findByText(t('mobileApp.plain.docPane.error.other'))).toBeTruthy();
        expect(screen.getByText('Could not open this document: disk read failed')).toBeTruthy();
        expect(screen.getByText(t('msg.tryAgain'))).toBeTruthy();
    });

    it('shows the draft with the stopped note when GAIA stopped before saving', async () => {
        await render(<DocumentScenes state="stopped" />);
        expect(await screen.findByText(t('docPane.stoppedNote'))).toBeTruthy();
        expect(screen.getByText('Lisbon trip plan')).toBeTruthy();
    });

    it('shows the draft as declined, with a neutral note, when the user said no to the write', async () => {
        await render(<DocumentScenes state="declined" />);
        expect(await screen.findByText(t('docPane.declinedNote'))).toBeTruthy();
        expect(screen.getByText(t('docPane.status.declined'))).toBeTruthy();
        expect(screen.getByText('Lisbon trip plan')).toBeTruthy();
        expect(screen.queryByText(t('docPane.stoppedNote'))).toBeNull();
    });

    it('shows the last text and a note when the file was deleted', async () => {
        await render(<DocumentScenes state="deleted" />);
        expect(await screen.findByText(t('docPane.deletedNote'))).toBeTruthy();
    });

    it('seeds its turn without updating the drawer while it renders', async () => {
        const errors = jest.spyOn(console, 'error');
        const drawerProps = { navigation: { closeDrawer: jest.fn() }, state: { routeNames: [] } } as unknown as ComponentProps<typeof AppDrawer>;
        const queryClient = new QueryClient();
        const app = (scene: boolean) => (
            <QueryClientProvider client={queryClient}>
                <ThemeProvider>
                    <AppDrawer {...drawerProps} />
                    {scene ? <DocumentScenes state="declined" /> : null}
                </ThemeProvider>
            </QueryClientProvider>
        );
        // The drawer is already up when a scene opens, as in the app.
        await render(app(false));
        await screen.rerender(app(true));
        expect(await screen.findByText(t('docPane.declinedNote'))).toBeTruthy();
        expect(errors.mock.calls.filter(([message]) => String(message).includes('Cannot update a component'))).toEqual([]);
        errors.mockRestore();
        queryClient.clear();
    });
});
