// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
    createGaiaSpeech,
    isSpeechUnavailable,
    parseAvailability,
    parseListenError,
    type NativeSpeech,
} from '../../../modules/gaia-speech';

import { FakeSpeech } from './fakeSpeech';

const MOBILE = join(__dirname, '../../..');
const MODULE = join(MOBILE, 'modules/gaia-speech');

function filesUnder(dir: string, ext: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return name === 'build' ? [] : filesUnder(path, ext);
        return path.endsWith(ext) ? [path] : [];
    });
}

const ticks = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('FakeSpeech', () => {
    it('sends partials only when asked, and finalizes on stop with what it heard', async () => {
        const speech = new FakeSpeech();
        const partials: string[] = [];
        const finals: string[] = [];
        speech.addListener('partial', (p) => partials.push(p.text));
        speech.addListener('final', (p) => finals.push(p.text));

        await speech.listen({ tag: 'en-US', partials: true });
        speech.emitPartial('hello');
        speech.emitPartial('hello there');
        await speech.stopListening();
        await ticks();
        expect(partials).toEqual(['hello', 'hello there']);
        expect(finals).toEqual(['hello there']);

        await speech.listen({ tag: 'en-US', partials: false });
        speech.emitPartial('quiet');
        speech.finalText = 'quietly';
        await speech.stopListening();
        await ticks();
        expect(partials).toEqual(['hello', 'hello there']);
        expect(finals).toEqual(['hello there', 'quietly']);
        expect(speech.listens).toEqual([
            { tag: 'en-US', partials: true },
            { tag: 'en-US', partials: false },
        ]);
    });

    it('cancels without a final result', async () => {
        const speech = new FakeSpeech();
        const finals: string[] = [];
        speech.addListener('final', (p) => finals.push(p.text));
        await speech.listen({ tag: 'en-US', partials: true });
        speech.emitPartial('never mind');
        await speech.cancelListening();
        await ticks();
        expect(finals).toEqual([]);
        expect(speech.listening).toBeNull();
    });

    it('rejects listen with the named reason, as the module does', async () => {
        const speech = new FakeSpeech();
        await expect(speech.listen({ tag: 'ar-SA', partials: true })).rejects.toEqual({ reason: 'language_not_on_device', language: 'ar-SA' });

        speech.permission = { ok: false, reason: 'no_permission', which: 'speech' };
        await expect(speech.listen({ tag: 'en-US', partials: true })).rejects.toEqual({ reason: 'no_permission', which: 'speech' });

        speech.permission = { ok: true };
        speech.listenRefusal = { reason: 'os_too_old', minimum: 'Android 12' };
        await expect(speech.listen({ tag: 'en-US', partials: true })).rejects.toEqual({ reason: 'os_too_old', minimum: 'Android 12' });
        await expect(speech.listen({ tag: 'en-US', partials: true })).resolves.toBeUndefined();
    });

    it('ends listening on an error and reports it', async () => {
        const speech = new FakeSpeech();
        const errors: unknown[] = [];
        speech.addListener('listenError', (e) => errors.push(e));
        await speech.listen({ tag: 'en-US', partials: true });
        speech.emitListenError({ reason: 'failed', detail: 'the recognizer stopped' });
        expect(errors).toEqual([{ reason: 'failed', detail: 'the recognizer stopped' }]);
        expect(speech.listening).toBeNull();
    });

    it('reports levels only while listening', async () => {
        const speech = new FakeSpeech();
        const levels: number[] = [];
        speech.addListener('level', (p) => levels.push(p.rms));
        speech.emitLevel(0.5);
        await speech.listen({ tag: 'en-US', partials: false });
        speech.emitLevel(0.25);
        expect(levels).toEqual([0.25]);
    });

    it('asks for permissions and reports the result', async () => {
        const speech = new FakeSpeech();
        speech.permission = { ok: false, reason: 'no_permission', which: 'microphone' };
        speech.permissionAfterRequest = { ok: true };
        await expect(speech.recognitionAvailability('en-US')).resolves.toEqual({ ok: false, reason: 'no_permission', which: 'microphone' });
        await expect(speech.requestPermissions()).resolves.toEqual({ ok: true });
        await expect(speech.recognitionAvailability('en-US')).resolves.toEqual({ ok: true });
    });

    it('lists offline voices by language', async () => {
        const speech = new FakeSpeech();
        expect((await speech.voices('en-US')).map((v) => v.id)).toEqual(['fake.en-US.ava', 'fake.en-US.sam']);
        expect((await speech.voices('ar')).map((v) => v.id)).toEqual(['fake.ar-SA.maged']);
        expect(await speech.voices()).toHaveLength(3);
        await expect(speech.speechAvailability('de-DE')).resolves.toEqual({ ok: false, reason: 'no_offline_voice', language: 'de-DE' });
    });

    it('speaks with an explicit voice and sends start then end', async () => {
        const speech = new FakeSpeech();
        const events: string[] = [];
        speech.addListener('speakStart', (p) => events.push(`start ${p.utteranceId}`));
        speech.addListener('speakEnd', (p) => events.push(`end ${p.utteranceId}`));
        await speech.speak("Hi, I'm GAIA.", { voiceId: 'fake.en-US.sam', tag: 'en-US' });
        await ticks();
        expect(speech.spoken).toEqual([{ text: "Hi, I'm GAIA.", voiceId: 'fake.en-US.sam', tag: 'en-US', utteranceId: 'fake-utterance-1' }]);
        expect(events).toEqual(['start fake-utterance-1', 'end fake-utterance-1']);
        await expect(speech.speak('x', { voiceId: 'gone', tag: 'en-US' })).rejects.toThrow('No voice gone');
    });

    it('holds speech until finished or stopped', async () => {
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        const ends: string[] = [];
        speech.addListener('speakEnd', (p) => ends.push(p.utteranceId));
        await speech.speak('one', { tag: 'en-US' });
        await speech.speak('two', { tag: 'en-US' });
        await ticks();
        expect(speech.isSpeaking).toBe(true);
        speech.finishSpeaking();
        expect(ends).toEqual(['fake-utterance-1']);
        await speech.stopSpeaking();
        expect(ends).toEqual(['fake-utterance-1', 'fake-utterance-2']);
        expect(speech.isSpeaking).toBe(false);
    });

    it('refuses to speak a language with no offline voice', async () => {
        const speech = new FakeSpeech();
        await expect(speech.speak('Hallo', { tag: 'de-DE' })).rejects.toEqual({ reason: 'no_offline_voice', language: 'de-DE' });
        expect(speech.spoken).toEqual([]);
    });

    it('removes listeners', () => {
        const speech = new FakeSpeech();
        const sub = speech.addListener('final', () => undefined);
        expect(speech.listenerCount('final')).toBe(1);
        sub.remove();
        expect(speech.listenerCount('final')).toBe(0);
    });
});

describe('createGaiaSpeech', () => {
    function nativeWith(overrides: Partial<NativeSpeech>): NativeSpeech & { listeners: Map<string, (p: unknown) => void> } {
        const listeners = new Map<string, (p: unknown) => void>();
        return {
            listeners,
            languages: async () => [],
            recognitionAvailability: async () => ({ ok: true }),
            speechAvailability: async () => ({ ok: true }),
            requestPermissions: async () => ({ ok: true }),
            listen: async () => ({ ok: true }),
            stopListening: async () => undefined,
            cancelListening: async () => undefined,
            voices: async () => [],
            speak: async () => ({ ok: true }),
            stopSpeaking: async () => undefined,
            addListener: (event, listener) => {
                listeners.set(event, listener);
                return { remove: () => listeners.delete(event) };
            },
            ...overrides,
        };
    }

    it('rejects listen with the plain SpeechUnavailable the native module names', async () => {
        const speech = createGaiaSpeech(nativeWith({ listen: async () => ({ ok: false, reason: 'no_permission', which: 'microphone' }) }));
        const error = await speech.listen({ tag: 'en-US', partials: true }).catch((e: unknown) => e);
        expect(error).toEqual({ reason: 'no_permission', which: 'microphone' });
        expect(isSpeechUnavailable(error)).toBe(true);
    });

    it('passes speak options through with explicit defaults', async () => {
        const speak = jest.fn(async () => ({ ok: true }));
        const speech = createGaiaSpeech(nativeWith({ speak }));
        await speech.speak('Hi', { voiceId: 'com.apple.voice.premium.en-US.Zoe', tag: 'en-US' });
        await speech.speak('Hi', { tag: 'en-US', rate: 1.25 });
        await speech.speak('Hi', { tag: 'en-US', ambient: true });
        expect(speak.mock.calls).toEqual([
            ['Hi', { voiceId: 'com.apple.voice.premium.en-US.Zoe', tag: 'en-US', rate: 1, ambient: false }],
            ['Hi', { voiceId: null, tag: 'en-US', rate: 1.25, ambient: false }],
            ['Hi', { voiceId: null, tag: 'en-US', rate: 1, ambient: true }],
        ]);
    });

    it('checks the talk-back blocker the native module names', async () => {
        for (const blocker of ['call', 'silent', 'otherAudio', null]) {
            await expect(createGaiaSpeech(nativeWith({ talkBackBlocker: async () => blocker })).talkBackBlocker()).resolves.toBe(blocker);
        }
        await expect(createGaiaSpeech(nativeWith({ talkBackBlocker: async () => 'loud' })).talkBackBlocker()).rejects.toThrow('Update the GAIA app');
        await expect(createGaiaSpeech(nativeWith({})).talkBackBlocker()).rejects.toThrow('Install the latest version');
    });

    it('rejects speak with no_offline_voice', async () => {
        const speech = createGaiaSpeech(nativeWith({ speak: async () => ({ ok: false, reason: 'no_offline_voice', language: 'en-US' }) }));
        await expect(speech.speak('Hi', { voiceId: 'net', tag: 'en-US' })).rejects.toEqual({ reason: 'no_offline_voice', language: 'en-US' });
    });

    it('checks languages and voices from the native module', async () => {
        const speech = createGaiaSpeech(
            nativeWith({
                languages: async () => [{ tag: 'fr-FR', name: 'French (France)', recognition: { ok: false, reason: 'language_not_on_device', language: 'fr-FR' }, speech: { ok: true } }],
                voices: async () => [{ id: 'v1', name: 'Thomas', language: 'fr-FR', quality: 'enhanced' }],
            }),
        );
        await expect(speech.languages()).resolves.toEqual([
            { tag: 'fr-FR', name: 'French (France)', recognition: { ok: false, reason: 'language_not_on_device', language: 'fr-FR' }, speech: { ok: true } },
        ]);
        await expect(speech.voices('fr-FR')).resolves.toEqual([{ id: 'v1', name: 'Thomas', language: 'fr-FR', quality: 'enhanced' }]);

        const bad = createGaiaSpeech(nativeWith({ voices: async () => [{ id: 'v1', name: 'Thomas', language: 'fr-FR', quality: 'cloud' }] }));
        await expect(bad.voices()).rejects.toThrow("can't read");
    });

    it('checks listenError payloads before they reach the app', () => {
        const native = nativeWith({});
        const speech = createGaiaSpeech(native);
        const errors: unknown[] = [];
        speech.addListener('listenError', (e) => errors.push(e));
        native.listeners.get('listenError')?.({ reason: 'language_not_on_device', language: 'de-DE' });
        expect(errors).toEqual([{ reason: 'language_not_on_device', language: 'de-DE' }]);
        expect(() => native.listeners.get('listenError')?.({ reason: 'cloud_fallback' })).toThrow("can't read");
    });

    it('throws on every call when the build has no module', async () => {
        const speech = createGaiaSpeech(null);
        await expect(speech.listen({ tag: 'en-US', partials: true })).rejects.toThrow(/GAIA app/);
        await expect(speech.voices()).rejects.toThrow(/GAIA app/);
        expect(() => speech.addListener('final', () => undefined)).toThrow(/GAIA app/);
    });
});

describe('availability parsing', () => {
    it('reads every named reason', () => {
        expect(parseAvailability({ ok: true })).toEqual({ ok: true });
        expect(parseAvailability({ ok: false, reason: 'os_too_old', minimum: 'Android 12' })).toEqual({ ok: false, reason: 'os_too_old', minimum: 'Android 12' });
        expect(parseAvailability({ ok: false, reason: 'language_not_on_device', language: 'ja-JP' })).toEqual({
            ok: false,
            reason: 'language_not_on_device',
            language: 'ja-JP',
        });
        expect(parseAvailability({ ok: false, reason: 'no_permission', which: 'speech' })).toEqual({ ok: false, reason: 'no_permission', which: 'speech' });
        expect(parseAvailability({ ok: false, reason: 'restricted' })).toEqual({ ok: false, reason: 'restricted' });
        expect(parseAvailability({ ok: false, reason: 'no_offline_voice', language: 'en-GB' })).toEqual({ ok: false, reason: 'no_offline_voice', language: 'en-GB' });
    });

    it('throws on anything it does not know, rather than guessing', () => {
        expect(() => parseAvailability(null)).toThrow("can't read");
        expect(() => parseAvailability({ ok: false, reason: 'no_permission', which: 'camera' })).toThrow("can't read");
        expect(() => parseAvailability({ ok: false, reason: 'network_only' })).toThrow("can't read");
        expect(() => parseAvailability({ ok: false, reason: 'language_not_on_device' })).toThrow("can't read");
        expect(() => parseListenError({ reason: 'failed' })).toThrow("can't read");
        expect(parseListenError({ reason: 'failed', detail: 'audio engine stopped' })).toEqual({ reason: 'failed', detail: 'audio engine stopped' });
    });

    it('tells a SpeechUnavailable from an Error', () => {
        expect(isSpeechUnavailable({ reason: 'restricted' })).toBe(true);
        expect(isSpeechUnavailable(Object.assign(new Error('x'), { reason: 'restricted' }))).toBe(false);
        expect(isSpeechUnavailable({ reason: 'failed', detail: 'x' })).toBe(false);
    });
});

describe('on-device only', () => {
    const NETWORK = [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /\bwss?:\/\//, /\bhttps?:\/\//, /\/api\//];

    it('the module and the fake never reach a server', () => {
        for (const path of [join(MODULE, 'index.ts'), join(__dirname, 'fakeSpeech.ts')]) {
            const source = readFileSync(path, 'utf8');
            for (const pattern of NETWORK) expect({ file: relative(MOBILE, path), pattern: String(pattern), found: pattern.test(source) }).toMatchObject({ found: false });
        }
    });

    it('iOS only makes recognition requests that must stay on the device', () => {
        const swift = filesUnder(join(MODULE, 'ios'), '.swift').map((path) => ({ path, source: readFileSync(path, 'utf8') }));
        expect(swift.length).toBeGreaterThan(0);
        const all = swift.map((f) => f.source).join('\n');
        for (const pattern of [/URLSession/, /URLRequest/, /NWConnection/, /\bhttps?:\/\//]) expect({ pattern: String(pattern), found: pattern.test(all) }).toEqual({ pattern: String(pattern), found: false });
        // One place builds a request, and it sets requiresOnDeviceRecognition before returning it.
        const builds = all.match(/SFSpeechAudioBufferRecognitionRequest\(\)/g) ?? [];
        expect(builds).toHaveLength(1);
        expect(all).toMatch(/SFSpeechAudioBufferRecognitionRequest\(\)\s*\n\s*request\.requiresOnDeviceRecognition = true/);
        expect(all).toMatch(/supportsOnDeviceRecognition/);
        expect(all).not.toMatch(/requiresOnDeviceRecognition = false/);
    });

    it('Android only uses the on-device recognizer', () => {
        const kotlin = filesUnder(join(MODULE, 'android/src'), '.kt')
            .map((path) => readFileSync(path, 'utf8'))
            .join('\n');
        expect(kotlin).toMatch(/SpeechRecognizer\.createOnDeviceSpeechRecognizer\(/);
        expect(kotlin).not.toMatch(/SpeechRecognizer\.createSpeechRecognizer\(/);
        expect(kotlin).toMatch(/isNetworkConnectionRequired/);
        for (const pattern of [/okhttp/i, /HttpURLConnection/, /java\.net\.URL\b/, /\bhttps?:\/\//]) expect({ pattern: String(pattern), found: pattern.test(kotlin) }).toEqual({ pattern: String(pattern), found: false });
    });
});
