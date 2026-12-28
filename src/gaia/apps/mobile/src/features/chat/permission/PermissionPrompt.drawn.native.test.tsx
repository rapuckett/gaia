// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { prompt, withApprovalPhone } from '@/test-support/approvalPhone';
import { Text, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';
import { Lead, PreviewBox } from './PreviewBox';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));
const mockFrames = { held: false, waiting: [] as (() => void)[] };
jest.mock('@/platform/drawnFrame', () => ({
    onDrawnFrame: (drawn: () => void) => {
        if (!mockFrames.held) {
            drawn();
            return () => {};
        }
        mockFrames.waiting.push(drawn);
        return () => void (mockFrames.waiting = mockFrames.waiting.filter((it) => it !== drawn));
    },
}));

const wait = (ms = APPROVAL_ARM_MS + 50) => act(async () => { jest.advanceTimersByTime(ms); });
const draw = () => act(async () => mockFrames.waiting.splice(0).forEach((drawn) => drawn()));
const at = (id: string, height: number, y = 0) => fireEvent(screen.getAllByTestId(id)[0], 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
const scrollTo = (id: string, y: number) => fireEvent(screen.getByTestId(id), 'scroll', { nativeEvent: { contentOffset: { x: 0, y } } });

describeNative('what must be read counts from the first drawn frame', () => {
    withApprovalPhone();
    beforeEach(() => {
        mockFrames.held = true;
        mockFrames.waiting = [];
    });

    /** The first lines run from 40 to 80 in a box that shows 100 less its fade, so they are read in two steps. */
    const box = async () => {
        const views: (string | null)[] = [];
        await render(
            <ThemeProvider>
                <PreviewBox maxHeight={120} line={20} maxScale={1} onLeadView={(v) => views.push(v)}>
                    <Lead>
                        <Text>command</Text>
                    </Lead>
                </PreviewBox>
            </ThemeProvider>,
        );
        await at('perm-lead-part', 100, 32);
        await at('perm-preview-content', 400);
        await at('perm-preview-scroll', 100);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 400);
        return views;
    };

    it('in the box: a part of it no frame has shown is not read', async () => {
        const views = await box();
        await wait();
        await scrollTo('perm-preview-scroll', 45);
        await draw();
        await wait();
        expect(views.at(-1)).toBe('scroll');
        await scrollTo('perm-preview-scroll', 0);
        await draw();
        await wait();
        expect(views.at(-1)).toBe('seen');
    });

    it('in the box: what passed for read before the first frame has to be read after it', async () => {
        const views = await box();
        await wait(APPROVAL_ARM_CAP_MS + APPROVAL_ARM_MS);
        await draw();
        await scrollTo('perm-preview-scroll', 45);
        await draw();
        await wait();
        expect(views.at(-1)).toBe('scroll');
    });

    it('on the page: a request that is in view again is not read until it is drawn there', async () => {
        mockFrames.held = false;
        const holds = (height: number) => fireEvent(screen.getByTestId('perm-modal-scroll'), 'contentSizeChange', 300, height);
        const allowableRef: { current: (() => string | null) | null } = { current: null };
        await act(async () => Dimensions.set({ window: { width: 320, height: 360, fontScale: 2, scale: 2 } }));
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 360 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <PermissionPrompt prompt={prompt('run_shell_command', { command: 'git status --short' })} maxHeight={120} onAnswer={jest.fn()} allowableRef={allowableRef} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        await at('perm-head', 48);
        await at('perm-answers', 260);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 1200);
        await wait(FULL_SCREEN_SETTLE_MS);
        await at('perm-modal', 360);
        await at('perm-modal-scroll', 180);
        await at('perm-page-heading', 40);
        for (const node of screen.queryAllByTestId(/^perm-lead-/)) await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
        await fireEvent(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
        await at('perm-preview-content', 60);
        await at('perm-preview-scroll', 60);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 60);
        await at('perm-modal-pinned', 100);
        await holds(180);
        for (let i = 0; i < 3; i++) await wait();
        expect(allowableRef.current?.()).not.toBeNull();

        mockFrames.held = true;
        // More of the page below puts the end of the request under its fade.
        await holds(900);
        expect(allowableRef.current?.()).toBeNull();
        await holds(180);
        await wait();
        expect(allowableRef.current?.()).toBeNull();
        await draw();
        await wait();
        expect(allowableRef.current?.()).not.toBeNull();
    });
});
