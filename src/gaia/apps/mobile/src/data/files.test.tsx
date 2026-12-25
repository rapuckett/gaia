// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { createFakeClient } from '@/api/fake';

import { useAddPcFiles, useAddPcPath } from './files';
import { GaiaClientProvider } from './GaiaClientProvider';
import { useAddDocument } from './mutations';

describe('useAddPcPath', () => {
    it.each([
        ['"C:\\Users\\a\\y.pdf"', 'C:\\Users\\a\\y.pdf'],
        ['file:///home/a/b.pdf', '/home/a/b.pdf'],
        ['/home/a/b.pdf', '/home/a/b.pdf'],
    ])('sends %s to the PC as %s', async (typed, sent) => {
        const client = createFakeClient({});
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
            </QueryClientProvider>
        );
        const hook = await renderHook(() => useAddPcPath(), { wrapper });
        await act(async () => hook.result.current.mutateAsync({ path: typed, readChatId: 'chat-1', chatId: null }));
        expect(client.uploadedPaths).toEqual([{ filepath: sent, sessionId: 'chat-1' }]);
    });
});

it.each([['a chat', 'chat-1'], ['the library', null]])('every way to add files says when they are for %s', async (_where, chatId) => {
    const client = createFakeClient({});
    const calls = [jest.spyOn(client, 'uploadDocument'), jest.spyOn(client, 'uploadDocumentByPath')];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
    const hook = await renderHook(() => ({ picked: useAddDocument(), path: useAddPcPath(), files: useAddPcFiles() }), { wrapper });
    await act(async () => {
        await hook.result.current.picked.mutateAsync({ file: { uri: 'file:///a.pdf', name: 'a.pdf', mimeType: 'application/pdf' } as never, chatId });
        await hook.result.current.path.mutateAsync({ path: '/a.pdf', readChatId: 'chat-1', chatId });
        if (chatId) await hook.result.current.files.mutateAsync({ paths: ['/b.pdf'], chatId });
    });
    const said = calls.flatMap((spy) => (spy.mock.calls as unknown[][]).map((args) => (args.at(-1) as { forChat?: string }).forChat));
    expect(said).toEqual(chatId ? [chatId, chatId, chatId] : [undefined, undefined]);
});
