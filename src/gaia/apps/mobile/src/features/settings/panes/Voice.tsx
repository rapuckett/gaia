// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { SILENCE_STEPS } from '@webui/utils/voiceSettings.core';

import type { VoiceSettingsUpdate } from '@/api/client.types';
import { useUpdateVoiceSettings, useVoiceSettings } from '@/data';
import { FadeInBlock } from '@/features/voice/PcVoiceGroup';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { plainFailure, useT } from '@/i18n/useT';
import { Card, Notice, Select, Stack, Switch, Text, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';
import ReadAloud from './ReadAloud';
import { PhoneVoices } from './voice/PhoneVoices';
import { useSpeech } from '@/features/voice/speech';
import { AutoSend, SpeechRecognition, TalkBack } from './voice/SpeechRecognition';
import { TurnTaking } from './voice/TurnTaking';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Settings › Models › Voice: this phone's own speech recognition and voices, how replies are read aloud, and how voice mode takes turns. */
export default function Voice() {
    const pc = useNeedsPc();
    const t = useT();
    const { speech } = useSpeech();
    const settings = useVoiceSettings();
    const update = useUpdateVoiceSettings();
    const saving = update.isPending;
    const data = settings.data;
    const readError = useReadError(settings.error);

    const save = (change: VoiceSettingsUpdate) => update.mutate(change);
    const loadFailure = readError ? plainFailure(t, 'voice.settings.loadFailed', {}, readError, 'reason') : null;
    const failure = update.error && !isPcRefusal(update.error) ? plainFailure(t, 'voice.settings.saveFailed', {}, update.error, 'reason') : null;

    return (
        <Stack gap="lg" padding="lg">
            <FadeInBlock testID="voice-phone-own-speech">
                <Text role="body" tone="secondary">
                    {t('mobileApp.voice.phoneOwnSpeech')}
                </Text>
            </FadeInBlock>
            <Group title={t('mobileApp.voice.recognition.title')}>
                <SpeechRecognition />
            </Group>
            {speech ? (
                <Group title={t('mobileApp.voice.handsFree')}>
                    <AutoSend />
                    <TalkBack />
                </Group>
            ) : null}
            <SettingsAnchor name="voice">
                <Group title={t('settings.section.voice')}>
                    <PhoneVoices />
                    <ReadAloud embedded />
                </Group>
            </SettingsAnchor>
            {loadFailure ? (
                <Notice tone="danger" message={loadFailure.text} detail={loadFailure.detail} testID="voice-load-error" />
            ) : !data ? (
                <PcLoading role="body" tone="secondary" label={t('settings.loading')} />
            ) : (
                <>
                    <Group title={t('voice.settings.voiceMode')}>
                        <Card>
                            <TurnTaking />
                        </Card>
                        <Card>
                            <Select locked={pc}
                                label={t('voice.settings.silence')}
                                value={String(data.silence_ms ?? 700)}
                                options={(SILENCE_STEPS.includes(data.silence_ms ?? 700) ? SILENCE_STEPS : [...SILENCE_STEPS, data.silence_ms as number].sort((a, b) => a - b)).map((ms) => ({
                                    value: String(ms),
                                    label: t.bare('voice.settings.ms', { n: ms }),
                                }))}
                                disabled={saving}
                                onChange={(ms) => save({ silence_ms: Number(ms) })}
                                testID="voice-silence"
                            />
                        </Card>
                        <Card>
                            <Stack gap="md">
                                <Switch locked={pc} label={t('voice.settings.statusUpdates')} value={!!data.status_updates} disabled={saving} onValueChange={(status_updates) => save({ status_updates })} testID="voice-status-updates" />
                                <Switch locked={pc} label={t('voice.settings.captions')} value={!!data.captions} disabled={saving} onValueChange={(captions) => save({ captions })} testID="voice-captions" />
                                <Switch locked={pc} label={t('voice.settings.wakeWord')} value={!!data.wake_word} disabled={saving} onValueChange={(wake_word) => save({ wake_word })} testID="voice-wake-word" />
                                <Switch locked={pc} label={t('voice.settings.chime')} value={!!data.chime} disabled={saving} onValueChange={(chime) => save({ chime })} testID="voice-chime" />
                            </Stack>
                        </Card>
                    </Group>
                    {update.error && isPcRefusal(update.error) ? <PcOnlyNotice testID="voice-pc-only" /> : null}
                    {failure ? <Presence show kind="height"><Notice tone="danger" message={failure.text} detail={failure.detail} testID="voice-save-error" /></Presence> : null}
                </>
            )}
        </Stack>
    );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <Stack gap="md">
            <Text role="title" weight="semibold" accessibilityRole="header">
                {title}
            </Text>
            {children}
        </Stack>
    );
}
