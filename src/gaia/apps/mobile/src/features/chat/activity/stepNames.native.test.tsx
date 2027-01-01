// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { AgentStep } from '@webui/types';
import { toolRowText } from '@webui/utils/agentActivity.core';
import { Text as RNText } from 'react-native';

import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';
import { spoken } from '@/ui/theme/a11y';
import { wordWidth } from '@/ui/text/fitBreaks';

import { lineNames } from './stepNames';
import { ToolStepRow } from './ToolStepRow';

const step = (narration: string, detail?: string): AgentStep => ({
    id: 1, type: 'tool', label: 'Using tool', tool: 'read_file', narration, detail, modelTitle: true, result: 'done', active: false, success: true, timestamp: 1,
});

let room = 2000;
beforeEach(() => Object.defineProperty(RNText.prototype, 'offsetWidth', { configurable: true, get: () => room }));
afterEach(() => {
    delete (RNText.prototype as unknown as { offsetWidth?: number }).offsetWidth;
    useLocaleStore.setState({ locale: null });
    room = 2000;
});

const show = async (given: AgentStep) => render(<ToolStepRow step={given} now={0} testID="row" />, { wrapper: ThemeProvider });
const drawn = () => [screen.getByText(/year|known/).props.children].flat().join('');

describe('a file name in a step’s line', () => {
    const line = 'Read ~/Documents/last-year.txt';

    it('is drawn whole where it fits a line', async () => {
        await show(step(line, 'path: ~/Documents/last-year.txt'));
        expect(drawn()).toBe('Read \u2066~/\u2060Documents/\u2060last\u2011year.txt\u2069');
    });

    it('breaks between folders, and keeps the name, where only the name fits', async () => {
        room = wordWidth('last-year.txt', { size: 17, heavy: true }) + 12;
        await show(step(line));
        expect(drawn()).toContain('/\u200Blast\u2011year.txt');
    });

    it('still breaks when the name is wider than the line', async () => {
        room = 40;
        await show(step(line));
        expect(drawn()).toContain('last-year.txt');
    });

    it('is spoken with its plain hyphen', async () => {
        await show(step(line));
        expect(screen.getByTestId('row').props.accessibilityLabel).toBe(line);
        expect(screen.getByText(/year/).props.accessibilityLabel).toBe(line);
    });

    it('puts no drawing characters into text that can be selected or copied', async () => {
        const path = '~/Documents/last-year.txt';
        await show({ ...step(line, `path: ${path}`), result: path });
        await fireEvent.press(screen.getByTestId('row'));
        await fireEvent.press(screen.getByText(translator('en')('activity.details')));
        const text = (id: string) => [screen.getByTestId(id).props.children].flat().join('');
        const args = within(screen.getByTestId('step-arguments')).getByText(/year/).props.children;
        for (const copied of [text('step-input'), [args].flat().join(''), text('step-result')]) {
            expect(copied).toContain('last-year.txt');
            expect(copied).not.toMatch(/[\u2011\u2060\u200B]/);
        }
    });

    it('leaves an ordinary hyphenated word alone', async () => {
        await show(step('Searched for well-known fixes'));
        expect(drawn()).toBe('Searched for well-known fixes');
    });

    it('stays left to right in Arabic', async () => {
        useLocaleStore.setState({ locale: 'ar' });
        const given = { ...step('Reading file: ~/Documents/last-year.txt'), modelTitle: false };
        await show(given);
        expect(drawn()).toContain('\u2066~/\u2060Documents/\u2060last\u2011year.txt\u2069');
        expect(screen.getByTestId('row').props.accessibilityLabel).toBe(spoken(toolRowText(given, translator('ar'))));
    });
});

describe('lineNames', () => {
    const names = (line: string, detail?: string) => lineNames(line, step(line, detail));

    it('finds names with an extension and paths', () => {
        expect(names('Read last-year.txt.')).toEqual(['last-year.txt']);
        expect(names('Listed ~/my-notes and /var/tmp-files/x')).toEqual(['~/my-notes', '/var/tmp-files/x']);
        expect(names('Ran command: cat "C:\\a-b\\c.log"')).toEqual(['C:\\a-b\\c.log']);
    });

    it('takes a name with spaces from the step’s own arguments', () => {
        expect(names('Read file: Q-3 report.pdf', 'path: /home/me/Q-3 report.pdf')).toContain('Q-3 report.pdf');
    });

    it('marks no words, commands or web addresses', () => {
        for (const line of [
            'Compared read/write and/or well-known e.g. options', 'Fetched https://amd-gaia.ai/docs/a-b.html',
            'Fetched amd-gaia.ai/docs/a-b.html', 'Searched web: my-site.com', 'Ran command: /help --dry-run', 'Wrote to a-b@example.com',
        ]) {
            expect(names(line)).toEqual([]);
        }
    });
});
