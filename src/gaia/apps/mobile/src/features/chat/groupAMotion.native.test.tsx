// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import type { AgentStep } from '@webui/types';
import type { GaiaNotification } from '@webui/types/agent';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Message } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ActivityTimeline } from './activity/ActivityTimeline';
import { MessageListView } from './messages/MessageList';
import { PermissionPrompt } from './permission/PermissionPrompt';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type Node = { parent: unknown; props: Record<string, unknown> };
/** The nearest view on the way up that carries reanimated enter and exit animations (Presence, Swap, AnimatedRow, AnimatedCell). */
function animatedAbove(node: unknown): Node | null {
    for (let up = (node as Node).parent as Node | null; up; up = up.parent as Node | null) {
        if (typeof up.props.entering === 'function' && typeof up.props.exiting === 'function') return up;
    }
    return null;
}

const PROMPT: GaiaNotification = {
    id: 'p1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: '', message: '', timestamp: 0, read: false,
    dismissed: false, priority: 'high', timeoutSeconds: 600, tool: 'bash_execute', alwaysScope: 'bash_execute:cmd:git status',
};

describeNative('the permission card never pops its parts in or out', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );

    it('animates the failure notice, the every-chat checkbox and the answers', async () => {
        await render(<PermissionPrompt prompt={PROMPT} repeats={2} everywhere onEverywhere={() => {}} error="The PC said no" onAnswer={() => {}} />, { wrapper });
        expect(animatedAbove(screen.getByText('The PC said no'))).not.toBeNull();
        expect(animatedAbove(screen.getByRole('checkbox'))).not.toBeNull();
        expect(animatedAbove(screen.getByTestId('perm-allow'))).not.toBeNull();
    });
});

describeNative('the activity timeline', () => {
    it('draws a tool row in an animated row', async () => {
        const step: AgentStep = { id: 1, type: 'tool', label: 'Using tool', tool: 'run_shell_command', narration: 'Running echo', active: false, success: true, timestamp: 1 };
        await render(<ActivityTimeline steps={[step]} />, { wrapper: ThemeProvider });
        expect(animatedAbove(screen.getByTestId('step-row-0'))).not.toBeNull();
    });
});

describeNative('deleting messages', () => {
    it('gives every transcript row an animated cell, so a removed row fades and collapses', async () => {
        const row: Message = { id: 2, session_id: 's', role: 'user', content: 'a question', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <GaiaClientProvider client={createFakeClient({})}>
                    <ThemeProvider>
                        <MessageListView messages={[row]} idle />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(animatedAbove(screen.getByText('a question'))).not.toBeNull();
    });
});
