// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';
import { Platform, Text as RNText } from 'react-native';

import { de } from '@webui/i18n/locales/de';
import { en } from '@webui/i18n/locales/en';
import { translate } from '@webui/i18n/registry';

import { atFontScale } from '@/test-support/fontScale';

import { ListRow } from '../lists/ListRow';
import { ThemeProvider } from '../theme/ThemeProvider';
import { drawnForms, joinLines } from './catalogForms';
import { englishBreaks, germanBreaks } from './wordBreaks';
import { ExactText } from './exactText';
import { Text } from './Text';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
const SHY = '\u00AD';

describe('germanBreaks', () => {
    it('marks the listed words and leaves every other word whole', () => {
        expect(germanBreaks('Modellserver-Einstellungen')).toBe(`Mo${SHY}dell${SHY}ser${SHY}ver-Ein${SHY}stel${SHY}lun${SHY}gen`);
        expect(germanBreaks('Das Wesentliche und Dein Schreibtisch')).toBe(`Das Wesent${SHY}li${SHY}che und Dein Schreibtisch`);
    });
});

describe('englishBreaks', () => {
    it('marks the listed words and leaves every other word whole', () => {
        expect(englishBreaks('Troubleshooting notifications')).toBe(`Trou${SHY}ble${SHY}shoot${SHY}ing no${SHY}ti${SHY}fi${SHY}ca${SHY}tions`);
        expect(englishBreaks('Conversations in GoogleUserContent')).toBe(`Con${SHY}ver${SHY}sa${SHY}tions in GoogleUserContent`);
    });
});

describe('a word the phone would otherwise split in the wrong place', () => {
    it('breaks at its syllables', () => {
        expect(germanBreaks('ausgelassen')).toBe(`aus${SHY}ge${SHY}las${SHY}sen`);
        expect(englishBreaks('passages')).toBe(`pas${SHY}sages`);
    });
});

describe('the placeholders of a message', () => {
    it.each([
        ['en', englishBreaks, en],
        ['de', germanBreaks, de],
    ] as const)('are never broken, in any %s message', (_code, breaks, catalog) => {
        const names = (text: string) => text.match(/\{[^{}]*\}/g) ?? [];
        const lost = Object.entries(catalog.messages).filter(([, text]) => names(breaks(text as string)).join() !== names(text as string).join());
        expect(lost.map(([key]) => key)).toEqual([]);
        expect(breaks('Send to {provider} and its providers')).toContain('{provider}');
    });
});

describeNative('GAIA’s own messages as they are drawn', () => {
    afterEach(() => jest.restoreAllMocks());

    const TITLE = 'Modellserver-Einstellungen';
    const own = () => translate('de', 'settings.advanced.serverTitle');
    const show = async (node: ReactElement, scale = 3.1) => {
        atFontScale(scale);
        await render(node, { wrapper: wrap });
    };
    const props = () => screen.getByTestId('t').props;

    it('lets a long German word break at large text, on Android too, and is spoken plain', async () => {
        await show(<Text testID="t">{own()}</Text>);
        expect(props().children).toBe(germanBreaks(TITLE));
        expect(props().android_hyphenationFrequency).toBe('normal');
        expect(props().textBreakStrategy).toBe('simple');
        expect(props().accessibilityLabel).toBe(TITLE);
    });

    it('keeps no break in a word that fits the box it is measured in', async () => {
        Object.defineProperty(RNText.prototype, 'offsetWidth', { configurable: true, get: () => 2000 });
        try {
            await show(<Text testID="t">{own()}</Text>);
            expect(props().children).toBe(TITLE);
            expect(props().textBreakStrategy).toBeUndefined();
        } finally {
            delete (RNText.prototype as unknown as { offsetWidth?: number }).offsetWidth;
        }
    });

    it('breaks a Settings row’s title too', async () => {
        await show(<ListRow title={own()} onPress={() => {}} />);
        expect(screen.getByText(germanBreaks(TITLE)).props.android_hyphenationFrequency).toBe('normal');
    });

    it('is left alone at the usual size', async () => {
        await show(<Text testID="t">{own()}</Text>, 1);
        expect(props().children).toBe(TITLE);
    });

    it.each(['en', 'ar'])('lets a long English word break in the %s app', async (code) => {
        const line = translate(code, 'sidebar.notifications');
        await show(<Text testID="t">{line}</Text>);
        // Arabic draws its English half as a span of its own.
        expect(screen.getByText(englishBreaks(line))).toBeTruthy();
        expect(screen.queryByText(line)).toBeNull();
    });

    it('keeps each › with the step before it', async () => {
        const line = translate('de', 'failedTurn.openSettings', { tab: 'Skills' });
        await show(<Text testID="t">{line}</Text>, 1);
        expect(line).toBe('Einstellungen › Skills öffnen');
        expect(props().children).toBe('Einstellungen\u00A0› Skills öffnen');
    });

    it('never changes a value put into a message', async () => {
        const name = 'Einstellungen › Benachrichtigungen';
        await show(<Text testID="t">{translate('de', 'failedTurn.openSettings', { tab: name })}</Text>);
        expect(props().children.replace(/\u00AD/g, '')).toBe(`Einstellungen\u00A0› ${name} öffnen`);
        expect(props().children).toContain(name);
    });

    it.each([
        ['selectable text, which copies exactly', { selectable: true }],
        ['mono', { mono: true }],
        ['code', { code: true }],
        ['a path', { path: true }],
        ['unjoined text', { unjoined: true }],
    ])('is drawn as it is in %s', async (_what, how) => {
        const line = translate('de', 'failedTurn.openSettings', { tab: 'Skills' });
        await show(<Text testID="t" {...how}>{line}</Text>);
        expect(props().children).toBe(line);
    });

    it('keeps the breaks of messages joined into one line, and leaves what is not one', async () => {
        const name = 'Benachrichtigungen';
        await show(<Text testID="t">{joinLines([own(), name], '\n')}</Text>);
        expect(props().children).toBe(`${germanBreaks(TITLE)}\n${name}`);
    });

    it('leaves words that are not GAIA’s whole', async () => {
        await show(<Text testID="t">Meine Benachrichtigungen › Archiv</Text>);
        expect(props().children).toBe('Meine Benachrichtigungen › Archiv');
    });
});

describeNative('a model’s, a provider’s or an image file’s name as it is drawn', () => {
    beforeEach(() => Object.defineProperty(RNText.prototype, 'offsetWidth', { configurable: true, get: () => 2000 }));
    afterEach(() => delete (RNText.prototype as unknown as { offsetWidth?: number }).offsetWidth);

    const lead = (code = 'en') => translate(code, 'mobileApp.cloudConsent.lead', { model: 'glm-5p2', provider: 'Fireworks AI' });
    const show = async (node: ReactElement, scale = 3.1) => {
        atFontScale(scale);
        await render(node, { wrapper: wrap });
    };
    const drawn = () => [screen.getByTestId('t').props.children].flat().join('');
    const HELD = /[\u00A0\u2011\uE000\uE001]/;

    it.each([1, 3.1])('is held together at %sx, and read plain', async (scale) => {
        const line = lead();
        expect(line).not.toMatch(HELD);
        await show(<Text testID="t">{line}</Text>, scale);
        expect(drawn()).toContain('glm\u20115p2');
        expect(drawn()).toContain('Fireworks\u00A0AI');
        expect(screen.getByTestId('t').props.accessibilityLabel).toBe(line);
    });

    it.each(['en', 'ar'])('is held together for each image file in a %s list', async (code) => {
        const line = translate(code, 'unreadImages.names3', { image1: 'harbor-sunrise.jpg', image2: 'team photo.jpg', image3: 'a-b.pdf' });
        await show(<Text testID="t">{line}</Text>, 1);
        for (const name of ['harbor\u2011sunrise.jpg', 'team\u00A0photo.jpg', 'a\u2011b.pdf']) expect(drawn()).toContain(name);
        expect(line).not.toMatch(HELD);
    });

    it('is left alone under ExactText, as on an approval card', async () => {
        const line = lead();
        await show(
            <ExactText.Provider value>
                <Text testID="t">{line}</Text>
            </ExactText.Provider>,
        );
        expect(drawn()).toBe(line);
    });

    it('is only what the message names as one: not a title, a path or a person’s words', async () => {
        const line = translate('en', 'model.lost.not_offered', { provider: 'Fireworks AI', name: 'my-own model' });
        await show(<Text testID="t">{line}</Text>);
        expect(drawn()).toContain('my-own model');
        expect(drawn()).toContain('Fireworks\u00A0AI');
    });
});

describe('an attachment chip’s statuses', () => {
    const KEYS = ['uploading', 'uploadingPercent', 'mediaReady', 'upload.noExtension', 'upload.unsupported', 'upload.legacyOffice', 'upload.empty', 'upload.tooLarge'] as const;

    // The chip is narrower than one of these words at the largest sizes, so each needs a place to break with a hyphen.
    it.each(['en', 'de', 'es-419', 'pt-BR'])('can break every long word, in %s', (code) => {
        const whole = KEYS.flatMap((key) => {
            const line = translate(code, `composer.${key}`, { percent: 40, ext: '.xyz', modern: '.docx', size: 12, max: 10 });
            const broken = drawnForms(line)?.broken ?? line;
            return broken.match(/[^\s…,.\-]{6,}/g)?.filter((word) => /^\p{L}+$/u.test(word)) ?? [];
        });
        expect(whole).toEqual([]);
    });
});
