// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider, useTheme } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { AddMemory } from './memory/about/AddMemory';
import { KnowledgeForm } from './memory/advanced/knowledge/KnowledgeForm';
import { MemoryRow } from './memory/about/MemoryRow';
import { NewGoalSheet } from './memory/goals/NewGoalSheet';
import { NewScheduleSheet } from './schedules/NewScheduleSheet';
import { useTypeFirst } from './states/useTypeFirst';

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <GaiaClientProvider client={createFakeClient()}>
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>{children}</SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>
        </GaiaClientProvider>
    </QueryClientProvider>
);

let colors: ReturnType<typeof useTheme>['colors'];
const ThemeProbe = () => {
    colors = useTheme().colors;
    return null;
};

afterEach(() => act(() => sheetStore.reset()));

describeNative('Create and Save with a field left empty', () => {
    it('Create schedule marks each empty field instead of staying disabled, and sends nothing', async () => {
        const client = createFakeClient();
        const create = jest.spyOn(client, 'createSchedule');
        const withClient = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>{children}</SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<NewScheduleSheet open onClose={() => undefined} />, { wrapper: withClient });
        await fireEvent.press(await screen.findByText(t('schedules.create')));
        expect(await screen.findByText(t('formNeed.scheduleWhen'))).toBeTruthy();
        expect(screen.getByText(t('formNeed.scheduleName'))).toBeTruthy();
        expect(screen.getByText(t('formNeed.schedulePrompt'))).toBeTruthy();
        expect(create).not.toHaveBeenCalled();
    });

    it('Create goal says the goal needs a title', async () => {
        await render(<NewGoalSheet open onClose={() => undefined} />, { wrapper: wrap });
        await fireEvent.press(await screen.findByTestId('goals-create-submit'));
        expect(await screen.findByText(t('formNeed.goalTitle'))).toBeTruthy();
    });

    it('Save note says to write the note first and calls neither save', async () => {
        const add = { mutate: jest.fn(), isPending: false } as never;
        const edit = { mutate: jest.fn(), isPending: false } as never;
        await render(<KnowledgeForm add={add} edit={edit} notify={() => undefined} onSaved={() => undefined} onCancel={() => undefined} />, { wrapper: wrap });
        await fireEvent.press(await screen.findByTestId('memory-knowledge-form-save'));
        expect(await screen.findByText(t('mobileApp.mem.noteNeeded'))).toBeTruthy();
        expect((add as { mutate: jest.Mock }).mutate).not.toHaveBeenCalled();
    });

    it('Save in a memory edit says what to write when the text was cleared', async () => {
        const item = { id: 'm1', category: 'fact', content: 'Likes tea', domain: null, source: null, context: null, entity: null, sensitive: false, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
        await render(<MemoryRow item={item} forgetting={false} onForget={() => undefined} notify={() => undefined} />, { wrapper: wrap });
        await fireEvent.press(await screen.findByTestId('memory-about-more-m1'));
        await fireEvent.press(await screen.findByTestId('memory-about-edit-open-m1'));
        await fireEvent.changeText(await screen.findByTestId('memory-about-edit-m1'), '');
        await fireEvent.press(screen.getByTestId('memory-about-save-m1'));
        expect(await screen.findByText(t('mobileApp.mem.aboutNeeded'))).toBeTruthy();
    });
});

describeNative('Add memory with nothing typed', () => {
    it('Add says to type first and saves nothing; typed text saves', async () => {
        const client = createFakeClient();
        const add = jest.spyOn(client, 'addMemoryKnowledge');
        const withClient = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <ThemeProbe />
                        {children}
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        await render(<AddMemory notify={() => undefined} />, { wrapper: withClient });
        await fireEvent.press(await screen.findByTestId('memory-about-add-submit'));
        expect(StyleSheet.flatten((await screen.findByText(t('formNeed.aboutText'))).props.style).color).toBe(colors.accentYellow);
        expect(add).not.toHaveBeenCalled();
        await fireEvent.changeText(screen.getByTestId('memory-about-add-text'), 'Likes tea');
        expect(screen.queryByText(t('formNeed.aboutText'))).toBeNull();
        await fireEvent.press(screen.getByTestId('memory-about-add-submit'));
        expect(add).toHaveBeenCalledWith({ content: 'Likes tea', category: 'fact' });
    });
});

describeNative('Return on an empty field', () => {
    it('shows the shared line once flagged and clears when text arrives', async () => {
        let flag: () => void = () => undefined;
        const Hook = ({ value }: { value: string }) => {
            const typeFirst = useTypeFirst(value);
            flag = typeFirst.flag;
            return <Text>{typeFirst.error ?? ''}</Text>;
        };
        const view = await render(<Hook value="" />);
        expect(screen.queryByText(t('mobileApp.field.typeFirst'))).toBeNull();
        await act(async () => flag());
        expect(screen.queryByText(t('mobileApp.field.typeFirst'))).toBeTruthy();
        await view.rerender(<Hook value="abc" />);
        expect(screen.queryByText(t('mobileApp.field.typeFirst'))).toBeNull();
    });
});
