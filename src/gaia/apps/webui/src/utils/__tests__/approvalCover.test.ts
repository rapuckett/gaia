// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from 'vitest';
import { approvalCardCovered, spokenAllowCounts, uncoveredApprovalCard } from '../approvalCover';

function card(id: string, { armed = true, allow = true, into = document.body }: { armed?: boolean; allow?: boolean; into?: Element } = {}): HTMLElement {
    const section = document.createElement('section');
    section.className = 'perm-card';
    section.setAttribute('aria-labelledby', `perm-${id}`);
    if (armed) section.setAttribute('data-armed', 'true');
    section.innerHTML = `<div class="perm-card-head"></div><div class="perm-card-actions">${allow ? '<button class="perm-btn is-primary">Allow once</button>' : ''}<button class="perm-btn">Deny</button></div>`;
    into.appendChild(section);
    return section;
}

afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

describe('a spoken yes counts only as a click on Allow would', () => {
    it('counts on an armed, uncovered card that offers Allow', () => {
        card('c1');
        expect(spokenAllowCounts('c1')).toBe(true);
        expect(spokenAllowCounts('c2')).toBe(false);
    });

    it('does not count before the card arms, or when it offers no Allow', () => {
        card('c1', { armed: false });
        expect(spokenAllowCounts('c1')).toBe(false);
        document.body.innerHTML = '';
        card('c1', { allow: false });
        expect(spokenAllowCounts('c1')).toBe(false);
    });

    it('does not count while Settings or another modal covers the card', () => {
        card('c1');
        const settings = document.createElement('div');
        settings.setAttribute('role', 'dialog');
        settings.setAttribute('aria-modal', 'true');
        document.body.appendChild(settings);
        expect(spokenAllowCounts('c1')).toBe(false);
    });

    it('counts inside the voice screen, a modal that holds the card itself', () => {
        const voice = document.createElement('div');
        voice.setAttribute('aria-modal', 'true');
        document.body.appendChild(voice);
        card('c1', { into: voice });
        expect(spokenAllowCounts('c1')).toBe(true);
    });

    it("does not count while the voice screen's work-log sheet is open over it", () => {
        const voice = document.createElement('div');
        voice.setAttribute('aria-modal', 'true');
        document.body.appendChild(voice);
        card('c1', { into: voice });
        const sheet = document.createElement('aside');
        sheet.className = 'vs-sheet is-open';
        voice.appendChild(sheet);
        expect(spokenAllowCounts('c1')).toBe(false);
        sheet.className = 'vs-sheet';
        expect(spokenAllowCounts('c1')).toBe(true);
    });

    it('does not count on a card hidden from view', () => {
        const hidden = document.createElement('div');
        hidden.setAttribute('aria-hidden', 'true');
        document.body.appendChild(hidden);
        card('c1', { into: hidden });
        expect(uncoveredApprovalCard('c1')).toBeNull();
    });

    it('does not count under the sidebar drawer on a narrow window', () => {
        const el = card('c1');
        const sidebar = document.createElement('aside');
        sidebar.className = 'sb is-open';
        document.body.appendChild(sidebar);
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width') }));
        expect(approvalCardCovered(el)).toBe(true);
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        expect(approvalCardCovered(el)).toBe(false);
    });
});
