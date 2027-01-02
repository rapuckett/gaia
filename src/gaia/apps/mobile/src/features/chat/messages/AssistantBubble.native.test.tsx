// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { FileScopeContext } from '@/features/files/scopeContext';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import * as Clipboard from 'expo-clipboard';

import type { DocumentResponse, Message } from '@/api/client.types';
import { ThemeProvider, useAppearance } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { SERVER_CANCELLED_TEXT } from '@webui/utils/turnEnding.core';

import { AssistantBubble } from './AssistantBubble';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const reply = (content: string): Message => ({
    id: 2,
    session_id: 's',
    role: 'assistant',
    content,
    created_at: '2026-11-13T14:05:09Z',
    rag_sources: null,
});

const show = (content: string, available?: boolean, documents: DocumentResponse[] = [], speech: FakeSpeech | null = null, extra: Partial<Message> = {}) =>
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={createFakeClient(available === undefined ? { documents: { documents, total: documents.length, total_chunks: 0, total_size_bytes: 0 } } : { documents: { documents, total: documents.length, total_chunks: 0, total_size_bytes: 0 }, speechSettings: { voice: 'af_heart', speed: 100, auto: false, min_speed: 50, max_speed: 200, voices: [], available } }) as never}>
                <ThemeProvider>
                    <SpeechOverride.Provider value={{ speech, os: 'ios' }}>
                        <SheetHost>
                            <FileScopeContext.Provider value="s">
                                <AssistantBubble message={{ ...reply(content), ...extra }} />
                            </FileScopeContext.Provider>
                        </SheetHost>
                    </SpeechOverride.Provider>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const BUDGET: DocumentResponse = { id: 'doc-1', filename: 'Q4-budget-review.txt', filepath: '/docs/Q4-budget-review.txt', file_size: 10, chunk_count: 1, indexed_at: '2026-11-13T14:00:00Z' };
const CITING = 'According to Q4-budget-review.txt, travel is over budget by 2,200.';

describeNative('AssistantBubble library citations', () => {
    it('links a library document the answer names', async () => {
        const view = await show(CITING, undefined, [BUDGET]);
        expect(await view.findByTestId('citation-link')).toBeTruthy();
    });

    it('shows no link when the library is empty', async () => {
        const view = await show(CITING);
        await view.findByText(/travel is over budget/);
        expect(view.queryByTestId('citation-link')).toBeNull();
    });
});

describeNative('AssistantBubble screen-reader grouping', () => {
    it('reads plain prose as one element with an actions entry, and leaves a reply with links walkable', async () => {
        await show('Plain answer without links.');
        const group = screen.getByText(/Plain answer/).parent;
        let node = group;
        while (node && node.props.accessible !== true && node.props.accessible !== false) node = node.parent;
        expect(node?.props.accessible).toBe(true);
        expect(node?.props.accessibilityActions?.length).toBeGreaterThan(0);
    });

    it('keeps the Copy button of a failed formula its own element, outside any merged group', async () => {
        const view = await show('This one is cut off:\n\n$$\\frac{1}{$$\n\nand more.');
        const copy = await view.findByLabelText(translator('en')('code.copyAria'));
        for (let node = copy.parent; node; node = node.parent) expect(node.props.accessible).not.toBe(true);
        const scroller = view.getByTestId('code-block-scroll');
        expect(scroller.props.showsHorizontalScrollIndicator).toBe(false);
        expect(scroller.props.showsVerticalScrollIndicator).toBe(false);
    });
});

describeNative('AssistantBubble read aloud button', () => {
    const label = translator('en')('readAloud.read');

    it("is hidden in a build without the phone's own voice", async () => {
        await show('A spoken answer.', true);
        await new Promise((r) => setTimeout(r, 50));
        expect(screen.queryByLabelText(label)).toBeNull();
    });

    it("is shown with the phone's own voice, even where the PC hasn't verified its voice", async () => {
        await show('A spoken answer.', false, [], new FakeSpeech());
        expect(await screen.findByLabelText(label)).toBeTruthy();
    });

    it("offers read aloud in the long-press sheet only with the phone's own voice", async () => {
        await show('A spoken answer.', true);
        await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
        fireEvent(screen.getByText(/A spoken answer/), 'longPress');
        expect(await screen.findByText(translator('en')('msg.copy'))).toBeTruthy();
        expect(screen.queryByText(label)).toBeNull();
    });

    it("lists read aloud in the long-press sheet with the phone's own voice", async () => {
        await show('A spoken answer.', false, [], new FakeSpeech());
        fireEvent(screen.getByText(/A spoken answer/), 'longPress');
        expect(await screen.findByText(label)).toBeTruthy();
    });
});

describeNative('AssistantBubble failed turn', () => {
    const order = (json: string, marks: string[]) => marks.map((m) => json.indexOf(m));

    it('reads steps, cause, the turn text, then the buttons, for an unclassified failure', async () => {
        useAppearance.setState({ showAnswerStats: true });
        const body = 'The model stopped while answering. Two sections were written first.';
        const content = `${body} GAIA saved a problem report: GF-20261124-144003-f8bf`;
        const { toJSON } = await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({}) as never}>
                    <ThemeProvider>
                        <SheetHost>
                            <AssistantBubble message={{ ...reply(content), failed: true }} latencyMs={800} />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const json = JSON.stringify(toJSON());
        const at = order(json, ['answer-footer', 'error-banner', 'Two sections were written first', 'pc-only-report']);
        useAppearance.setState({ showAnswerStats: false });
        expect(at.every((i) => i >= 0)).toBe(true);
        expect(at).toEqual([...at].sort((a, b) => a - b));
    });
});

describeNative('AssistantBubble spoken lead', () => {
    it('shows the spoken summary as its own plain, semibold paragraph above the answer', async () => {
        await show('<spoken>It is **sunny**.</spoken>\n\nHigh of 72.');
        const lead = screen.getByTestId('spoken-lead');
        expect(screen.getByText('It is **sunny**.')).toBeTruthy();
        expect(lead.props.accessibilityLabel).toBeUndefined();
        expect(screen.getByText(/High of 72/)).toBeTruthy();
        expect(screen.queryByText(/<spoken>/)).toBeNull();
    });

    it('lays out a mostly English lead that opens with an Arabic word left to right, left-aligned', async () => {
        await show('<spoken>مرحبا, which is hello in Arabic.</spoken>\n\nDetail.');
        const style = StyleSheet.flatten(screen.getByTestId('spoken-lead').props.style);
        expect(style.writingDirection).toBe('ltr');
        expect(style.textAlign).toBe('left');
    });

    it('shows no lead for an answer with no spoken block', async () => {
        await show('Plain answer.');
        expect(screen.queryByTestId('spoken-lead')).toBeNull();
    });
});

describeNative('AssistantBubble Copy on a stopped turn', () => {
    const step = (id: number, type: 'commentary' | 'thinking', detail: string) => ({ id, type, label: type, detail, active: false, timestamp: id });
    const shown = (message: Message) =>
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({}) as never}>
                    <ThemeProvider>
                        <SheetHost>
                            <AssistantBubble message={message} />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
    const copyLabel = () => translator('en')('msg.copy');

    beforeEach(() => (Clipboard.setStringAsync as jest.Mock).mockClear());

    it('copies the notes the turn wrote, not "Cancelled."', async () => {
        const agentSteps = [step(1, 'commentary', 'I will check the folder.'), step(2, 'thinking', 'private'), step(3, 'commentary', 'Found two files.')];
        const view = await shown({ ...reply('Cancelled.'), stopState: 'stopped', agentSteps });
        fireEvent.press(await view.findByLabelText(copyLabel()));
        await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('I will check the folder.\n\nFound two files.'));
    });

    it("copies a voice turn's note without the spoken tags", async () => {
        const agentSteps = [step(1, 'commentary', '<spoken>Four invoices.</spoken>\n\nTable below.')];
        const view = await shown({ ...reply('Cancelled.'), stopState: 'stopped', agentSteps });
        fireEvent.press(await view.findByLabelText(copyLabel()));
        await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Four invoices.\n\nTable below.'));
    });

    it('offers no Copy when the stopped turn wrote nothing', async () => {
        const view = await shown({ ...reply('Cancelled.'), stopState: 'stopped', agentSteps: [step(1, 'thinking', 'private')] });
        await view.findByTestId('stopped-note');
        expect(view.queryByLabelText(copyLabel())).toBeNull();
    });

    it('copies the partial answer of a stopped turn that has one', async () => {
        const view = await shown({ ...reply('Half an answ'), stopState: 'stopped' });
        fireEvent.press(await view.findByLabelText(copyLabel()));
        await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Half an answ'));
    });
});

describeNative('AssistantBubble server-down reply', () => {
    afterEach(() => useLocaleStore.setState({ locale: null }));

    it('reads in the interface language, not the backend English', async () => {
        useLocaleStore.setState({ locale: 'de' });
        const content = "The model server isn't answering. Start the model server, then send the message again.";
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({}) as never}>
                    <ThemeProvider>
                        <SheetHost>
                            <AssistantBubble message={{ ...reply(content), failed: true, failure: 'model_server_down' }} />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText(/Der Modellserver antwortet nicht/)).toBeTruthy();
        expect(screen.queryByText(/isn't answering/)).toBeNull();
    });
});

describeNative('AssistantBubble cut-off reply note', () => {
    const cut = 'Here is the start.\n\nOpenRouter took too long to answer. What was already written is kept above.';
    const mountCut = (failure: string) =>
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({}) as never}>
                    <ThemeProvider>
                        <SheetHost>
                            <FileScopeContext.Provider value="s">
                                <AssistantBubble message={{ ...reply(cut), failure } as Message} />
                            </FileScopeContext.Provider>
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );

    it('splits the note from what was written and words it for the app', async () => {
        const view = await mountCut('reply_cut');
        const note = await view.findByTestId('reply-cut-note');
        expect(note).toBeTruthy();
        expect(view.getByText(/Here is the start\./)).toBeTruthy();
        expect(view.queryByText(/start\.\s*OpenRouter took too long/)).toBeNull();
    });

    it('leaves a reply with another failure as sent', async () => {
        const view = await mountCut('other');
        await view.findByText(/Here is the start\./);
        expect(view.queryByTestId('reply-cut-note')).toBeNull();
    });
});

// Jest has no iOS touch system, so this can't prove a block scrolls; it guards the shape iOS needs.
const describeIos = Platform.OS === 'ios' ? describe : describe.skip;

describeIos('AssistantBubble wide blocks', () => {
    const WIDE = '```\nconst wide = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n$$x + y$$';
    const sheetAction = translator('en')('msg.delete');

    it('gives every sideways scroller in an answer its own long-press, which opens the message sheet once', async () => {
        const view = await show(WIDE);
        const scrollers = view.container.queryAll((node) => node.props.horizontal === true);
        expect(scrollers).toHaveLength(3);
        for (const scroller of scrollers) expect(within(scroller).getByTestId('scroll-long-press')).toBeTruthy();
        expect(view.queryAllByText(sheetAction)).toHaveLength(0);
        await fireEvent(within(view.getByTestId('code-block-scroll')).getByText(/const wide/), 'longPress');
        expect(await view.findAllByText(sheetAction)).toHaveLength(1);
    });

    it('holds no long-press for a cancelled answer', async () => {
        const view = await show(SERVER_CANCELLED_TEXT);
        expect(view.queryByTestId('scroll-long-press')).toBeNull();
    });
});

jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: { Light: 'light' } }));

describeNative('a reply the PC could not save', () => {
    const NOTE = "The disk is full (C:), so GAIA couldn't save this answer; copy it if you need it, then free some space and you can carry on.";

    it('says your PC\u2019s disk is full under the whole answer, and Copy copies it and says so', async () => {
        const view = await show('The whole answer.', undefined, [], null, { id: -5, notSaved: NOTE });
        expect(await view.findByText(/Your PC's disk is full \(.*C:.*\), so GAIA couldn't save this answer/)).toBeTruthy();
        expect(view.getByText(/The whole answer\./)).toBeTruthy();
        fireEvent.press(view.getByTestId('not-saved-copy'));
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith('The whole answer.');
        expect(await view.findByText(translator('en')('msg.copiedAria'))).toBeTruthy();
    });
});
