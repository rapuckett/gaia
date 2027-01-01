// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import * as reanimated from 'react-native-reanimated';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { allowCloud, isCloudAllowed, resetCloudConsentForTest } from '@/state/cloudConsent';
import { useLocaleStore } from '@/state/locale';
import { setAppActivity } from '@/state/appActivity';
import { askConsent, cancelConsentAsks, type ConsentAsk } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { AWAY_OPACITY, Sheet, Text, ThemeProvider } from '@/ui';
import { ARRIVED_MARGIN_MS, SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';
import { motion } from '@/ui/tokens/generated';

import { AllowedProviders } from './AllowedProviders';
import { CloudConsentHost } from './CloudConsentHost';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// Its ripple is a native command, which Jest has none of.
jest.mock('react-native/Libraries/Components/Pressable/useAndroidRippleForView', () => ({ __esModule: true, default: () => null }));
const mockOpen = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('expo-web-browser', () => ({ openBrowserAsync: (...args: unknown[]) => mockOpen(...args) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const HIDDEN = { includeHiddenElements: true };
const FIREWORKS: ConsentAsk = { key: 'provider:fireworks', about: 'chat', place: { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI', model: 'glm', network: null } };
const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, '').replace(/\u00A0›/g, ' ›');
const all = () => screen.queryAllByText(/./, HIDDEN).map((n) => bare([n.props.children].flat(9).join(''))).join('\n');

/** Time passes on fake timers: first the sheet's fade ends and it arrives, then the yes's wait runs. */
const stays = async (ms: number) => {
    await act(async () => { jest.advanceTimersByTime(motion.duration.Fast + ARRIVED_MARGIN_MS); });
    await act(async () => { jest.advanceTimersByTime(ms); });
};
/** Cancels what is asked, and lets its sheet finish fading out (the next ask would otherwise open over it). */
const cancelAndFade = async () => {
    await act(async () => cancelConsentAsks());
    const fake = (setTimeout as unknown as { clock?: unknown }).clock !== undefined;
    await act(async () => {
        if (fake) jest.advanceTimersByTime(motion.duration.Fast);
        else await new Promise((resolve) => setTimeout(resolve, motion.duration.Fast + 30));
    });
};
const armed = () => stays(APPROVAL_ARM_MS + 50);

/** Whether the line over the yes says to read first; its room is there all along. */
const saysWait = () => !screen.getAllByTestId('cloud-consent-wait', HIDDEN).at(-1)!.props.accessibilityElementsHidden;

const mount = (extra?: React.ReactNode) =>
    render(
        <ThemeProvider>
            <SheetHost>
                {extra}
                <CloudConsentHost />
            </SheetHost>
        </ThemeProvider>,
    );

describeNative('the cloud question', () => {
    beforeEach(() => {
        sheetStore.reset();
        setAppActivity({ voiceOpen: false });
        mockOpen.mockClear();
    });
    afterEach(async () => {
        await act(async () => cancelConsentAsks());
        jest.useRealTimers();
    });

    it('speaks of the document, not of adding files, when one is read again', async () => {
        await mount();
        const file: ConsentAsk = { ...FIREWORKS, key: 'again', about: 'file', adding: 'file', byPath: true, again: true };
        await act(async () => void askConsent(file));
        expect(all()).toContain('Send to Fireworks AI?');
        expect(all()).toContain('Images and scanned pages in this document go to Fireworks AI to be read. Your PC reads the rest itself.');
        expect(all()).toContain('GAIA asks again each time you have a document read again.');
        expect(all()).not.toMatch(/add/i);
    });

    const NOBODY = { where: 'cloud', provider: null, name: null, model: null, network: null } as const;
    const LONG_NAME = 'The Northern Regional Shared Inference Gateway for Partners';
    const NAMED = FIREWORKS.place;
    const LONG = { ...NOBODY, provider: 'north', name: LONG_NAME } as const;
    const UNKNOWN = { where: 'unknown' } as const;
    const chatAsk = { about: 'chat' } as const;
    const imagesAsk = { about: 'chat', forImages: { answeredHere: true } } as const;
    const chatFiles = { about: 'chat', forImages: { answeredHere: true, onlyFiles: true } } as const;
    const addFile = { about: 'file', adding: 'file', byPath: true } as const;
    const addFolder = { about: 'file', adding: 'folder', byPath: true } as const;
    const readAgain = { ...addFile, again: true } as const;
    const job = { about: 'job' } as const;
    const jobImages = { about: 'job', forImages: { answeredHere: true } } as const;
    const SEND = 'Send to Fireworks\u00A0AI';
    const USE = 'Use Fireworks\u00A0AI';
    it.each([
        ['a chat message', chatAsk, NAMED, 'Send to Fireworks AI?', SEND, 'Send to Fireworks AI'],
        ['images in a chat', imagesAsk, NAMED, 'Send to Fireworks AI?', SEND, 'Send to Fireworks AI'],
        ['adding a file', addFile, NAMED, 'Send to Fireworks AI?', SEND, 'Send to Fireworks AI'],
        ['adding a folder', addFolder, NAMED, 'Send to Fireworks AI?', SEND, 'Send to Fireworks AI'],
        ['a document read again', readAgain, NAMED, 'Send to Fireworks AI?', SEND, 'Send to Fireworks AI'],
        ['a schedule or goal', job, NAMED, 'Use Fireworks AI?', USE, 'Use Fireworks AI'],
        ['the images of a schedule or goal', jobImages, NAMED, 'Use Fireworks AI?', USE, 'Use Fireworks AI'],
        ['a long name, cut at its end and spoken whole', chatAsk, LONG, `Send to ${LONG_NAME}?`, 'Send to The Northern Regional Shared Inference…', `Send to ${LONG_NAME}`],
        ['a long name for a schedule', job, LONG, `Use ${LONG_NAME}?`, 'Use The Northern Regional Shared Inference…', `Use ${LONG_NAME}`],
        ['a chat with a provider with no name', chatAsk, NOBODY, 'Send to a cloud provider?', 'Send to a cloud provider', undefined],
        ['a schedule with a provider with no name', job, NOBODY, 'Use a cloud provider?', 'Use a cloud provider', undefined],
        ['a chat the PC cannot place', chatAsk, UNKNOWN, 'Send this chat anyway?', 'Send anyway', undefined],
        ['images the PC cannot place', imagesAsk, UNKNOWN, 'Send these images anyway?', 'Send anyway', undefined],
        ['files in a chat the PC cannot place', chatFiles, UNKNOWN, 'Send these files anyway?', 'Send anyway', undefined],
        ['a file added, the PC cannot tell', addFile, UNKNOWN, 'Add this file anyway?', 'Add anyway', undefined],
        ['a folder added, the PC cannot tell', addFolder, UNKNOWN, 'Add this folder anyway?', 'Add anyway', undefined],
        ['a document read again, the PC cannot tell', readAgain, UNKNOWN, 'Read this document again anyway?', 'Read again anyway', undefined],
        ['a schedule or goal, the PC cannot tell', job, UNKNOWN, 'Go ahead anyway?', 'Go ahead anyway', undefined],
    ] as const)('the yes says what it does: %s', async (_what, what, place, title, label, spoken) => {
        jest.useFakeTimers();
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent({ key: 'yes', ...what, place } as ConsentAsk).then((v) => (go = v)));
        const button = screen.getByTestId('cloud-consent-continue', HIDDEN);
        expect(all().split('\n')).toContain(title);
        expect(all().split('\n')).toContain(label);
        expect(bare(button.props.accessibilityLabel)).toBe(spoken ?? label);
        await armed();
        await fireEvent.press(button);
        expect(go).toBe(true);
    });

    it('never offers to remember a yes to reading a document again', async () => {
        await mount();
        for (const [key, place] of [['named', NAMED], ['unnamed', NOBODY], ['unknown', UNKNOWN]] as const) {
            await act(async () => void askConsent({ key, ...readAgain, place }));
            expect(all()).not.toContain("won't ask again");
            await cancelAndFade();
        }
    });

    it.each([
        ['en', 'on your PC', "GAIA won't ask again for Fireworks AI on your PC after this. You can change that in Settings › Safety and privacy."],
        ['de', 'auf deinem PC nicht mehr', 'Das kannst du unter Einstellungen › Sicherheit und Datenschutz ändern.'],
        ['es-419', 'en tu PC. Puedes', 'Puedes cambiarlo en Configuración › Seguridad y privacidad.'],
        ['pt-BR', 'no seu PC. Você', 'Você pode mudar isso em Configurações › Segurança e privacidade.'],
        ['ar', 'على الكمبيوتر لديك. يمكنك', 'يمكنك تغيير ذلك من الإعدادات › الأمان والخصوصية.'],
    ] as const)('says whose PC and points at the settings page by its own names: %s', async (locale, whose, path) => {
        useLocaleStore.getState().setLocale(locale);
        await mount();
        await act(async () => void askConsent(FIREWORKS));
        // The › is drawn with a no-break space before it.
        expect(all().replace(/\u00A0›/g, ' ›')).toContain(path);
        expect(all().replace(/\u00A0/g, ' ')).toContain(whose);
        await act(async () => useLocaleStore.getState().setLocale(null));
    });

    it.each([
        ['de', 'An Fireworks AI senden', 'An einen Cloud-Anbieter senden'],
        ['es-419', 'Enviar a Fireworks AI', 'Enviar a un proveedor en la nube'],
        ['pt-BR', 'Enviar para Fireworks AI', 'Enviar para um provedor na nuvem'],
        ['ar', 'إرسال إلى Fireworks AI', 'إرسال إلى مزوّد سحابي'],
    ] as const)('says it in %s', async (locale, named, unnamed) => {
        useLocaleStore.getState().setLocale(locale);
        await mount();
        for (const [key, place, label] of [['named', FIREWORKS.place, named], ['unnamed', NOBODY, unnamed]] as const) {
            await act(async () => void askConsent({ key, about: 'file', adding: 'file', byPath: true, again: true, place }));
            expect(bare(screen.getByTestId('cloud-consent-continue', HIDDEN).props.accessibilityLabel)).toContain(label);
            await cancelAndFade();
        }
        useLocaleStore.getState().setLocale(null);
    });

    it('names the provider and model, links the policy, and the yes answers', async () => {
        jest.useFakeTimers();
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent(FIREWORKS).then((v) => (go = v)));
        expect(all()).toContain('Send to Fireworks AI?');
        expect(all()).toContain("glm runs on Fireworks AI's servers, not on your PC. While you use it, Fireworks AI gets:");
        for (const what of ["your messages and GAIA's answers", 'your saved memories', 'anything GAIA reads for you, such as files, images, email and web pages']) expect(all()).toContain(what);
        expect(all()).toContain("GAIA won't ask again for Fireworks AI on your PC");
        expect(all()).toContain('You can switch this chat');
        await fireEvent.press(screen.getByText(/privacy policy/, HIDDEN));
        expect(mockOpen).toHaveBeenCalledWith('https://fireworks.ai/privacy-policy');
        expect(go).toBeUndefined();
        await armed();
        await fireEvent.press(screen.getByTestId('cloud-consent-continue', HIDDEN));
        expect(go).toBe(true);
    });

    it('names the chat the message is in', async () => {
        await mount();
        await act(async () => void askConsent({ ...FIREWORKS, chat: { id: 'a', title: 'Costs' } }));
        expect(all()).toContain('Chat: Costs');
    });

    it("an Arabic line gives the chat's name once, after the label and its English", async () => {
        useLocaleStore.setState({ locale: 'ar' });
        await mount();
        await act(async () => void askConsent({ ...FIREWORKS, chat: { id: 'a', title: 'Costs' } }));
        expect(screen.getByTestId('cloud-consent-chat', HIDDEN)).toHaveTextContent(/\(Chat\).*: \W*Costs\W*$/);
        expect(screen.getByTestId('cloud-consent-chat', HIDDEN)).not.toHaveTextContent(/Costs.*Costs/);
        await act(async () => useLocaleStore.setState({ locale: 'en' }));
    });

    it('an untitled chat reads in English inside the English half of an Arabic line', async () => {
        useLocaleStore.setState({ locale: 'ar' });
        await mount();
        await act(async () => void askConsent({ ...FIREWORKS, chat: { id: 'a', title: '' } }));
        expect(screen.getByTestId('cloud-consent-chat', HIDDEN)).toHaveTextContent(/\(Chat\).*: .*\(Untitled chat\)/);
        await act(async () => useLocaleStore.setState({ locale: 'en' }));
    });

    it("says so when the PC can't tell, with no policy link", async () => {
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent({ key: 'unknown:c', about: 'chat', place: { where: 'unknown' } }).then((v) => (go = v)));
        expect(all()).toContain("GAIA can't tell whether this chat is answered on your PC or by a cloud provider.");
        expect(all()).toContain('your saved memories');
        expect(all()).not.toContain("won't ask again");
        expect(all()).not.toContain('privacy policy');
        await fireEvent.press(screen.getByTestId('cloud-consent-cancel', HIDDEN));
        expect(go).toBe(false);
    });

    it('says that the chat runs on the PC and who reads its images, and what a yes covers', async () => {
        await mount();
        await act(async () => void askConsent({ ...FIREWORKS, forImages: { answeredHere: true } }));
        expect(all()).toContain('Send to Fireworks AI?');
        expect(all()).toContain('This chat runs on your PC, but Fireworks AI reads the images.');
        expect(all()).toContain('GAIA asks again in other chats and after the app restarts.');
        expect(all()).toMatch(/privacy policy/);
        expect(all()).not.toMatch(/servers|saved memories|You can switch this chat|won't ask again/);
    });

    it("never says a chat runs on the PC when it doesn't, or when that isn't known", async () => {
        await mount();
        await act(async () => void askConsent({ ...FIREWORKS, forImages: { answeredHere: false } }));
        expect(all()).toContain('The images in this chat are read by Fireworks AI. It gets the images and scanned pages GAIA opens');
        expect(all()).not.toContain('runs on your PC');
    });

    it.each(['en', 'de', 'es-419', 'pt-BR'] as const)('starts no sentence in lowercase when the provider has no name: %s', async (locale) => {
        useLocaleStore.setState({ locale });
        await mount();
        for (const about of ['chat', 'job'] as const)
            for (const answeredHere of [true, false]) {
                await act(async () => void askConsent({ key: `${about}${answeredHere}`, about, forImages: { answeredHere }, place: { where: 'cloud', provider: null, name: null, model: null, network: null } }));
                expect(all()).not.toMatch(/(^|\n|\. )(a cloud|ein Cloud|un proveedor|um provedor)/);
                await cancelAndFade();
            }
        await act(async () => useLocaleStore.setState({ locale: 'en' }));
    });

    const UNNAMED = { where: 'cloud', provider: null, name: null, model: null, network: null } as const;

    it.each([
        ['de', 'An einen Cloud-Anbieter senden?', 'auf den Servern eines Cloud-Anbieters'],
        ['es-419', '¿Enviar a un proveedor en la nube?', 'en los servidores de un proveedor en la nube'],
        ['pt-BR', 'Enviar para um provedor na nuvem?', 'nos servidores de um provedor na nuvem'],
    ] as const)('declines a provider with no name to fit its sentence: %s', async (locale, title, lead) => {
        useLocaleStore.setState({ locale });
        await mount();
        await act(async () => void askConsent({ key: 'unnamed', about: 'chat', place: UNNAMED }));
        expect(all()).toContain(title);
        expect(all()).toContain(lead);
        await act(async () => useLocaleStore.setState({ locale: 'en' }));
    });

    it('the English under the Arabic holds no Arabic when the provider has no name', async () => {
        useLocaleStore.setState({ locale: 'ar' });
        await mount();
        for (const about of ['chat', 'job'] as const)
            for (const forImages of [undefined, { answeredHere: true }, { answeredHere: false }]) {
                await act(async () => void askConsent({ key: `${about}${forImages?.answeredHere}`, about, forImages, place: UNNAMED }));
                const english = all().split('\n').filter((line) => /[a-z]{2}/.test(line));
                expect(english).toContain(about === 'job' ? 'Use a cloud provider?' : 'Send to a cloud provider?');
                expect(english.filter((line) => line.includes('a cloud provider')).length).toBeGreaterThan(1);
                expect(english.filter((line) => /[\u0600-\u06ff]/.test(line))).toEqual([]);
                await cancelAndFade();
            }
        await act(async () => useLocaleStore.setState({ locale: 'en' }));
    });

    it.each([
        ['this_pc', 'Studio server is a server running on your PC.'],
        ['local_network', 'Studio server is a server on your network.'],
        [null, 'Studio server is a server you added.'],
        ['internet', null],
    ] as const)("says where the person's own image reader is: %s", async (network, line) => {
        await mount();
        await act(async () => void askConsent({ key: 'studio', about: 'chat', forImages: { answeredHere: true }, place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: null, network } }));
        if (line) expect(all()).toContain(line);
        else expect(all()).not.toContain('is a server');
    });

    it('closing the sheet is a no', async () => {
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent({ ...FIREWORKS, forImages: { answeredHere: true } }).then((v) => (go = v)));
        await fireEvent.press(screen.getByTestId('sheet-scrim', HIDDEN));
        await waitFor(() => expect(go).toBe(false));
    });

    it('says that a schedule or goal runs on the PC and who reads its images', async () => {
        await mount();
        await act(async () => void askConsent({ ...FIREWORKS, about: 'job', forImages: { answeredHere: true } }));
        expect(all()).toContain('This runs on your PC, but Fireworks AI reads the images.');
        expect(all()).toContain('GAIA asks again each time you start or change a schedule or goal.');
        expect(all()).not.toMatch(/This chat|saved memories|other chats|won't ask again/);
    });

    const jobOf = (more: Partial<ConsentAsk>): ConsentAsk => ({ ...FIREWORKS, key: 'job', about: 'job', ...more });
    const PATH = 'Settings › Models › Reading images';
    const asksOf = (to: string, picked: string) => `When GAIA works on its own, it sends images and scanned pages to ${to} only if you chose ${picked} in your PC's ${PATH}. Otherwise it goes on without them.`;
    const STUDIO_ASKS = asksOf('Studio server', 'a model from Studio server');
    const STUDIO = { ...NOBODY, provider: 'studio', name: 'Studio server' } as const;
    it.each([
        ['a named provider', NAMED, asksOf('Fireworks AI', 'a model from Fireworks AI'), null],
        ['a provider with no name', NOBODY, asksOf('a cloud provider', 'a cloud model'), null],
        ['a server on the PC', { ...STUDIO, network: 'this_pc' }, STUDIO_ASKS, 'Studio server is a server running on your PC.'],
        ['a server on the network', { ...STUDIO, network: 'local_network' }, STUDIO_ASKS, 'Studio server is a server on your network.'],
        ['a server the person added', STUDIO, STUDIO_ASKS, 'Studio server is a server you added.'],
        ['a reader nobody can place', UNKNOWN, asksOf('a model off your PC', 'that model'), null],
    ] as const)("leaves a job's images to the PC's setting: %s", async (_what, place, body, where) => {
        jest.useFakeTimers();
        await mount();
        for (const [answeredHere, kind] of [[true, 'schedule'], [false, 'goal'], [true, 'automation']] as const) {
            let go: boolean | undefined;
            await act(async () => void askConsent(jobOf({ place, forImages: { answeredHere }, imagesPickedOnly: kind })).then((v) => (go = v)));
            const said = all().split('\n');
            expect(said).toContain(`Go ahead with this ${kind}?`);
            expect(said).toContain('Go ahead');
            expect(said).toContain(body);
            if (where) expect(said).toContain(where);
            expect(said.includes('GAIA asks again each time you start or change a schedule or goal.')).toBe(place.where === 'cloud');
            expect(all()).not.toMatch(/\bUse |It gets|Send |anyway/);
            await armed();
            await fireEvent.press(screen.getByTestId('cloud-consent-continue', HIDDEN));
            expect(go).toBe(true);
        }
    });

    it.each([
        ['a named provider', NAMED, true, 'a model from Fireworks AI'],
        ['a provider with no name', NOBODY, false, 'a cloud model'],
        ['a model nobody can place', UNKNOWN, false, 'a cloud model'],
    ] as const)('says when the provider that answers a job gets images: %s', async (_what, place, chats, picked) => {
        await mount();
        await act(async () => void askConsent(jobOf({ place, imagesPickedOnly: 'schedule' })));
        const flagged = all().split('\n');
        expect(flagged).toContain('anything GAIA reads for you, such as files, email and web pages');
        expect(flagged.includes('images and scanned pages in your chats')).toBe(chats);
        expect(flagged).toContain(`images and scanned pages when GAIA works on its own, only if you chose ${picked} in ${PATH}`);
        await cancelAndFade();
        await act(async () => void askConsent(jobOf({ place })));
        const plain = all().split('\n');
        expect(plain).toContain('anything GAIA reads for you, such as files, images, email and web pages');
        expect(all()).not.toContain('Reading images');
        // Only what the list says of images differs.
        expect(plain.filter((line) => !flagged.includes(line))).toEqual(['anything GAIA reads for you, such as files, images, email and web pages']);
    });

    it.each([
        ['de', 'Mit diesem Ziel fortfahren?', 'Einstellungen › Modelle › Bilder lesen'],
        ['es-419', '¿Continuar con esta meta?', 'Configuración › Modelos › Leer imágenes'],
        ['pt-BR', 'Continuar com esta meta?', 'Configurações › Modelos › Leitura de imagens'],
        ['ar', 'هل تريد المتابعة بهذا الهدف؟', 'الإعدادات › النماذج › قراءة الصور'],
    ] as const)("names the PC's setting in the app's language: %s", async (locale, title, page) => {
        useLocaleStore.setState({ locale });
        await mount();
        for (const forImages of [{ answeredHere: true }, undefined]) {
            await act(async () => void askConsent(jobOf({ forImages, imagesPickedOnly: 'goal' })));
            expect(all()).toContain(page);
            expect(all().includes(title)).toBe(!!forImages);
            await cancelAndFade();
        }
        await act(async () => useLocaleStore.setState({ locale: 'en' }));
    });

    it("says so when the PC can't tell who reads the images in a message", async () => {
        await mount();
        await act(async () => void askConsent({ key: 'unknown:images', about: 'chat', forImages: { answeredHere: true }, place: { where: 'unknown' } }));
        expect(all()).toContain('Send these images anyway?');
        expect(all()).toContain("the images and scanned pages in this message go to that model's provider.");
        expect(all()).not.toMatch(/asks again|won't ask again|saved memories|You can switch this chat/);
    });

    it('calls them files when the message has only documents', async () => {
        await mount();
        await act(async () => void askConsent({ key: 'unknown:images', about: 'chat', forImages: { answeredHere: true, onlyFiles: true }, place: { where: 'unknown' } }));
        expect(all()).toContain('Send these files anyway?');
        expect(all()).not.toContain('Send these images anyway?');
    });

    const adds = (place: ConsentAsk['place'], more: Partial<ConsentAsk> = {}): ConsentAsk => ({ key: 'files', about: 'file', place, ...more });
    const NOT_SENT = /messages|answers|memories|email|web pages|switch this chat|won't ask again|not on your PC|The files you're adding/;
    const UNNAMED_PLACE = { where: 'cloud', provider: null, name: null, model: null, network: null } as const;
    const CHANGED = 'If a file changes on your PC, GAIA sends its images and scanned pages again without asking, to whichever provider reads images at that time.';
    const sentence = (what: string, who: string) => `Images and scanned pages in ${what} go to ${who} to be read. Your PC reads the rest itself.`;

    it.each([
        ['picked files', { adding: 'files' }, "the files you're adding"],
        ['one file on the PC', { adding: 'file', byPath: true }, "the files you're adding"],
        ['a folder', { adding: 'folder', byPath: true }, 'this folder'],
        ['a folder and its subfolders', { adding: 'folder', byPath: true, subfolders: true }, 'this folder and its subfolders'],
        ['a path that may be either', { byPath: true, subfolders: true }, "what you're adding"],
    ] as const)('names only the images and scanned pages of %s', async (_what, more, what) => {
        for (const [place, who] of [[FIREWORKS.place, 'Fireworks AI'], [UNNAMED_PLACE, 'a cloud provider']] as const) {
            await mount();
            await act(async () => void askConsent(adds(place, more)));
            expect(all()).toContain(`Send to ${who}?`);
            expect(all()).toContain(sentence(what, who));
            expect(all()).toContain('GAIA asks again each time you add files.');
            expect(all()).not.toMatch(NOT_SENT);
            await cancelAndFade();
            await screen.unmount();
            sheetStore.reset();
        }
    });

    it('says that a changed file is read again, only for an older PC that still does so without asking', async () => {
        await mount();
        await act(async () => void askConsent(adds(FIREWORKS.place, { adding: 'folder', byPath: true, rereads: false })));
        expect(all()).not.toContain(CHANGED);
        await cancelAndFade();
        for (const place of [FIREWORKS.place, { where: 'unknown' } as const]) {
            await act(async () => void askConsent(adds(place, { key: place.where, adding: 'folder', byPath: true, rereads: true })));
            expect(all()).toContain(CHANGED);
            await cancelAndFade();
        }
    });

    it.each([
        ['this_pc', 'Studio server is a server running on your PC.'],
        ['local_network', 'Studio server is a server on your network.'],
        [null, 'Studio server is a server you added.'],
    ] as const)("says where the person's own server is when it reads added files: %s", async (network, line) => {
        await mount();
        await act(async () => void askConsent(adds({ where: 'cloud', provider: 'studio', name: 'Studio server', model: null, network })));
        expect(all()).toContain('go to Studio server to be read.');
        expect(all()).toContain(line);
        expect(all()).not.toMatch(NOT_SENT);
    });

    it("says what a file would send when the PC can't tell, and promises nothing", async () => {
        await mount();
        await act(async () => void askConsent({ key: 'unknown:file1', about: 'file', adding: 'file', place: { where: 'unknown' } }));
        expect(all()).toContain("GAIA can't tell whether your PC reads images itself or sends them to a cloud model. If it sends them, the images and scanned pages in this file go to that model's provider.");
        expect(all()).not.toMatch(/won't ask again|saved memories|switch this chat/);
    });

    it.each([
        ['files', 'Add these files anyway?'],
        ['folder', 'Add this folder anyway?'],
        [undefined, 'Add this anyway?'],
    ] as const)('names what is being added (%s)', async (adding, title) => {
        await mount();
        await act(async () => void askConsent({ key: 'unknown:file2', about: 'file', adding, place: { where: 'unknown' } }));
        expect(all()).toContain(title);
        expect(all()).toContain("the images and scanned pages in what you're adding go to that model's provider.");
        expect(all()).not.toContain('this file');
    });

    it.each([
        ['local_network', 'glm runs on Studio server, a server on your network.'],
        ['this_pc', 'glm runs on Studio server, a server running on your PC.'],
    ] as const)("never calls the person's own server a cloud (%s)", async (network, line) => {
        await mount();
        await act(async () => void askConsent({ key: 'provider:studio', about: 'chat', place: { where: 'cloud', provider: 'studio', name: 'Studio server', model: 'glm', network } }));
        expect(all()).toContain(line);
        expect(all()).not.toMatch(/cloud|'s servers/);
    });

    it.each([
        ['studio', 'internet', "glm runs on Studio server's servers, not on your PC. While"],
        ['studio', null, 'glm runs on Studio server, a server you added. While'],
        ['fireworks', null, "glm runs on Studio server's servers, not on your PC. While"],
    ] as const)('says no more about a place than the PC does (%s, %s)', async (provider, network, line) => {
        await mount();
        await act(async () => void askConsent({ key: 'provider', about: 'chat', place: { where: 'cloud', provider, name: 'Studio server', model: 'glm', network } }));
        expect(all()).toContain(line);
    });

    it("shows over a form's own sheet, and outlives it", async () => {
        const form = (open: boolean) => <Sheet open={open} onClose={() => undefined}><Text>the form</Text></Sheet>;
        const view = await mount(form(true));
        expect(all()).toContain('the form');
        await act(async () => void askConsent(FIREWORKS));
        expect(sheetStore.getState()).toMatchObject({ stacked: [expect.any(String)], queue: [] });
        await act(async () => sheetStore.finished(sheetStore.getState().active!));
        expect(sheetStore.getState().stacked).toEqual([]);
        expect(all()).toContain('Send to Fireworks AI?');
        await view.unmount();
    });

    it('two quick taps answer only the first of two questions; Cancel counts at once', async () => {
        jest.useFakeTimers();
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        await mount();
        const answers: Record<string, boolean> = {};
        await act(async () => {
            void askConsent(FIREWORKS).then((go) => (answers.first = go));
            void askConsent({ key: 'unknown:other', about: 'chat', place: { where: 'unknown' } }).then((go) => (answers.second = go));
        });
        const tap = () => fireEvent.press(screen.getAllByTestId('cloud-consent-continue', HIDDEN).at(-1)!);
        expect(saysWait()).toBe(false);
        await tap();
        expect(answers).toEqual({});
        expect(saysWait()).toBe(true);
        expect(announce).toHaveBeenCalledWith('Read it first. The buttons work in a moment.');
        await armed();
        await tap();
        expect(answers).toEqual({ first: true });
        await waitFor(() => expect(all()).toContain('Send this chat anyway?'), { interval: 5 });
        await tap();
        expect(answers).toEqual({ first: true });
        await fireEvent.press(screen.getAllByTestId('cloud-consent-cancel', HIDDEN).at(-1)!);
        expect(answers).toEqual({ first: true, second: false });
        announce.mockRestore();
    });

    it('dims the yes until its tap counts, and never calls it disabled', async () => {
        jest.useFakeTimers();
        // Jest's reanimated draws no animated style; this reads the button's as it stands.
        const drawn = jest.spyOn(reanimated, 'useAnimatedStyle').mockImplementation(((style: () => { opacity?: number }) => ({
            get opacity() {
                return style().opacity;
            },
        })) as unknown as typeof reanimated.useAnimatedStyle);
        const button = () => screen.getByTestId('cloud-consent-continue', HIDDEN);
        // What shows through: every layer's own opacity, multiplied.
        const opacity = () => {
            let seen = 1;
            for (let node: ReturnType<typeof button> | null = button(); node; node = node.parent) seen *= Number(StyleSheet.flatten(node.props.style)?.opacity ?? 1);
            return seen;
        };
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent(FIREWORKS).then((v) => (go = v)));
        expect(opacity()).toBe(AWAY_OPACITY);
        expect(button()).toBeEnabled();
        await fireEvent.press(button());
        expect(go).toBeUndefined();
        expect(saysWait()).toBe(true);
        expect(opacity()).toBe(AWAY_OPACITY);
        await armed();
        expect(opacity()).toBe(1);
        await fireEvent.press(button());
        expect(go).toBe(true);
        drawn.mockRestore();
    });

    it('a finger that came down before the wait was over answers nothing, however late the app hears of it', async () => {
        jest.useFakeTimers();
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent(FIREWORKS).then((v) => (go = v)));
        const shown = performance.now();
        await stays(1000);
        const touch = (timestamp: number) =>
            act(async () => {
                const { props } = screen.getByTestId('cloud-consent-continue', HIDDEN);
                const event = { persist: () => {}, currentTarget: { measure: () => {} }, nativeEvent: { timestamp, touches: [], changedTouches: [], pageX: 0, pageY: 0 } };
                props.onResponderGrant(event);
                props.onResponderRelease(event);
            });
        await touch(shown + 150);
        expect(go).toBeUndefined();
        expect(saysWait()).toBe(true);
        await touch(performance.now());
        expect(go).toBe(true);
    });

    it('a finger that came down before the wait was over, slid off the button and back answers nothing', async () => {
        jest.useFakeTimers();
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent(FIREWORKS).then((v) => (go = v)));
        const start = performance.now() + 150;
        await stays(1000);
        await act(async () => {
            const { props } = screen.getByTestId('cloud-consent-continue', HIDDEN);
            const part = (name: string, timestamp: number, pageX: number) => {
                const touch = { identifier: 0, timestamp, pageX, pageY: 10 };
                props[name]({ persist: () => {}, dispatchConfig: { registrationName: name }, touchHistory: { touchBank: [{ startTimeStamp: start }] }, currentTarget: { measure: (cb: (...box: number[]) => void) => cb(0, 0, 100, 48, 1, 1) }, nativeEvent: { ...touch, touches: [touch], changedTouches: [touch] } });
            };
            part('onResponderGrant', start, 10);
            part('onResponderMove', start + 10, 900);
            part('onResponderMove', performance.now(), 10);
            part('onResponderRelease', performance.now(), 10);
        });
        expect(go).toBeUndefined();
        expect(saysWait()).toBe(true);
    });

    describe('with motion on', () => {
        const slides: (() => void)[] = [];
        beforeEach(() => {
            jest.useFakeTimers();
            slides.length = 0;
            Object.assign(reanimated, { runOnJS: (run: unknown) => run });
            jest.spyOn(reanimated, 'useReducedMotion').mockReturnValue(false);
            jest.spyOn(reanimated, 'withTiming').mockImplementation(((value: number, _config: unknown, over?: (finished: boolean) => void) => {
                if (over) slides.push(() => over(true));
                return value;
            }) as unknown as typeof reanimated.withTiming);
        });
        afterEach(() => jest.restoreAllMocks());
        const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
        const ask = async (question = FIREWORKS) => {
            await mount();
            const answer: { go?: boolean } = {};
            await act(async () => void askConsent(question).then((v) => (answer.go = v)));
            return answer;
        };
        const tap = () => fireEvent.press(screen.getByTestId('cloud-consent-continue', HIDDEN));

        it('its wait starts once the sheet has slid in', async () => {
            const answer = await ask();
            await pass(900);
            await tap();
            expect(answer.go).toBeUndefined();
            await act(async () => slides.splice(0).forEach((arrive) => arrive()));
            await pass(APPROVAL_ARM_MS - 1);
            await tap();
            expect(answer.go).toBeUndefined();
            expect(saysWait()).toBe(true);
            await pass(1);
            await tap();
            expect(answer.go).toBe(true);
        });

        it.each([
            ['in a chat', { key: 'images', about: 'chat', forImages: { answeredHere: true } }],
            ['with a reader nobody can place', { key: 'images', about: 'chat', forImages: { answeredHere: true }, place: UNKNOWN }],
            ["in a job that leaves them to the PC's setting", { key: 'images', about: 'job', forImages: { answeredHere: true }, imagesPickedOnly: 'schedule' }],
        ] as const)('and so does that of the question about images %s, whose early tap says to read it first', async (_what, about) => {
            const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
            announce.mockClear();
            const answer = await ask({ ...FIREWORKS, ...about });
            await pass(900);
            expect(saysWait()).toBe(false);
            await tap();
            expect(answer.go).toBeUndefined();
            expect(saysWait()).toBe(true);
            expect(announce.mock.calls).toEqual([['Read it first. The buttons work in a moment.']]);
            await act(async () => slides.splice(0).forEach((arrive) => arrive()));
            await pass(APPROVAL_ARM_MS - 1);
            await tap();
            expect(answer.go).toBeUndefined();
            await pass(1);
            await tap();
            expect(answer.go).toBe(true);
        });

        it('or once it must have, when nothing says so', async () => {
            const answer = await ask();
            await pass(motion.duration.standard + ARRIVED_MARGIN_MS);
            await pass(APPROVAL_ARM_MS);
            await tap();
            expect(answer.go).toBe(true);
        });
    });

    it('in a browser the line over the yes is hidden until an early press, which is read out', async () => {
        jest.useFakeTimers();
        const os = jest.replaceProperty(Platform, 'OS', 'web');
        try {
            await mount();
            await act(async () => void askConsent(FIREWORKS));
            const line = () => screen.getByTestId('cloud-consent-wait', HIDDEN).props['aria-hidden'];
            const spoken = screen.getByTestId('cloud-consent-wait-spoken', HIDDEN);
            expect(line()).toBe(true);
            expect(spoken.props['aria-live']).toBe('polite');
            expect(spoken).toHaveTextContent('');
            await fireEvent.press(screen.getByTestId('cloud-consent-continue', HIDDEN));
            expect(line()).toBeUndefined();
            expect(spoken).toHaveTextContent('Read it first. The buttons work in a moment.');
        } finally {
            os.restore();
        }
    });

    it('leaves it to voice mode while that covers the app', async () => {
        setAppActivity({ voiceOpen: true });
        await mount();
        await act(async () => void askConsent(FIREWORKS));
        expect(sheetStore.getState().active).toBeUndefined();
    });
});

describeNative('Providers you allowed', () => {
    it('keeps the row when Ask again could not be saved, so it can be tapped again', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        await render(<ThemeProvider><AllowedProviders /></ThemeProvider>);
        await act(async () => undefined);
        expect(all()).toContain('Schedules you already made keep running.');
        jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
        await fireEvent.press(screen.getByText('Ask again'));
        await act(async () => undefined);
        expect(all()).toContain("That didn't save. Try again.");
        expect(all()).toContain('Fireworks AI');
        await fireEvent.press(screen.getByText('Ask again'));
        await act(async () => undefined);
        expect(all()).toContain('None yet.');
    });

    it("lists this PC's providers, and Ask again removes one", async () => {
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        await allowCloud('pc-2', 'claude', 'Anthropic Claude');
        await render(<ThemeProvider><AllowedProviders /></ThemeProvider>);
        await act(async () => undefined);
        expect(all()).toContain('Fireworks AI');
        expect(all()).not.toContain('Anthropic');
        await fireEvent.press(screen.getByText('Ask again'));
        await act(async () => undefined);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
        expect(isCloudAllowed('pc-2', 'claude')).toBe(true);
        expect(all()).toContain('None yet.');
    });
});
