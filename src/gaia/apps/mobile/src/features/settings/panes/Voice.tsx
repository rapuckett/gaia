// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { LOCALES, localeOptionLabel } from '@webui/i18n/registry';
import { ASR_MODELS, SILENCE_STEPS } from '@webui/utils/voiceSettings.core';

import type { VoiceSettingsUpdate } from '@/api/client.types';
import { useUpdateVoiceSettings, useVoiceSettings } from '@/data';
import { plainFailure, useT } from '@/i18n/useT';
import { Card, Notice, Row, Select, Spinner, Stack, Switch, Text } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import ReadAloud from './ReadAloud';
import { SpeechModels } from './voice/SpeechModels';
import { TurnTaking } from './voice/TurnTaking';

/** Settings › Voice: how replies are read aloud, how GAIA hears you, and how voice mode takes turns. */
export default function Voice() {
    const t = useT();
    const settings = useVoiceSettings();
    const update = useUpdateVoiceSettings();
    const saving = update.isPending;
    const data = settings.data;

    const save = (change: VoiceSettingsUpdate) => update.mutate(change);
    const loadFailure = settings.error ? plainFailure(t, 'voice.settings.loadFailed', {}, settings.error, 'reason') : null;
    const failure = update.error && !isPcRefusal(update.error) ? plainFailure(t, 'voice.settings.saveFailed', {}, update.error, 'reason') : null;

    return (
        <Stack gap="lg" padding="lg">
            <Group title={t('voice.settings.speaking')}>
                <ReadAloud embedded />
            </Group>
            {loadFailure ? (
                <Notice tone="danger" message={loadFailure.text} detail={loadFailure.detail} testID="voice-load-error" />
            ) : !data ? (
                <Row gap="sm">
                    <Spinner size="sm" />
                    <Text role="body" tone="secondary">
                        {t('settings.loading')}
                    </Text>
                </Row>
            ) : (
                <>
                    <Group title={t('voice.settings.listening')}>
                        <Card>
                            <Select
                                label={t('voice.settings.language')}
                                value={data.language ?? ''}
                                options={[
                                    { value: '', label: t.bare('voice.settings.languageFollow') },
                                    ...LOCALES.map(({ meta }) => ({ value: meta.code, label: localeOptionLabel(meta) })),
                                ]}
                                disabled={saving}
                                onChange={(language) => save({ language })}
                                testID="voice-language"
                            />
                        </Card>
                        <Card>
                            <Select
                                label={t('voice.settings.asr')}
                                value={data.asr_model ?? 'auto'}
                                options={(ASR_MODELS.includes(data.asr_model ?? 'auto') ? ASR_MODELS : [...ASR_MODELS, data.asr_model as string]).map((m) => ({
                                    value: m,
                                    label: m === 'auto' ? t.bare('voice.settings.asrAuto') : m,
                                }))}
                                disabled={saving}
                                onChange={(asr_model) => save({ asr_model })}
                                testID="voice-asr"
                            />
                        </Card>
                        <Card>
                            <SpeechModels />
                        </Card>
                    </Group>
                    <Group title={t('voice.settings.voiceMode')}>
                        <Card>
                            <TurnTaking />
                        </Card>
                        <Card>
                            <Select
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
                                <Switch label={t('voice.settings.statusUpdates')} value={!!data.status_updates} disabled={saving} onValueChange={(status_updates) => save({ status_updates })} testID="voice-status-updates" />
                                <Switch label={t('voice.settings.captions')} value={!!data.captions} disabled={saving} onValueChange={(captions) => save({ captions })} testID="voice-captions" />
                                <Switch label={t('voice.settings.wakeWord')} value={!!data.wake_word} disabled={saving} onValueChange={(wake_word) => save({ wake_word })} testID="voice-wake-word" />
                                <Switch label={t('voice.settings.chime')} value={!!data.chime} disabled={saving} onValueChange={(chime) => save({ chime })} testID="voice-chime" />
                            </Stack>
                        </Card>
                    </Group>
                    {update.error && isPcRefusal(update.error) ? <PcOnlyNotice testID="voice-pc-only" /> : null}
                    {failure ? <Notice tone="danger" message={failure.text} detail={failure.detail} testID="voice-save-error" /> : null}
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
