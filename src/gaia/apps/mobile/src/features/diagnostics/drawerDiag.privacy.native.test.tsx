// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import type { Message } from '@/api/client.types';
import { queryKeys } from '@/data';
import { MessageListView } from '@/features/chat/messages/MessageList';
import { AppDrawer } from '@/features/nav/AppDrawer';
import { voiceStep } from '@/features/voice/voiceSteps';
import { ThemeProvider } from '@/ui';

import { resetDiagLog, snapshot } from './diagLog';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
let mockDrawerStatus = 'closed';
jest.mock('expo-router/drawer', () => ({ useDrawerStatus: () => mockDrawerStatus }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, usePathname: () => '/chat/s', useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/features/chats/ChatDrawerContent', () => ({ ChatDrawerContent: () => null }));

const SECRET = 'zebra-PIN-4471';
const SESSION_ID = `chat-${SECRET}`;
const at = '2026-12-13T10:00:00Z';
const MESSAGES: Message[] = [
    { id: 1, session_id: SESSION_ID, role: 'user', content: `my code is ${SECRET}`, created_at: at, rag_sources: null },
    { id: 2, session_id: SESSION_ID, role: 'assistant', content: `Noted: ${SECRET}.`, created_at: at, rag_sources: null },
];

type Node = { type: unknown; parent: Node | null };
type Element = Parameters<typeof fireEvent.scroll>[0];
/** The inverted list's native scroll view, which every row sits inside. */
function scrollViewAround(element: Element): Element {
    for (let node = element as unknown as Node | null; node; node = node.parent) {
        if (node.type === 'RCTScrollView') return node as unknown as Element;
    }
    throw new Error('the row is not inside a scroll view');
}

function app(status: string) {
    mockDrawerStatus = status;
    const client = new QueryClient();
    client.setQueryData(queryKeys.sessions, {
        sessions: [{ id: SESSION_ID, title: `Plans for ${SECRET}`, created_at: at, updated_at: at, model: 'm', system_prompt: null, message_count: 2, document_ids: [] }],
        total: 1,
    });
    const drawerProps = { navigation: { closeDrawer: jest.fn() }, state: { routeNames: [] } } as unknown as ComponentProps<typeof AppDrawer>;
    return (
        <QueryClientProvider client={client}>
            <ThemeProvider>
                <AppDrawer {...drawerProps} />
                <MessageListView messages={MESSAGES} sessionId={SESSION_ID} idle />
            </ThemeProvider>
        </QueryClientProvider>
    );
}

describe('drawer and list diagnostics', () => {
    it("log numbers and event names only: a chat's text, title and id never reach a line", async () => {
        resetDiagLog();
        const view = await render(app('closed'));
        expect(screen.getByText(`my code is ${SECRET}`)).toBeTruthy();
        const list = scrollViewAround(screen.getByText(`my code is ${SECRET}`));
        await act(async () => {
            fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 640 }, contentSize: { width: 390, height: 2400 }, layoutMeasurement: { width: 390, height: 600 } } });
            fireEvent(list, 'contentSizeChange', 390, 2400);
        });
        await view.rerender(app('open'));
        await view.rerender(app('closed'));
        voiceStep('listen', 'start', { partials: true });
        await view.unmount();

        const lines = snapshot();
        const kinds = ['list-mount', 'list-render', 'scroll', 'content-size', 'drawer-open', 'drawer-closed', 'list-unmount'];
        expect({ missing: kinds.filter((kind) => !lines.some((l) => l.startsWith(`GAIA_DRAWER_SCROLL `) && l.includes(` ${kind}`))), lines }).toMatchObject({ missing: [] });
        expect(lines.some((l) => l.startsWith('GAIA_VOICE_STEP '))).toBe(true);
        expect(lines.find((l) => l.includes(' scroll '))).toMatch(/^GAIA_DRAWER_SCROLL \d+ scroll y=640 content=2400 frame=600$/);
        for (const line of lines) {
            expect(line).not.toContain(SECRET);
            expect(line).not.toContain('my code');
            expect(line).not.toContain('Plans for');
            // Every field is a number or a boolean.
            if (line.startsWith('GAIA_DRAWER_SCROLL ')) expect(line).toMatch(/^GAIA_DRAWER_SCROLL \d+ [A-Za-z-]+( [a-zA-Z]+=(-?\d+|true|false))*$/);
        }
    });
});
