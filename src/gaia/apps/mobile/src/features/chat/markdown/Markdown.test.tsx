// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';

import { CODE_COLLAPSE_LINES } from '@webui/utils/longContent';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { ThemeProvider } from '@/ui';

import { FileScopeContext } from '@/features/files/scopeContext';
import { usePreviewStore } from '@/features/files/previewStore';

import { Markdown } from './Markdown';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const code = Array.from({ length: CODE_COLLAPSE_LINES + 5 }, (_, i) => `line ${i}`).join('\n');
const answer = [
    '# Plan',
    '```ts\n' + code + '\n```',
    '| Name | Count |\n| --- | --- |\n| apples | 3 |',
    'Click [bad](javascript:alert(1)) or [good](https://example.com).',
    'Logs: C:\\Users\\me\\.gaia\\app.log',
].join('\n\n');

describe('Markdown', () => {
    it('shows an answer that streamed in exactly as one that was there from the start', async () => {
        const draw = (text: string, streaming: boolean) => (
            <ThemeProvider>
                <Markdown text={text} streaming={streaming} />
            </ThemeProvider>
        );
        // The definition at the end turns the reference at the start into a link.
        const whole = `See [docs].\n\n- a\n- b\n\n  more\n\n${answer}\n\nFour\n===\n\n[docs]: https://example.com`;
        await render(draw(whole, false));
        // As text: two drawings never share their handlers.
        const expected = JSON.stringify(screen.toJSON(), null, 1);
        await screen.unmount();

        jest.useFakeTimers();
        try {
            await render(draw('', true));
            for (let end = 0; end < whole.length; end += 23) {
                await screen.rerender(draw(whole.slice(0, end), true));
                await act(async () => jest.advanceTimersByTime(100));
            }
            expect(screen.getByText('apples')).toBeTruthy();
            await screen.rerender(draw(whole, false));
            expect(JSON.stringify(screen.toJSON(), null, 1)).toBe(expected);
        } finally {
            jest.useRealTimers();
        }
    });

    it('renders headings, a collapsed code block, a table, safe links and Windows paths as text', async () => {
        const t = translator('en');
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        await render(
            <ThemeProvider>
                <Markdown text={answer} />
            </ThemeProvider>,
        );

        expect(screen.getByText('Plan')).toBeTruthy();
        expect(screen.getByText(t('code.expand', { size: `${CODE_COLLAPSE_LINES + 5} lines` }))).toBeTruthy();
        expect(screen.queryByText(/line 24/)).toBeNull();
        expect(screen.getByText('apples')).toBeTruthy();

        // javascript: opens nothing and tells the person why; https: opens.
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        screen.getAllByText(/bad/).forEach((el) => el.props.onPress?.());
        expect(alert).toHaveBeenCalledWith(t('mobileApp.link.blockedTitle'), expect.stringContaining('javascript'), [expect.objectContaining({ text: 'OK' })]);
        expect(open).not.toHaveBeenCalled();
        screen.getByText('good').props.onPress();
        expect(open).toHaveBeenCalledWith('https://example.com');
        expect(open).toHaveBeenCalledTimes(1);

        const paths = screen.getAllByText(/C:\\Users\\me\\\.gaia\\app\.log/);
        expect(paths.length).toBeGreaterThan(0);
        expect(paths.every((el) => el.props.onPress === undefined)).toBe(true);
    });

    it('shows an edge fade on a table wider than the answer and none on one that fits', async () => {
        const wide = '| A | B |\n| --- | --- |\n| 1 | 2 |';
        await render(
            <ThemeProvider>
                <Markdown text={wide} />
            </ThemeProvider>,
        );
        const scroller = screen.getByTestId(/-table$/);
        expect(screen.queryByTestId(/-table-fade$/)).toBeNull();
        await act(async () => fireEvent(scroller, 'layout', { nativeEvent: { layout: { width: 300, height: 80 } } }));
        await act(async () => fireEvent(scroller, 'contentSizeChange', 300, 80));
        expect(screen.queryByTestId(/-table-fade$/)).toBeNull();
        await act(async () => fireEvent(scroller, 'contentSizeChange', 640, 80));
        expect(screen.getByTestId(/-table-fade$/)).toBeTruthy();
        expect(screen.queryByTestId(/-table-fade-start$/)).toBeNull();
    });

    it('scrolls a long code line sideways inside its block, with a fade at the edge', async () => {
        await render(
            <ThemeProvider>
                <Markdown text={'```sh\n' + 'x'.repeat(300) + '\n```'} />
            </ThemeProvider>,
        );
        const scroller = screen.getByTestId('code-block-scroll');
        expect(scroller.props.horizontal).toBe(true);
        await act(async () => fireEvent(scroller, 'layout', { nativeEvent: { layout: { width: 288, height: 40 } } }));
        await act(async () => fireEvent(scroller, 'contentSizeChange', 2000, 40));
        expect(screen.getByTestId('code-block-scroll-fade')).toBeTruthy();
    });

    it('opens a cited library file in the in-app preview at its page, never in the browser, and shows library notices as notes', async () => {
        useConnectionStore.getState().setConnection({ baseUrl: 'http://pc.local:4200/', token: null });
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        open.mockClear();
        await render(
            <ThemeProvider>
                <FileScopeContext.Provider value="s1">
                    <Markdown
                        text="See `quarterly-report.pdf` on page 12."
                        documents={[{ id: 'doc 1', filename: 'quarterly-report.pdf' }]}
                        notes={['Added to your library as a copy.']}
                    />
                </FileScopeContext.Provider>
            </ThemeProvider>,
        );
        screen.getByText(/quarterly-report\.pdf/).props.onPress();
        expect(usePreviewStore.getState().target).toEqual({ kind: 'document', docId: 'doc 1', name: 'quarterly-report.pdf', sessionId: 's1', page: 12 });
        expect(open).not.toHaveBeenCalled();
        expect(screen.getByRole('note')).toBeTruthy();
    });

    it('links a Windows path to the preview only when a chat is in scope', async () => {
        await render(
            <ThemeProvider>
                <FileScopeContext.Provider value="s1">
                    <Markdown text={'Saved to `C:\\out\\a.txt`.'} />
                </FileScopeContext.Provider>
            </ThemeProvider>,
        );
        screen.getByText(/a\.txt/).props.onPress();
        expect(usePreviewStore.getState().target).toEqual({ kind: 'path', path: 'C:\\out\\a.txt', sessionId: 's1' });
    });

    it.each([
        ['/Users/me/report.pdf', '/Users/me/report.pdf'],
        ['/Users/a b/c.txt', '/Users/a b/c.txt'],
        ['file:///home/me/My%20Notes.txt', '/home/me/My Notes.txt'],
    ])('links the inline-code path %s to the preview of %s, never the browser', async (code, path) => {
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        open.mockClear();
        await render(
            <ThemeProvider>
                <FileScopeContext.Provider value="s1">
                    <Markdown text={`Saved to \`${code}\`.`} />
                </FileScopeContext.Provider>
            </ThemeProvider>,
        );
        screen.getByText(`\u2066${code}\u2069`).props.onPress();
        expect(usePreviewStore.getState().target).toEqual({ kind: 'path', path, sessionId: 's1' });
        expect(open).not.toHaveBeenCalled();
    });

    it.each(['/', '~/notes.txt', 'https://example.com/a.txt'])('leaves the inline code %s unlinked', async (code) => {
        await render(
            <ThemeProvider>
                <FileScopeContext.Provider value="s1">
                    <Markdown text={`Try \`${code}\`.`} />
                </FileScopeContext.Provider>
            </ThemeProvider>,
        );
        expect(screen.getByText(`\u2066${code}\u2069`).props.onPress).toBeUndefined();
    });

    it('a markdown image is a link that says it opens in the browser and does not load here', async () => {
        const t = translator('en');
        await render(
            <ThemeProvider>
                <Markdown text="![a chart](https://example.com/chart.png) and [a page](https://example.com)" />
            </ThemeProvider>,
        );
        expect(screen.getByText('a chart').props.accessibilityHint).toBe(t('md.remoteImage'));
        expect(screen.getByText('a page').props.accessibilityHint).toBeUndefined();
    });

    it('formatting variant renders a link, an image, a heading and HTML as plain text', async () => {
        const text = '# Urgent\n\nOpen [the form](https://example.com/login) ![pic](https://example.com/p.png) <b>raw</b>';
        await render(
            <ThemeProvider>
                <Markdown text={text} variant="formatting" />
            </ThemeProvider>,
        );
        const form = screen.getByText(/the form/);
        expect(form.props.onPress).toBeUndefined();
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.queryByText(/pic|p\.png/)).toBeNull();
        expect(screen.getByText('Urgent').props.accessibilityRole).not.toBe('header');
        expect(screen.getByText(/<b>raw<\/b>/)).toBeTruthy();
    });
});
