// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { bracketParts, stripIsolates } from '@webui/i18n/registry';
import { libraryNoticeText } from '@webui/utils/libraryNotices.core';

import type { Message } from '@/api/client.types';
import { ltr, translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { libraryNoticesFromEvents } from './LibraryNotices';
import { AssistantBubble } from './messages/AssistantBubble';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

// A row saved before notices had keys: English from the PC, shown as saved.
const NOTICE = "run.exe couldn't be added to your documents (.exe files are not supported).";
const NOT_ADDED = { key: 'library.notAdded', params: { name: 'run.exe', reason: { ref: 'library.reason.unsupportedType', params: { ext: '.exe' } } } };
const LRI = '\u2066';
const PDI = '\u2069';
const reply = (extra: object = {}): Message =>
    ({ id: 2, session_id: 's', role: 'assistant', content: 'Done.', created_at: '2026-11-13T14:05:09Z', rag_sources: null, ...extra }) as Message;

const show = (message: Message) =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <ThemeProvider>
                <SheetHost>
                    <AssistantBubble message={message} />
                </SheetHost>
            </ThemeProvider>
        </QueryClientProvider>,
    );

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('library notices on a reply', () => {
    it('shows every notice the saved reply carries, so a reopened chat has them', async () => {
        await show(reply({ library_notices: [NOTICE, 'b.md has the same content as a.md'] }));
        expect(screen.getByText(NOTICE)).toBeTruthy();
        expect(screen.getByText('b.md has the same content as a.md')).toBeTruthy();
    });

    it('puts them above the reply as centered left-to-right captions', async () => {
        await show(reply({ library_notices: [NOTICE] }));
        const notice = screen.getByText(NOTICE);
        expect(notice.props.style).toEqual(expect.objectContaining({ writingDirection: 'ltr', textAlign: 'center' }));
        const order = (id: string) => JSON.stringify(screen.toJSON()).indexOf(id);
        expect(order('library-notices')).toBeLessThan(order('Done.'));
    });

    it('shows nothing extra without them', async () => {
        await show(reply());
        expect(screen.queryByTestId('library-notices')).toBeNull();
    });
});

describeNative('keyed library notices', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it('says a keyed notice in English, its reason filled in from the catalog', async () => {
        await show(reply({ library_notices: [NOT_ADDED] }));
        expect(
            screen.getByText(
                `${LRI}run.exe${PDI} was indexed for this answer, but couldn't be added to your documents, so later chats won't find it: GAIA can't index ${LRI}.exe${PDI} files.`,
            ),
        ).toBeTruthy();
    });

    it('says it in Arabic with the file name and extension kept left to right', async () => {
        const own = bracketParts(libraryNoticeText(translator('ar'), NOT_ADDED, ltr))[0];
        expect(own).toContain(`${LRI}run.exe${PDI}`);
        expect(own).toContain(`لا يمكن فهرسة ملفات \u2068${LRI}.exe${PDI}\u2069`);
        // Nothing Latin in the Arabic half but the name and the extension.
        expect(stripIsolates(own).replace('run.exe', '').replace('.exe', '')).not.toMatch(/[A-Za-z]/);
        useLocaleStore.getState().setLocale('ar');
        await show(reply({ library_notices: [NOT_ADDED] }));
        expect(screen.getAllByText(/تمت فهرسة/).length).toBeGreaterThan(0);
    });

    it('fails loudly on a key this build does not know', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await expect(show(reply({ library_notices: [{ key: 'library.madeUp', params: {} }] }))).rejects.toThrow(/Unknown library notice key "library.madeUp"/);
    });
});

describe('notices from a finished turn', () => {
    it('reads them off the done event and ignores a turn without any', () => {
        const done = { type: 'done', message_id: 2, content: 'Done.' } as const;
        expect(libraryNoticesFromEvents([done, { ...done, library_notices: [NOTICE] }])).toEqual([NOTICE]);
        expect(libraryNoticesFromEvents([done])).toEqual([]);
    });
});
