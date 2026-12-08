// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { Message } from '@/api/client.types';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { indexFailuresFromEvents } from './IndexFailures';
import { AssistantBubble } from './messages/AssistantBubble';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const RAW = 'embedding model failed at /Users/someone/models: status 404';
const reply = (extra: object = {}): Message =>
    ({ id: 2, session_id: 's', role: 'assistant', content: 'Done.', created_at: '2026-12-07T14:05:09Z', rag_sources: null, ...extra }) as Message;

let client: QueryClient;
beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
});
afterEach(() => client.clear());

const show = (message: Message) =>
    render(
        <QueryClientProvider client={client}>
            <ThemeProvider>
                <SheetHost>
                    <AssistantBubble message={message} />
                </SheetHost>
            </ThemeProvider>
        </QueryClientProvider>,
    );

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const plain = () => JSON.stringify(screen.toJSON()).replace(/[⁦-⁩]/g, '');

describeNative('index failures on a saved reply', () => {
    it('words each failure from the catalog under the answer, and never shows the raw error', async () => {
        await show(
            reply({
                index_failures: [
                    { doc: 'scan.pdf', error_kind: 'empty', error: RAW },
                    { doc: 'notes.md', error_kind: null, error: RAW },
                    { doc: 'big.pdf', error_kind: 'model_server_busy' },
                ],
            }),
        );
        const text = plain();
        expect(text).toContain("scan.pdf couldn't be added: GAIA can't read it. The PDF has no readable text");
        expect(text).toContain("notes.md couldn't be added. GAIA tries it again with your next message. To see why, open GAIA on your PC.");
        expect(text).toContain("big.pdf couldn't be added: GAIA's model server was busy.");
        expect(text).not.toMatch(/404|embedding model|Failed to index/);
        expect(text.indexOf('Done.')).toBeLessThan(text.indexOf('index-failures'));
    });

    it('leaves an old reply, with its English line in the text, as it was', async () => {
        await show(reply({ content: 'ok\n\nFailed to index old.pdf: boom' }));
        expect(screen.queryByTestId('index-failures')).toBeNull();
        expect(plain()).toContain('Failed to index old.pdf: boom');
    });
});

describe('index failures from a finished turn', () => {
    it('reads them off the done event', () => {
        const done = { type: 'done', message_id: 2, content: 'Done.' } as const;
        const failures = [{ doc: 'a.pdf', error_kind: 'encrypted' }];
        expect(indexFailuresFromEvents([done, { ...done, index_failures: failures }])).toEqual(failures);
        expect(indexFailuresFromEvents([done])).toEqual([]);
    });
});
