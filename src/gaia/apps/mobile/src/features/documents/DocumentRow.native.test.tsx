// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { DocumentListResponse } from '@/api/client.types';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { translator } from '@/i18n/useT';
import { Text, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { INDEX_FAILURE_AWAY } from '@webui/utils/documentFailure';

import { DocumentRow } from './DocumentRow';

type Doc = DocumentListResponse['documents'][number];

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>{children}</SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);

const failed = (last_error: string) =>
    ({
        id: 'b',
        filename: 'bad.pdf',
        filepath: '/docs/bad.pdf',
        file_size: 1024,
        chunk_count: 0,
        indexed_at: null,
        indexing_status: 'failed',
        last_error,
    }) as unknown as Doc;

describeNative('DocumentRow failure reason', () => {
    it('renders the raw reason as a muted LTR detail', async () => {
        await render(
            <>
                <Text tone="muted" testID="muted-ref">reference</Text>
                <DocumentRow document={failed('RAG indexing failed for bad.pdf: the file is damaged')} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />
            </>,
            { wrapper: wrap },
        );
        const reason = screen.getByText('the file is damaged') as unknown as { props: { style: { writingDirection?: string; color?: string } } };
        expect(reason.props.style.writingDirection).toBe('ltr');
        const muted = screen.getByTestId('muted-ref') as unknown as { props: { style: { color?: string } } };
        expect(reason.props.style.color).toBe(muted.props.style.color);
    });
});

describeNative('DocumentRow indexing progress', () => {
    it('keeps the percent sign inside the left-to-right number', async () => {
        const indexing = { ...failed(''), indexing_status: 'indexing', last_error: null } as unknown as Doc;
        await render(
            <DocumentRow document={indexing} progress={{ phase: 'embedding', done: 38, total: 100 }} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />,
            { wrapper: wrap },
        );
        expect(screen.getByText(/\u206638%\u2069/)).toBeTruthy();
    });
});

const complete = {
    id: 'c',
    filename: 'd4-demo-trip-planning-notes-final.txt',
    filepath: '/docs/d4-demo-trip-planning-notes-final.txt',
    file_size: 2048,
    chunk_count: 3,
    indexed_at: null,
    indexing_status: 'complete',
} as unknown as Doc;

const renderComplete = () =>
    render(<DocumentRow document={complete} now={Date.now()} retrying={false} onPreview={jest.fn()} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />, { wrapper: wrap });

describeNative('DocumentRow name and actions', () => {
    afterEach(() => jest.restoreAllMocks());

    it('keeps the name on one line, cut in the middle, and opens it whole on a tap', async () => {
        await renderComplete();
        const name = screen.getByText(/\.txt/) as unknown as { props: { numberOfLines?: number; ellipsizeMode?: string } };
        expect(name.props.numberOfLines).toBe(1);
        expect(name.props.ellipsizeMode).toBe('middle');
        await fireEvent.press(screen.getByTestId('doc-row-main'));
        expect(screen.getByRole('header', { name: /d4-demo-trip-planning-notes-final\.txt/ })).toBeTruthy();
    });

    it('at normal size the actions sit beside the name', async () => {
        await renderComplete();
        expect(within(screen.getByTestId('list-row-trailing')).queryByTestId('doc-actions')).not.toBeNull();
    });

    it('at large text the actions move to their own row after the name', async () => {
        atFontScale(AX_FONT_SCALE);
        await renderComplete();
        expect(within(screen.getByTestId('doc-row-main')).queryByTestId('doc-actions')).toBeNull();
        expect(screen.getByTestId('doc-actions')).toBeTruthy();
        const name = screen.getByText(/\.txt/) as unknown as { props: { numberOfLines?: number } };
        expect(name.props.numberOfLines).toBe(2);
    });

    // A tap beside an icon must do nothing, never open the sheet: the row's target and the icons' don't meet.
    it.each([1, AX_FONT_SCALE])('keeps the icons’ targets apart from the row’s at text scale %s', async (scale) => {
        atFontScale(scale);
        const onRemove = jest.fn();
        const onPreview = jest.fn();
        await render(<DocumentRow document={complete} now={Date.now()} retrying={false} onPreview={onPreview} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={onRemove} />, { wrapper: wrap });
        const row = screen.getByTestId('doc-row-main');
        expect(row.props.hitSlop).toBeUndefined();
        expect(within(row).queryByTestId('doc-actions')).toBeNull();
        const icons = within(screen.getByTestId('doc-actions')).getAllByRole('button');
        expect(icons).toHaveLength(2);
        for (const icon of icons) await fireEvent.press(icon);
        expect(onPreview).toHaveBeenCalledTimes(1);
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('header', { name: /d4-demo/ })).toBeNull();
        if (scale > 1) expect(StyleSheet.flatten(screen.getByTestId('doc-actions-below').props.style).paddingVertical).toBeGreaterThanOrEqual(12);
    });
});

describeNative('DocumentRow reason alignment', () => {
    it('left-aligns the PC reason like a log line, so it does not hug the right in Arabic', async () => {
        await render(
            <DocumentRow document={failed('RAG indexing failed for bad.pdf: the file is damaged')} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />,
            { wrapper: wrap },
        );
        const reason = screen.getByText('the file is damaged') as unknown as { props: { style: { writingDirection?: string; textAlign?: string } } };
        expect(reason.props.style.writingDirection).toBe('ltr');
        expect(reason.props.style.textAlign).toBe('left');
    });
});

describeNative('DocumentRow model-server failures', () => {
    const t = translator('en');
    const row = (error_kind: string) => (
        <DocumentRow document={{ ...failed('connect ECONNREFUSED'), error_kind } as unknown as Doc} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />
    );

    it('shows a busy document as failed with its retry reason, and a down one as waiting', async () => {
        const busy = await render(row('model_server_busy'), { wrapper: wrap });
        expect(screen.getByText(t('docs.failed'))).toBeTruthy();
        expect(screen.getByText(t('docs.serverBusy'))).toBeTruthy();
        expect(screen.getByText(t('docs.retry'))).toBeTruthy();
        await busy.unmount();
        await render(row('model_server_down'), { wrapper: wrap });
        expect(screen.getByText(t('docs.waiting'))).toBeTruthy();
        expect(screen.getByText(t('docs.serverDown'))).toBeTruthy();
    });
});

describeNative('DocumentRow with the PC stand-in failure', () => {
    const row = (document: Doc) =>
        render(<DocumentRow document={document} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />, { wrapper: wrap });
    const SEE_PC = "GAIA couldn't add this file. Try again, or see why in GAIA on your PC.";

    it('hides the sentence and says to see the PC, on a row with no kind', async () => {
        await row(failed(INDEX_FAILURE_AWAY));
        expect(screen.queryByText(/server logs/)).toBeNull();
        expect(screen.getByText(SEE_PC)).toBeTruthy();
        expect(screen.getByLabelText(`Failed: ${SEE_PC}`, { includeHiddenElements: false })).toBeTruthy();
    });

    it('says to see the PC on a row with no recorded error, and reads it aloud', async () => {
        await row({ ...failed(''), last_error: null } as unknown as Doc);
        expect(screen.getByText(SEE_PC)).toBeTruthy();
        expect(screen.queryByText(/didn't record why/)).toBeNull();
        expect(screen.getByLabelText(`Failed: ${SEE_PC}`, { includeHiddenElements: false })).toBeTruthy();
    });

    it('still shows a real error and reads it aloud', async () => {
        await row(failed('RAG indexing failed for bad.pdf: the file is damaged'));
        expect(screen.getByText('the file is damaged')).toBeTruthy();
        expect(screen.queryByText(SEE_PC)).toBeNull();
        expect(screen.getByLabelText('Failed: the file is damaged', { includeHiddenElements: false })).toBeTruthy();
    });

    it('shows only the hint on a damaged row', async () => {
        const hint = translator('en')('docs.failureHint.corrupted');
        await row({ ...failed(INDEX_FAILURE_AWAY), error_kind: 'corrupted' } as unknown as Doc);
        expect(screen.getAllByText(hint)).toHaveLength(1);
        expect(screen.queryByText(SEE_PC)).toBeNull();
        expect(screen.queryByText(/server logs/)).toBeNull();
    });

    it('shows no reason line under a hint even when the error is real', async () => {
        await row({ ...failed('RAG indexing failed for bad.pdf: the file is damaged'), error_kind: 'corrupted' } as unknown as Doc);
        expect(screen.queryByText('the file is damaged')).toBeNull();
    });
});

describeNative('DocumentRow badge accessibility', () => {
    const row = (document: Doc) =>
        render(<DocumentRow document={document} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />, { wrapper: wrap });

    it("exposes a damaged file's Can't be read badge to a screen reader, saying the hint", async () => {
        const hint = translator('en')('docs.failureHint.corrupted');
        await row({ ...failed(INDEX_FAILURE_AWAY), error_kind: 'corrupted' } as unknown as Doc);
        const badge = screen.getByLabelText(`Can't be read: ${hint}`, { includeHiddenElements: false });
        expect(badge.props.accessible).toBe(true);
    });

    it("exposes a plain failed row's badge", async () => {
        await row(failed(INDEX_FAILURE_AWAY));
        expect(screen.getByLabelText(/^Failed: /, { includeHiddenElements: false }).props.accessible).toBe(true);
    });
});

describeNative('DocumentRow images waiting for a yes', () => {
    const FIREWORKS = { reader: 'fireworks', provider: 'Fireworks AI' };

    it.each([
        ['changed', 'Changed on your PC. GAIA read the new text, but not its images and scanned pages, because they would go to Fireworks AI.'],
        ['added', "GAIA read the text, but not the images and scanned pages. They would go to Fireworks AI, which you haven't agreed to."],
        ['added_unread', "GAIA didn't read this file. Its images would go to Fireworks AI, which you haven't agreed to."],
        ['changed_unread', "Changed on your PC. GAIA hasn't read the new version, because it would go to Fireworks AI."],
    ] as const)('%s says why, with Read again and no other error', async (state, sentence) => {
        const onRetry = jest.fn();
        const unread = state === 'added_unread';
        const doc = { ...failed(INDEX_FAILURE_AWAY), indexing_status: unread ? 'failed' : 'complete', error_kind: unread ? 'images_withheld' : null, images_held: { state, ...FIREWORKS } } as unknown as Doc;
        await render(<DocumentRow document={doc} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={onRetry} onRemove={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByText(sentence)).toBeTruthy();
        expect(screen.queryByText('Failed')).toBeNull();
        expect(screen.queryByText('Retry')).toBeNull();
        await fireEvent.press(screen.getByRole('button', { name: 'Read again: bad.pdf' }));
        expect(onRetry).toHaveBeenCalledWith('b');
    });

    it.each([
        [false, "GAIA hasn't read the images and scanned pages yet. They stay on your PC.", 1],
        [true, 'GAIA will read the images and scanned pages on your PC soon.', 0],
    ])('is quiet about images a model on the PC reads (by itself: %s)', async (reads_soon, sentence, buttons) => {
        const doc = { ...failed(INDEX_FAILURE_AWAY), indexing_status: 'complete', error_kind: null, images_held: { state: 'changed', reader: 'this_pc', provider: null, reads_soon } } as unknown as Doc;
        await render(
            <>
                <Text role="caption" tone="muted" testID="muted-ref">reference</Text>
                <DocumentRow document={doc} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />
            </>,
            { wrapper: wrap },
        );
        expect(StyleSheet.flatten(screen.getByText(sentence).props.style).color).toBe(StyleSheet.flatten(screen.getByTestId('muted-ref').props.style).color);
        expect(screen.queryAllByRole('button', { name: 'Read again: bad.pdf' })).toHaveLength(buttons);
    });

    it.each([
        [{ reader: 'this_pc', provider: null }, "GAIA couldn't read some of the images and scanned pages."],
        [FIREWORKS, "GAIA couldn't read some of the images and scanned pages. Reading them again sends them to Fireworks AI."],
    ])('says some images could not be read, and offers another try (%o)', async (reader, sentence) => {
        const onRetry = jest.fn();
        const doc = { ...failed(INDEX_FAILURE_AWAY), indexing_status: 'complete', error_kind: null, images_held: { state: 'added', ...reader, failed: true } } as unknown as Doc;
        await render(
            <>
                <Text role="caption" tone="warning" testID="warning-ref">reference</Text>
                <DocumentRow document={doc} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={onRetry} onRemove={jest.fn()} />
            </>,
            { wrapper: wrap },
        );
        expect(StyleSheet.flatten(screen.getByText(sentence).props.style).color).toBe(StyleSheet.flatten(screen.getByTestId('warning-ref').props.style).color);
        await fireEvent.press(screen.getByRole('button', { name: 'Read again: bad.pdf' }));
        expect(onRetry).toHaveBeenCalledWith('b');
    });

    it('says a file broke when it did so after its images were held', async () => {
        const doc = { ...failed(INDEX_FAILURE_AWAY), error_kind: 'corrupted', images_held: { state: 'changed', ...FIREWORKS } } as unknown as Doc;
        await render(<DocumentRow document={doc} now={Date.now()} retrying={false} onCancel={jest.fn()} onRetry={jest.fn()} onRemove={jest.fn()} />, { wrapper: wrap });
        expect(screen.queryByText(/Fireworks/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Retry indexing bad.pdf' })).toBeTruthy();
    });
});
