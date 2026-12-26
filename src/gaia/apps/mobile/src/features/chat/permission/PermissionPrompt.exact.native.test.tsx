// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** What an approval card shows of a call is drawn character for character, in German at the largest text. */

import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translate } from '@webui/i18n/registry';
import type { GaiaNotification } from '@webui/types/agent';

import { useLocaleStore } from '@/state/locale';
import { prompt } from '@/test-support/approvalPhone';
import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
// Text listens to the catalog from the start, as in the app.
import '@/ui/text/Text';

import { PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const HIDDEN = { includeHiddenElements: true };
const show = (p: GaiaNotification) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={560} onAnswer={() => {}} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );

/** Each run of text as it is drawn: a string child of one host element. */
function drawn(): string[] {
    const found: string[] = [];
    const walk = (node: unknown) => {
        if (typeof node === 'string') found.push(node);
        else if (Array.isArray(node)) node.forEach(walk);
        else if (node && typeof node === 'object') walk((node as { children?: unknown }).children);
    };
    walk(screen.toJSON());
    return found;
}

afterEach(async () => {
    await act(async () => useLocaleStore.getState().setLocale(null));
    jest.restoreAllMocks();
});

describeNative('exact text on an approval card', () => {
    // Also one of GAIA's own lines, so only the card keeps it as it is.
    const OWN_WORDS = 'Modellserver-Einstellungen';
    const COMMAND = 'open "Einstellungen › Datenschutz"';
    const PATH = '/home/sam/Einstellungen ›/notes.txt';
    // The card's own, for a path only: names' spaces don't break, folders do.
    const SHOWN_PATH = '/home/\u200Bsam/\u200BEinstellungen\u00A0›/\u200Bnotes.txt';
    const ARGUMENT = 'Einstellungen › Datenschutz';

    beforeEach(() => {
        atFontScale(3.1);
        useLocaleStore.getState().setLocale('de');
        expect(translate('de', 'settings.advanced.serverTitle')).toBe(OWN_WORDS);
    });

    it.each([
        ['a command', 'run_shell_command', { command: COMMAND }, COMMAND],
        ['a file path', 'write_file', { file_path: PATH, content: 'x' }, SHOWN_PATH],
        ['an argument', 'frobnicate', { note: ARGUMENT }, ARGUMENT],
        ['an argument that reads like a GAIA message', 'frobnicate', { note: OWN_WORDS }, OWN_WORDS],
    ])('draws %s character for character', async (_what, tool, args, exact) => {
        await show(prompt(tool, args));
        expect(screen.getByTestId('perm-head', HIDDEN)).toBeTruthy();
        expect(drawn().filter((text) => text.includes('Ein') || text.includes('Modell'))).toContainEqual(expect.stringContaining(exact));
    });
});
