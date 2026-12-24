// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { translator } from '@webui/i18n/translator';
import { useT } from '@/i18n/useT';

import { ICON_ONLY_WIDTH } from './chipRoom';
import { Composer } from './Composer';
import { ControlChip } from './ControlChip';


let mockLocale: 'ar' | 'en' = 'ar';
jest.mock('@/platform/pinnedFetch', () => ({ notifyNetworkFailure: jest.fn() }));
jest.mock('../../../modules/gaia-speech', () => ({ GaiaSpeech: {}, speechAvailable: false, isSpeechUnavailable: () => false }));
jest.mock('@/platform/hardwareKeyboard', () => ({ hardwareKeyboardInUse: () => false }));
jest.mock('@/i18n/useT', () => ({ useLocaleCode: () => 'en', useT: () => jest.requireActual('@webui/i18n/translator').translator(mockLocale) }));
jest.mock('react-native', () => ({ View: 'View', Platform: { OS: 'ios' }, useWindowDimensions: () => ({ width: 390, height: 844 }) }));
jest.mock('@/ui/icons', () => ({ ArrowUp: 'ArrowUp', Square: 'Square', ChevronDown: 'ChevronDown', Eye: 'Eye', EyeOff: 'EyeOff', Check: 'Check' }));
jest.mock('./MicModal', () => ({ MicModal: 'MicModal' }));
jest.mock('@/features/voice/SendRing', () => ({ RingFill: 'RingFill' }));
jest.mock('./AttachButton', () => ({ AttachButton: 'AttachButton' }));
jest.mock('./pickFiles', () => ({ pickedFromPaste: jest.fn() }));
jest.mock('./AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));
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
        Surface: host('Surface'), ScrollFade: host('ScrollFade'),
        Icon: host('Icon'),
        ListRow: host('ListRow'),
        Ltr: host('Ltr'),
        Pressable: host('Pressable'),
        Sheet: host('Sheet'),
        Text: host('Text'),
        useTheme: () => ({ colors: {}, radius: {} }),
    };
});

/** A labeled chip as the control row shows them: the label bare, the full text for screen readers. */
function SampleChip() {
    const t = useT();
    return <ControlChip label={t.bare('composer.memoryOn')} chip="private" icon={'Eye' as never} accessibilityLabel={t('composer.memoryOn')} testID="sample-chip" />;
}

type Root = ReturnType<typeof createRoot>;
const find = (r: Root, testID: string) => r.container.queryAll((i) => i.props.testID === testID)[0];
const style = (n: { props: { style?: unknown } }) => n.props.style as Record<string, unknown>;

describe('composer control row in Arabic', () => {
    it('shows the chip label in Arabic only and keeps the bilingual text for screen readers', async () => {
        const r = createRoot();
        await act(async () => r.render(<SampleChip />));
        const label = r.container.queryAll((i) => i.type === 'Text')[0];
        expect(label.props.children).toBe(translator('ar').bare('composer.memoryOn'));
        expect(String(label.props.children)).not.toMatch(/[A-Za-z]/);
        expect(String(find(r, 'sample-chip').props.accessibilityLabel)).toMatch(/[A-Za-z]/);
    });

    it('forces a model chip label left to right only when it is a model id, never the fallback word', async () => {
        const dirs: unknown[] = [];
        for (const value of ['ltr', undefined] as const) {
            const r = createRoot();
            await act(async () =>
                r.render(<ControlChip label="Gemma" chip="model" icon={'Cpu' as never} value={value} testID="c" />),
            );
            dirs.push(r.container.queryAll((n) => n.type === 'Text')[0].props.dir);
        }
        expect(dirs).toEqual(['ltr', undefined]);
    });

    it('keeps a short model chip label whatever width the row measures', async () => {
        const r = createRoot();
        await act(async () => r.render(<ControlChip label="Local" chip="model" icon={'Cpu' as never} menu testID="c" />));
        await act(async () => {
            r.container.queryAll((n) => typeof n.props.onLayout === 'function').forEach((n) => (n.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { width: 60, height: 20 } } }));
        });
        const [chip] = r.container.queryAll((n) => n.type === 'Pressable');
        expect(chip.queryAll((n) => n.type === 'Text').map((n) => n.props.children)).toContain('Local');
    });

    // react-native-web renders View as a DOM node the style assertions can't read.
    (typeof document === 'undefined' ? it : it.skip)('lets the chips shrink while Attach and Send keep their size', async () => {
        const r = createRoot();
        await act(async () =>
            r.render(<Composer onSend={() => undefined} leftControls={<SampleChip />} />),
        );
        expect(style(find(r, 'composer-controls'))).toMatchObject({ flexShrink: 1, minWidth: 0 });
        expect(style(find(r, 'composer-actions'))).toMatchObject({ flexShrink: 0 });
        expect(JSON.stringify(style(find(r, 'composer-controls')))).not.toMatch(/left|right/i);
    });

    // Same as above: the web project renders View as a DOM node.
    // Each chip keeps an off-screen full-width copy (one Text) beside the shown one.
    (typeof document === 'undefined' ? it.each : it.skip.each)(['en', 'ar'] as const)('shows the chip as its icon alone when its measured label does not fit, keeping the label for screen readers (%s)', async (locale) => {
        mockLocale = locale;
        const r = createRoot();
        await act(async () =>
            r.render(<Composer onSend={() => undefined} leftControls={<SampleChip />} />),
        );
        const labels = () => r.container.queryAll((i) => i.type === 'Text');
        const layout = (width: number) => find(r, 'composer-controls').props.onLayout({ nativeEvent: { layout: { width } } });
        const measure = find(r, 'composer-controls').queryAll((i) => typeof i.props.onLayout === 'function' && i.props.testID !== 'composer-controls')[0];
        await act(async () => measure.props.onLayout({ nativeEvent: { layout: { width: 120 } } }));
        await act(async () => layout(340));
        expect(labels()).toHaveLength(2);
        await act(async () => layout(60));
        expect(labels()).toHaveLength(1);
        // The icon alone takes less room than its 44-wide touch target, so the model's name gets the rest.
        const chip = find(r, 'sample-chip');
        expect(chip.props.inline).toBe(true);
        expect(style(chip.children[0] as never)).toMatchObject({ width: ICON_ONLY_WIDTH });
        expect(String(find(r, 'sample-chip').props.accessibilityLabel).length).toBeGreaterThan(3);
        mockLocale = 'ar';
    });
});
