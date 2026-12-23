// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { keepTogether } from '@webui/i18n/registry';

import { useSpeech } from '@/features/voice/speech';
import { languageName, speechMessage } from '@/features/voice/speechMessage';
import type { GaiaSpeech, SpeechUnavailable, SpeechVoice } from '@/features/voice/speechTypes';
import { namedVoices, pickVoice, usePhoneLanguages, usePhoneVoices, useRecognitionLanguage, type NamedVoice } from '@/features/voice/usePhoneSpeech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { plainFailure, useT } from '@/i18n/useT';
import { Button, Card, ChoiceList, Notice, Row, Spinner, Stack, Text, Presence } from '@/ui';
import { Square, Volume2 } from '@/ui/icons';

const isUnavailable = (error: unknown): error is SpeechUnavailable =>
    !!error && typeof error === 'object' && !(error instanceof Error) && typeof (error as { reason?: unknown }).reason === 'string';

/** Glues a voice's number to the word before it, so a narrow row never leaves "1" alone on a line. */
const tieNumber = (label: string) => label.replace(/ (\d+)(?=\s|$)/, '\u00A0$1');

/** Settings › Voice › Voice: this phone's offline voices for the chosen language, each with Hear it. Nothing here reaches the PC. */
export function PhoneVoices() {
    const { speech } = useSpeech();
    return speech ? <Voices speech={speech} /> : null;
}

function Voices({ speech }: { speech: GaiaSpeech }) {
    const t = useT();
    const { os } = useSpeech();
    const languages = usePhoneLanguages(speech);
    const tag = useRecognitionLanguage(languages.data);
    const voices = usePhoneVoices(speech, tag);
    const saved = useVoicePrefs((s) => s.voiceId);
    const setVoice = useVoicePrefs((s) => s.setVoice);
    const preview = usePreview(speech);

    if (!tag || languages.error) return null;
    const name = languageName(tag, languages.data);
    let body;
    if (voices.error) {
        const failure = plainFailure(t, 'mobileApp.voice.hearItFailed', {}, voices.error, 'reason');
        body = <Notice tone="danger" message={failure.text} detail={failure.detail} testID="voice-voices-error" />;
    } else if (!voices.data) {
        body = <Spinner size="sm" accessibilityLabel={t('settings.loading')} />;
    } else if (voices.data.length === 0) {
        body = (
            <Text role="label" tone="warning" testID="voice-no-voice">
                {t(os === 'android' ? 'mobileApp.voice.noVoice.android' : 'mobileApp.voice.noVoice.ios', { language: keepTogether(name) })}
            </Text>
        );
    } else {
        body = (
            <ChoiceList
                accessibilityLabel={t('mobileApp.voice.voices.title')}
                value={pickVoice(saved, voices.data) ?? undefined}
                options={namedVoices(voices.data, os, (l) => languageName(l, languages.data), t).map((v) => ({
                    value: v.id,
                    label: tieNumber(v.label),
                    accessibilityHint: v.hint,
                    description: v.quality === 'default' ? undefined : t(v.quality === 'premium' ? 'mobileApp.voice.quality.premium' : 'mobileApp.voice.quality.enhanced'),
                    accessory: <HearIt voice={v} tag={tag} playing={preview.playing === v.id} onToggle={preview.toggle} />,
                }))}
                onChange={setVoice}
                testID="voice-voices"
            />
        );
    }
    const failed = preview.failure;
    const unavailable = failed && isUnavailable(failed) ? speechMessage({ ok: false, ...failed }, 'voiceMode', os) : null;
    const failure = failed && !unavailable ? plainFailure(t, 'mobileApp.voice.hearItFailed', {}, failed, 'reason') : null;
    return (
        <Card>
            <Stack gap="sm">
                {body}
                <Presence show={!!unavailable} kind="height">
                    {unavailable ? (
                        <Notice tone="warning" message={t(unavailable.body, unavailable.language ? { language: keepTogether(name) } : undefined)} onDismiss={preview.clearFailure} dismissLabel={t('dictation.dismiss')} testID="voice-hear-it-unavailable" />
                    ) : null}
                </Presence>
                <Presence show={!!failure} kind="height">{failure ? <Notice tone="danger" message={failure.text} detail={failure.detail} onDismiss={preview.clearFailure} dismissLabel={t('dictation.dismiss')} testID="voice-hear-it-error" /> : null}</Presence>
            </Stack>
        </Card>
    );
}

function HearIt({ voice, tag, playing, onToggle }: { voice: NamedVoice; tag: string; playing: boolean; onToggle(voice: SpeechVoice, tag: string): void }) {
    const t = useT();
    return (
        <View style={{ flexShrink: 0 }}>
            <Row align="center">
                <Button
                    variant="secondary"
                    size="sm"
                    icon={playing ? Square : Volume2}
                    label={playing ? t('readAloud.stop') : t('mobileApp.voice.hearIt')}
                    accessibilityLabel={`${playing ? t('readAloud.stop') : t('mobileApp.voice.hearIt')}: ${voice.label}`}
                    onPress={() => onToggle(voice, tag)}
                    shrink={false}
                    testID={`voice-hear-${voice.id}`}
                />
            </Row>
        </View>
    );
}

/** One sample at a time: a tap plays the row's voice, a second tap stops it. Leaving the pane stops it too. */
function usePreview(speech: GaiaSpeech) {
    const t = useT();
    const [playing, setPlayingState] = useState<string | null>(null);
    const [failure, setFailure] = useState<unknown>(null);
    // speakEnd names the utterance; only the end of the sample started last clears the button.
    const awaitingStart = useRef(false);
    const utterance = useRef<string | null>(null);
    const playingRef = useRef<string | null>(null);
    const setPlaying = (id: string | null) => {
        playingRef.current = id;
        setPlayingState(id);
    };

    useEffect(() => {
        const started = speech.addListener('speakStart', ({ utteranceId }) => {
            if (!awaitingStart.current) return;
            awaitingStart.current = false;
            utterance.current = utteranceId;
        });
        const ended = speech.addListener('speakEnd', ({ utteranceId }) => {
            if (utteranceId === utterance.current) {
                utterance.current = null;
                setPlaying(null);
            }
        });
        return () => {
            started.remove();
            ended.remove();
            if (playingRef.current) speech.stopSpeaking().catch((err: unknown) => console.warn('[voice] could not stop the sample', err));
        };
    }, [speech]);

    const toggle = (voice: SpeechVoice, tag: string) => {
        setFailure(null);
        const was = playingRef.current;
        void (async () => {
            try {
                if (was) {
                    utterance.current = null;
                    awaitingStart.current = false;
                    setPlaying(null);
                    await speech.stopSpeaking();
                    if (was === voice.id) return;
                }
                awaitingStart.current = true;
                setPlaying(voice.id);
                await speech.speak(t.bare('mobileApp.voice.sample'), { voiceId: voice.id, tag });
            } catch (err: unknown) {
                awaitingStart.current = false;
                setPlaying(null);
                setFailure(err);
            }
        })();
    };

    return { playing, failure, toggle, clearFailure: () => setFailure(null) };
}
