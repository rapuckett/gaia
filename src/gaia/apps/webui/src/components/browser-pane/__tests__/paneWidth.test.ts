// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it } from 'vitest';
import { clampDocWidth } from '../../../stores/artifactStore';
import { CHAT_MIN_WIDTH, PANE_MAX_WIDTH, PANE_MIN_WIDTH, clampPaneWidth, useBrowserPaneStore } from '../../../stores/browserPaneStore';
import indexCss from '../../../styles/index.css?raw';

function layout(windowWidth: number, sidebarWidth: number) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: windowWidth });
    const main = document.createElement('div');
    main.className = 'main-content';
    main.getBoundingClientRect = () => ({ left: sidebarWidth } as DOMRect);
    document.body.appendChild(main);
}

/** Right to left: the pane on the left, then the chat, then the sidebar. */
function arabicLayout(windowWidth: number, sidebarWidth: number, paneWidth: number) {
    document.documentElement.dir = 'rtl';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: windowWidth });
    const main = document.createElement('div');
    main.className = 'main-content';
    main.getBoundingClientRect = () => ({ left: paneWidth, right: windowWidth - sidebarWidth } as DOMRect);
    document.body.appendChild(main);
}

describe('clampPaneWidth', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        document.documentElement.dir = '';
    });

    it('in Arabic, End widens the pane up to the chat minimum', () => {
        arabicLayout(1400, 260, 520);
        useBrowserPaneStore.getState().setWidth(PANE_MAX_WIDTH);
        expect(useBrowserPaneStore.getState().width).toBe(1400 - 260 - CHAT_MIN_WIDTH);
    });

    it('in Arabic, the document pane leaves the chat the same room', () => {
        arabicLayout(1400, 260, 520);
        expect(clampDocWidth(900)).toBe(1400 - 260 - CHAT_MIN_WIDTH);
    });

    it('leaves the chat its minimum beside an open sidebar', () => {
        layout(1400, 260);
        expect(clampPaneWidth(900)).toBe(1400 - 260 - CHAT_MIN_WIDTH);
    });

    it('gives the pane more room when the sidebar is collapsed', () => {
        layout(1400, 56);
        expect(clampPaneWidth(900)).toBe(1400 - 56 - CHAT_MIN_WIDTH);
    });

    it('never goes below the pane minimum in a small window', () => {
        layout(800, 260);
        expect(clampPaneWidth(900)).toBe(PANE_MIN_WIDTH);
    });

    it('keeps a width that already fits', () => {
        layout(1600, 260);
        expect(clampPaneWidth(500)).toBe(500);
    });

    it('matches the minimums the stylesheet lays the columns out with', () => {
        expect(indexCss).toContain(`--chat-min-w: ${CHAT_MIN_WIDTH}px;`);
        expect(indexCss).toContain(`--pane-min-w: ${PANE_MIN_WIDTH}px;`);
    });
});
