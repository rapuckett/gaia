// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SkillInfo } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { SkillsScreen } from './SkillsScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({
    ScreenHeader: ({ title }: { title: string }) => {
        const { Text } = jest.requireActual('react-native');
        return <Text>{title}</Text>;
    },
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const WAIT = { timeout: 5000 };

const skill = (name: string, source: SkillInfo['source'] = 'agent-bundled'): SkillInfo =>
    ({ name, description: `Does ${name}.`, version: '1', tier: null, tools: [], path: `skills/${name}`, source }) as SkillInfo;

const clients: QueryClient[] = [];
afterEach(() => {
    for (const c of clients.splice(0)) c.clear();
});

async function mount(onTry = jest.fn()) {
    const client = createFakeClient({
        skills: {
            skills: [...['a', 'b', 'c', 'd', 'e', 'f'].map((n) => skill(`bundled-${n}`)), skill('meeting-notes', 'user')],
            invalid: { 'skills/bare': "'description' is missing" },
        },
        featuredLibraries: { libraries: [{ id: 'acme', name: 'Acme', url: 'https://github.com/acme/skills' }] },
        linkPreview: () => ({ link: 'https://github.com/acme/skills', source: 'acme/skills', pin: 'abc', warning: '', skills: [{ name: 'docs-lookup', description: 'Look up docs.', path: 'docs-lookup', has_code: false, permissions: [], permissions_unreadable: false, verdict: 'ALLOW', findings: [], installed: false, update: false }] }),
    } as never);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
    clients.push(queryClient);
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <SkillsScreen onTry={onTry} />
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { client, onTry };
}

describeNative('The side menu Skills screen carries everything Settings › Skills had', () => {
    it('shows the link field, featured libraries, groups, search and skipped skills', async () => {
        await mount();
        expect(await screen.findByTestId('skills-link-field', {}, WAIT)).toBeTruthy();
        expect(await screen.findByText(t('settings.skills.link.get', { name: 'Acme' }), {}, WAIT)).toBeTruthy();
        expect(await screen.findByText(t('settings.skills.bundled'), {}, WAIT)).toBeTruthy();
        expect(screen.getByText(t('settings.skills.yours'))).toBeTruthy();
        expect(screen.getByLabelText(t('settings.skills.search'))).toBeTruthy();
        expect(screen.getByText(t('settings.skills.skipped'))).toBeTruthy();
        expect(screen.getByText(/bare/)).toBeTruthy();
    });

    it('searches the list', async () => {
        await mount();
        fireEvent.changeText(await screen.findByLabelText(t('settings.skills.search'), {}, WAIT), 'meeting');
        await waitFor(() => expect(screen.queryByText('bundled-a')).toBeNull());
        expect(screen.getAllByText(/meeting-notes/).length).toBeGreaterThan(0);
    });

    it('Try hands the skill prompt to the new chat', async () => {
        const { onTry } = await mount();
        fireEvent.press((await screen.findAllByLabelText(t('settings.skills.try'), {}, WAIT))[0]!);
        expect(onTry).toHaveBeenCalledWith('bundled-a', t('settings.skills.tryPrompt', { name: 'bundled-a' }));
    });

    it('Remove, on a skill the person added only, asks to confirm and then deletes it', async () => {
        const { client } = await mount();
        expect(await screen.findAllByLabelText(/^Remove /, {}, WAIT)).toHaveLength(1);
        fireEvent.press(screen.getByTestId('skill-remove-meeting-notes'));
        fireEvent.press(await screen.findByTestId('skill-remove-confirm', {}, WAIT));
        await waitFor(() => expect(client.skillsRemoved).toEqual(['meeting-notes']));
    });

    it('previews a featured library in the add sheet', async () => {
        await mount();
        fireEvent.press(await screen.findByText(t('settings.skills.link.get', { name: 'Acme' }), {}, WAIT));
        expect(await screen.findByText('docs-lookup', {}, WAIT)).toBeTruthy();
    });
});
