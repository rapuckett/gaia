// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { Automation } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';
import { automationRepeatPhrase } from '@webui/utils/automationSchedule.core';

import Automations from './Automations';
import { everyPhrase } from './automationText';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { push: jest.fn() } }));

const t = translator('en');
const item = (id: string, name: string): Automation => ({
    id, name, kind: 'summary', heartbeat: false, paused: false, every_seconds: 86400, next_at: 1794906000, last_run_at: 0, runs: 0,
    prompt: 'Summarize my inbox', say: '', check: '', quiet: '', days: '', failures: 0,
});

afterEach(() => act(() => sheetStore.reset()));
// Remove waits out the Undo hold in real time.
jest.setTimeout(30_000);

// Sheets are native-only: the web jest project can't mount them.
(Platform.OS === 'web' ? describe.skip : describe)('Settings > Automations', () => {
    it('pauses and resumes by id, and removes only once the Undo hold runs out', async () => {
        const client = createFakeClient({ automations: { automations: [item('a1', 'Inbox digest'), item('b2', 'Keep me')] } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <SheetHost>
                            <Automations />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );

        await fireEvent.press(await screen.findByTestId('automation-toggle-a1'));
        await waitFor(() => expect(screen.getAllByText(t('settings.automations.resume')).length).toBe(1));
        await fireEvent.press(screen.getByTestId('automation-toggle-a1'));
        await waitFor(() => expect(screen.queryAllByText(t('settings.automations.resume')).length).toBe(0));

        await fireEvent.press(screen.getByTestId('automation-remove-a1'));
        expect(await screen.findByText(/Deleted .*Inbox digest/)).toBeTruthy();
        expect(screen.queryByTestId('automation-a1')).toBeNull();
        expect(client.automationActions.map((a) => a.action)).toEqual(['pause', 'resume']);
        await waitFor(() => expect(client.automationActions).toHaveLength(3), { timeout: 15_000 });
        expect(screen.queryByTestId('automation-a1')).toBeNull();
        expect(client.automationActions).toEqual([
            { action: 'pause', ref: 'a1' },
            { action: 'resume', ref: 'a1' },
            { action: 'delete', ref: 'a1' },
        ]);
        expect(screen.getByTestId('automation-b2')).toBeTruthy();
    });

    it('shows the icon, title and hint when there are no automations', async () => {
        const client = createFakeClient({ automations: { automations: [] } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <SheetHost>
                            <Automations />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByTestId('automations-empty')).toBeTruthy();
        expect(screen.getByText(t('mobileApp.settings.automations.emptyTitle'))).toBeTruthy();
        expect(screen.getByText(t('mobileApp.settings.automations.emptyHint'))).toBeTruthy();
        expect(screen.queryByText(t('settings.automations.empty'))).toBeNull();
    });

    const every = everyPhrase(86400, t, 'en')!;
    const onWeekdays = automationRepeatPhrase({ every_seconds: 86400, days: 'mon,tue,wed,thu,fri', next_at: 0 }, t)!;
    it.each<[string, Partial<Automation>, string[]]>([
        ['repeating', {}, [every]],
        ['repeating on some days', { days: 'mon,tue,wed,thu,fri' }, [onWeekdays]],
        ['once', { every_seconds: 0 }, []],
        ['paused', { paused: true }, [every]],
    ])('words no time for an automation with no next run: %s', async (_name, over, parts) => {
        const client = createFakeClient({ automations: { automations: [{ ...item('a1', 'Inbox digest'), next_at: 0, ...over }] } });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <SheetHost>
                            <Automations />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByTestId('automation-a1');
        const row = screen.queryByTestId('automation-when-a1');
        if (parts.length === 0) expect(row).toBeNull();
        else expect(within(row!).getAllByText(/./).map((el) => el.props.children)).toEqual(parts);
        for (const word of ['settings.automations.next', 'settings.automations.once'] as const) {
            expect(screen.queryByText(new RegExp(`^${t(word)} `))).toBeNull();
        }
    });
});
