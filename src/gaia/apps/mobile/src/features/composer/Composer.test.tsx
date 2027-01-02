// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { MAX_MESSAGE_CHARS } from '@webui/utils/messageLimits';

import { Composer } from './Composer';
import type { Attachments } from './useAttachments';

jest.mock('./pasteOffer', () => ({
    ...jest.requireActual('./pasteOffer'),
    pastedTextFile: jest.fn(async ({ text, lines }: { text: string; lines: number }) => ({ name: `pasted-text-${lines}-lines.txt`, uri: 'file:///cache/p.txt', mimeType: 'text/plain', size: text.length })),
}));
jest.mock('./AttachButton', () => ({ AttachButton: 'AttachButton' }));
jest.mock('./AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));

jest.mock('@/i18n/useT', () => ({ useLocaleCode: () => 'en', useT: () => Object.assign((key: string) => key, { bare: (key: string) => key, plural: (key: string) => key }) }));
jest.mock('@/ui/icons', () => ({ ArrowUp: 'ArrowUp', AudioLines: 'AudioLines', Square: 'Square' }));
jest.mock('@/ui', () => {
    const { createElement: mockElement } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => mockElement(type, props, props.children as ReactNode);
    return {
        Button: host('Button'),
        IconButton: host('IconButton'), ActionButton: host('ActionButton'),
        Notice: host('Notice'),
        TextField: host('TextField'),
        Row: host('Row'),
        Stack: host('Stack'),
        Surface: host('Surface'), ScrollFade: host('ScrollFade'), useTheme: () => ({ colors: {}, radius: {} }),
        VScrollFade: host('VScrollFade'), Text: host('Text'), FileName: host('FileName'),
    };
});

type Root = ReturnType<typeof createRoot>;
const find = (r: Root, testID: string) => r.container.queryAll((i) => i.props.testID === testID)[0];

async function mount(props: Partial<Parameters<typeof Composer>[0]> = {}) {
    const onSend = jest.fn();
    const r = createRoot();
    await act(async () => r.render(<Composer onSend={onSend} {...props} />));
    return { r, onSend };
}

async function type(r: Root, text: string) {
    await act(async () => find(r, 'composer-input').props.onChangeText(text));
}

async function press(r: Root, testID: string) {
    await act(async () => find(r, testID).props.onPress());
}

describe('Composer', () => {
    it('sends the trimmed text once, clears the box, and refuses an empty box', async () => {
        const { r, onSend } = await mount();
        expect(find(r, 'composer-send').props.disabled).toBe(true);
        await type(r, '  hello  ');
        expect(find(r, 'composer-send').props.disabled).toBe(false);
        await act(async () => find(r, 'composer-send').props.onPress());
        expect(onSend).toHaveBeenCalledWith('hello', { dictated: false });
        expect(find(r, 'composer-input').props.value).toBe('');
    });

    it('shows an alert and blocks Send when the text is over the limit', async () => {
        const { r, onSend } = await mount();
        await type(r, 'x'.repeat(MAX_MESSAGE_CHARS + 1));
        expect(find(r, 'composer-too-long')).toBeDefined();
        expect(find(r, 'composer-send').props.disabled).toBe(true);
        await act(async () => find(r, 'composer-send').props.onPress());
        expect(onSend).not.toHaveBeenCalled();
    });

    it('offers Stop while a reply runs, then reads Stopping until it ends', async () => {
        const onStop = jest.fn();
        const { r } = await mount({ running: true, onStop });
        expect(find(r, 'composer-stop').props.label).toBe('composer.stop');
        expect(find(r, 'composer-stop').props.accessibilityLabel).toBe('composer.stop');
        await act(async () => find(r, 'composer-stop').props.onPress());
        expect(onStop).toHaveBeenCalledTimes(1);
        expect(find(r, 'composer-stop').props.label).toBe('composer.stopping');
        expect(find(r, 'composer-stop').props.accessibilityLabel).toBe('composer.stopping');
        await act(async () => r.render(<Composer onSend={jest.fn()} running={false} />));
        expect(find(r, 'composer-stop')).toBeUndefined();
    });

    it('offers voice mode in the Send place while the box is empty, and Send once there is text', async () => {
        const onVoice = jest.fn();
        const { r } = await mount({ onVoice });
        expect(find(r, 'composer-send')).toBeUndefined();
        await act(async () => find(r, 'composer-voice').props.onPress());
        expect(onVoice).toHaveBeenCalledTimes(1);
        await type(r, 'hi');
        expect(find(r, 'composer-voice')).toBeUndefined();
        expect(find(r, 'composer-send')).toBeDefined();
    });

    it('hides Send while a reply runs until the draft has text, then offers Queue beside a small Stop', async () => {
        const { r } = await mount({ running: true });
        expect(find(r, 'composer-send')).toBeUndefined();
        expect(find(r, 'composer-input').props.placeholder).toBe('composer.queueNext');
        await type(r, 'next');
        expect(find(r, 'composer-send').props.label).toBe('composer.queueWord');
        expect(find(r, 'composer-send').props.accessibilityLabel).toBe('composer.queue');
        expect(find(r, 'composer-stop').props.label).toBe('composer.stop');
    });

    it('shows the word on the action button: Send idle, Answer for a waiting question', async () => {
        const { r } = await mount();
        await type(r, 'hi');
        expect(find(r, 'composer-send').props.label).toBe('composer.send');
        await act(async () => r.render(<Composer onSend={jest.fn()} running answering />));
        expect(find(r, 'composer-send').props.label).toBe('composer.answerWord');
    });

    it('blocks Send with a reason', async () => {
        const { r } = await mount({ disabledReason: 'This chat is read-only.' });
        expect(find(r, 'composer-input').props.disabled).toBe(true);
        expect(find(r, 'composer-send').props.disabled).toBe(true);
    });

    it('takes and sends text while GAIA starts, and says in the box that it will wait', async () => {
        const onSend = jest.fn();
        const { r } = await mount({ onSend, starting: true, options: {} });
        expect(r.container.queryAll((i) => i.type === 'AttachButton')[0].props.attach.unavailable).toBe('composer.starting');
        expect(find(r, 'composer-input').props.placeholder).toBe('composer.starting');
        expect(find(r, 'composer-input').props.accessibilityHint).toBe('composer.startingPlaceholder');
        await type(r, 'hi');
        await press(r, 'composer-send');
        expect(onSend).toHaveBeenCalledTimes(1);
        expect(find(r, 'composer-input').props.value).toBe('');
    });

    it('does not open voice mode while GAIA starts, says why, and drops the line once it has started', async () => {
        const onVoice = jest.fn();
        const { r } = await mount({ onVoice, starting: true });
        await press(r, 'composer-voice');
        expect(onVoice).not.toHaveBeenCalled();
        expect(find(r, 'composer-voice-starting').props.message).toBe('composer.starting');
        await act(async () => r.render(<Composer onSend={jest.fn()} onVoice={onVoice} />));
        expect(find(r, 'composer-voice-starting')).toBeUndefined();
        await press(r, 'composer-voice');
        expect(onVoice).toHaveBeenCalledTimes(1);
    });

    it('shows a blocked reason once, as the hint, and leaves the placeholder empty', async () => {
        const reason = 'This chat used the retired "chat" agent and is read-only.';
        const { r } = await mount({ disabledReason: reason });
        const input = find(r, 'composer-input');
        expect(input.props.placeholder).toBe('');
        expect(input.props.hint).toBe(reason);
        expect(input.props.disabled).toBe(true);
        expect(input.props.accessibilityHint).toBe(reason);
        await act(async () => r.render(<Composer onSend={jest.fn()} />));
        expect(find(r, 'composer-input').props.placeholder).toBe('composer.placeholder');
    });

    it('keeps Send live during an upload, says to wait and sends nothing, and clears the line when it ends', async () => {
        const attachments = {
            items: [{ id: 'a', name: 'a.pdf', status: 'uploading' }],
            add: jest.fn(),
            addFailed: jest.fn(),
            remove: jest.fn(),
            restore: jest.fn(),
            clear: jest.fn(),
            similar: [],
            resolveSimilar: jest.fn(),
            retryFailed: jest.fn(),
            uploading: true,
            hasUploaded: false,
            compose: (text: string) => text,
        } as unknown as Attachments;
        const { r, onSend } = await mount({ attachments });
        await type(r, 'hello');
        expect(find(r, 'composer-send').props.disabled).toBe(false);
        await act(async () => find(r, 'composer-send').props.onPress());
        expect(onSend).not.toHaveBeenCalled();
        expect(find(r, 'composer-wait-upload').props.message).toBe('composer.waitUpload');
        await act(async () => r.render(<Composer onSend={onSend} attachments={{ ...attachments, uploading: false, hasUploaded: true }} />));
        expect(find(r, 'composer-wait-upload')).toBeUndefined();
    });

    it('sends the text with its file links, lets a file go with no words, and waits for uploads', async () => {
        const attachments: Attachments = {
            items: [],
            add: jest.fn(),
            addFailed: jest.fn(),
            remove: jest.fn(),
            restore: jest.fn(),
            clear: jest.fn(),
            similar: [],
            resolveSimilar: jest.fn(),
            retryFailed: jest.fn(),
            uploading: false,
            hasUploaded: true,
            compose: (text) => (text ? `${text}\n\n[a.pdf](/u/a.pdf)` : '[a.pdf](/u/a.pdf)'),
        };
        const { r, onSend } = await mount({ attachments });
        await act(async () => find(r, 'composer-send').props.onPress());
        expect(onSend).toHaveBeenCalledWith('[a.pdf](/u/a.pdf)', { dictated: false });
        expect(attachments.clear).toHaveBeenCalledTimes(1);
        await act(async () => r.render(<Composer onSend={onSend} attachments={{ ...attachments, uploading: true }} />));
        expect(find(r, 'composer-send').props.disabled).toBe(true);
    });

    it('blocks Send while a refused file is attached, and says which', async () => {
        const attachments: Attachments = {
            items: [{ id: '1', key: 'file:///a.exe', name: 'a.exe', uri: 'file:///a.exe', isImage: false, isMedia: false, status: 'failed', error: 'unsupported' }],
            add: jest.fn(),
            addFailed: jest.fn(),
            remove: jest.fn(),
            restore: jest.fn(),
            clear: jest.fn(),
            similar: [],
            resolveSimilar: jest.fn(),
            retryFailed: jest.fn(),
            uploading: false,
            hasUploaded: false,
            compose: (text) => text,
        };
        const { r } = await mount({ attachments });
        await type(r, 'hello');
        expect(find(r, 'composer-send').props.disabled).toBe(true);
        expect(find(r, 'composer-refused')).toBeTruthy();
    });

    it.each([
        ['an interrupted upload', [true], ['mobileApp.composer.retryListed', '0.txt']],
        ['a refused file', [false], ['mobileApp.composer.removeListed', '0.txt']],
        ['one of each', [false, true], ['mobileApp.composer.removeListed', '0.txt', 'mobileApp.composer.retryListed', '1.txt']],
    ])('says what to do about %s, a name to a line, and holds Send', async (_name, retryable, said) => {
        const attachments: Attachments = {
            items: retryable.map((again, i) => ({ id: `${i}`, key: `file:///${i}`, name: `${i}.txt`, uri: `file:///${i}`, isImage: false, isMedia: false, status: 'failed' as const, error: 'failed', retryable: again })),
            add: jest.fn(),
            addFailed: jest.fn(),
            remove: jest.fn(),
            restore: jest.fn(),
            clear: jest.fn(),
            similar: [],
            resolveSimilar: jest.fn(),
            retryFailed: jest.fn(),
            uploading: false,
            hasUploaded: false,
            compose: (text) => text,
        };
        const { r } = await mount({ attachments });
        await type(r, 'hello');
        expect(find(r, 'composer-send').props.disabled).toBe(true);
        const notice = find(r, 'composer-refused');
        const lines = notice.queryAll((i) => i.type === 'FileName' || i.type === 'Text').map((i) => i.props.children);
        expect([notice.props.message, ...lines]).toEqual(said);
    });

    it('holds Send while a possible repeat waits for a choice, during an upload too', async () => {
        const attachments: Attachments = {
            items: [],
            similar: [{ uri: 'file:///a.pdf', name: 'a.pdf' }],
            add: jest.fn(),
            addFailed: jest.fn(),
            remove: jest.fn(),
            restore: jest.fn(),
            resolveSimilar: jest.fn(),
            retryFailed: jest.fn(),
            clear: jest.fn(),
            uploading: false,
            hasUploaded: true,
            compose: (text) => text,
        };
        const { r, onSend } = await mount({ attachments });
        await type(r, 'hello');
        for (const uploading of [false, true]) {
            await act(async () => r.render(<Composer onSend={onSend} attachments={{ ...attachments, uploading }} />));
            expect(find(r, 'composer-send').props.disabled).toBe(true);
            await act(async () => find(r, 'composer-send').props.onPress());
        }
        expect(onSend).not.toHaveBeenCalled();
    });
});

describe('large paste offer', () => {
    const pasted = Array.from({ length: 45 }, (_, i) => `row ${i}`).join('\n');
    const withFiles = (): Attachments => ({ items: [], add: jest.fn(), addFailed: jest.fn(), remove: jest.fn(), restore: jest.fn(), clear: jest.fn(), similar: [], resolveSimilar: jest.fn(), retryFailed: jest.fn(), uploading: false, hasUploaded: false, compose: (t) => t });

    it('offers the paste with its line count, and Attach moves it to a text file without a blank line', async () => {
        const attachments = withFiles();
        const { r } = await mount({ attachments });
        await type(r, 'Summarize:\nThanks');
        await type(r, `Summarize:\n${pasted}\nThanks`);
        expect(find(r, 'composer-paste-offer')).toBeDefined();
        await act(async () => find(r, 'composer-paste-attach').props.onPress());
        expect(attachments.add).toHaveBeenCalledWith([expect.objectContaining({ name: 'pasted-text-45-lines.txt', mimeType: 'text/plain' })]);
        expect(find(r, 'composer-input').props.value).toBe('Summarize:\nThanks');
        expect(find(r, 'composer-paste-offer')).toBeUndefined();
    });

    it('keeps the text when Keep is pressed', async () => {
        const attachments = withFiles();
        const { r } = await mount({ attachments });
        await type(r, pasted);
        await act(async () => find(r, 'composer-paste-keep').props.onPress());
        expect(find(r, 'composer-paste-offer')).toBeUndefined();
        expect(find(r, 'composer-input').props.value).toBe(pasted);
        expect(attachments.add).not.toHaveBeenCalled();
    });

    it('shows nothing for a small paste or typing, and typing more ends the offer', async () => {
        const { r } = await mount({ attachments: withFiles() });
        await type(r, 'row 1\nrow 2');
        expect(find(r, 'composer-paste-offer')).toBeUndefined();
        await type(r, pasted);
        expect(find(r, 'composer-paste-offer')).toBeDefined();
        await type(r, `${pasted}!`);
        expect(find(r, 'composer-paste-offer')).toBeUndefined();
    });
});

describe('chip row overflow', () => {
    const chips = () => {
        const onModel = jest.fn();
        return { onModel, left: <Chip testID="chip-private" />, right: <Chip testID="chip-model" onPress={onModel} /> };
    };
    const Chip = 'Chip' as unknown as (props: Record<string, unknown>) => ReactNode;
    // react-native-web renders View as a DOM node the testID lookups can't read.
    const native = typeof document === 'undefined' ? it : it.skip;
    const size = (r: Root, box: number, content: number) =>
        act(async () => {
            find(r, 'composer-controls').props.onLayout({ nativeEvent: { layout: { width: box } } });
            find(r, 'composer-controls-scroll').props.onContentSizeChange(content, 40);
        });

    native('scrolls sideways, with no indicator and every chip still pressable, when the row is wider than its box', async () => {
        const { left, right, onModel } = chips();
        const { r } = await mount({ leftControls: left, rightControls: right });
        await size(r, 300, 420);
        const scroller = find(r, 'composer-controls-scroll');
        expect(scroller.props.scrollEnabled).toBe(true);
        expect(scroller.props.showsHorizontalScrollIndicator).toBe(false);
        expect(scroller.props.keyboardShouldPersistTaps).toBe('handled');
        expect(find(r, 'chip-private')).toBeTruthy();
        await act(async () => find(r, 'chip-model').props.onPress());
        expect(onModel).toHaveBeenCalledTimes(1);
    });

    native('keeps the spread layout and turns scrolling off when the row fits', async () => {
        const { left, right } = chips();
        const { r } = await mount({ leftControls: left, rightControls: right });
        await size(r, 300, 300);
        const scroller = find(r, 'composer-controls-scroll');
        expect(scroller.props.scrollEnabled).toBe(false);
        expect(scroller.props.contentContainerStyle).toMatchObject({ flexGrow: 1, justifyContent: 'space-between' });
    });
});
