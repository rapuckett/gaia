import { describe, expect, it } from 'vitest';
import { translator } from '../../i18n/useT';
import type { GaiaNotification } from '../../types/agent';
import { alwaysBrowserSite, alwaysScopeRef, alwaysScopeText } from '../permissionPrompts.core';

/** What gaiacpp's sidecar sends (cpp/agents/gaiacpp/sidecar.cpp): the grant's key, and its words in English. */
const WORDS = 'Use GAIA Browser on https://example.com';
const card = { tool: 'browser_click', toolLabel: 'Click', alwaysScope: 'browser_site:site:https://example.com', alwaysLabel: WORDS } as unknown as GaiaNotification;

describe('an "always allow" for a site in GAIA Browser', () => {
    it.each([['key', card], ['words', { ...card, alwaysScope: WORDS }]])('names its site, from its %s', (_, sent) => {
        expect(alwaysBrowserSite(sent)).toBe('https://example.com');
    });

    it('is never a phrase put into "Always allow {scope}"', () => {
        const t = translator('en');
        expect(alwaysScopeRef(card)).toBeNull();
        expect(alwaysScopeText(card, t)).toBeNull();
    });

    it('reads as one sentence on the button, for this chat and every chat', () => {
        const t = translator('en');
        const site = 'https://example.com';
        expect(t.bare('mobileApp.approval.always.browser', { site })).toBe('Always allow using GAIA Browser on https://example.com in this chat');
        expect(t.bare('mobileApp.approval.alwaysEvery.browser', { site })).toBe('Always allow using GAIA Browser on https://example.com in every chat');
    });

    it.each(['de', 'es-419', 'pt-BR', 'ar'] as const)('is translated in %s, and still names the site', (lang) => {
        const t = translator(lang);
        for (const key of ['mobileApp.approval.always.browser', 'mobileApp.approval.alwaysEvery.browser', 'mobileApp.approval.alwaysHint.browser', 'mobileApp.approval.alwaysHintEvery.browser'] as const) {
            const said = t.bare(key, { site: 'https://example.com' });
            expect(said).toContain('https://example.com');
            expect(said).not.toMatch(/Use GAIA|using|Always allow/);
        }
    });
});
