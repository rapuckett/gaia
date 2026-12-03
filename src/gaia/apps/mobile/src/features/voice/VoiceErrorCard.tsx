// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import { describeHttpFailure, useT } from '@/i18n/useT';
import { useVoiceStore } from '@/state/voice';
import { Button, Notice, Row, Stack, Surface, Text } from '@/ui';
import { Cpu, Download, RotateCw, Settings } from '@/ui/icons';

import { voiceErrorText } from './voiceErrors';

export interface VoiceErrorActions {
    retry(): void;
    downloadModel(model: string): void;
    /** This app's page in the phone's Settings. */
    openSettings(): void;
    /** How to pair. */
    pair(): void;
    /** Run chat on the PC's local model: no consent step, since nothing leaves the PC. Then try again. */
    useLocal(): void;
}

export interface LocalSwitch {
    busy: boolean;
    error: Error | null;
}

/** Why voice can't go on, in plain words, with the one action that fixes it. */
export function VoiceErrorCard({ actions, localSwitch }: { actions: VoiceErrorActions; localSwitch?: LocalSwitch }) {
    const t = useT();
    const error = useVoiceStore((s) => s.error);
    const status = useVoiceStore((s) => s.status);
    const downloading = useVoiceStore((s) => s.downloading);
    const downloadError = useVoiceStore((s) => s.downloadError);
    if (!error) return null;
    const text = voiceErrorText(error.code, Platform.OS);
    const localFailure = text.action === 'local' && localSwitch?.error ? describeHttpFailure(localSwitch.error, t) : null;
    const missing = error.code === 'model_missing' ? (status?.models ?? []).filter((m) => !m.downloaded) : [];
    return (
        <Surface tone="card" border radius="lg" padding="md" testID={`voice-error-${error.code}`}>
            <Stack gap="sm" align="stretch">
                <Text role="body" weight="semibold" align="center">
                    {t(text.title)}
                </Text>
                <Text role="ui" tone="secondary" align="center">
                    {t(text.body)}
                </Text>
                {error.code === 'settings_invalid' && error.detail ? (
                    <Text role="caption" tone="muted" mono dir="ltr" align="center" testID="voice-error-fields">
                        {error.detail}
                    </Text>
                ) : null}
                {missing.map((m) => (
                    <Surface key={m.id} tone="recessed" radius="md" padding="sm">
                        <Row gap="sm" align="center" justify="between">
                            <Stack flex={1}>
                                <Text role="ui">{t(m.purpose === 'tts' ? 'voice.model.tts' : 'voice.model.transcription')}</Text>
                                <Text role="caption" tone="muted" mono dir="ltr">
                                    {m.id}
                                </Text>
                            </Stack>
                            <Button
                                variant="primary"
                                size="sm"
                                icon={Download}
                                busy={downloading === m.id}
                                disabled={downloading !== null}
                                label={
                                    downloading === m.id
                                        ? t('voice.downloading')
                                        : m.size_gb != null
                                          ? `${t.bare('voice.download')} ${isolate(`${m.size_gb} GB`, 'ltr')}`
                                          : t('voice.download')
                                }
                                accessibilityLabel={t('voice.download')}
                                onPress={() => actions.downloadModel(m.id)}
                                testID={`voice-download-${m.id}`}
                            />
                        </Row>
                    </Surface>
                ))}
                {downloadError ? (
                    <Text role="caption" tone="danger" align="center">
                        {t('voice.downloadFailed', { reason: downloadError })}
                    </Text>
                ) : null}
                {text.action === 'retry' ? <Button variant="primary" icon={RotateCw} label={t('voice.retry')} onPress={actions.retry} full testID="voice-retry" /> : null}
                {text.action === 'settings' ? (
                    <Button variant="primary" icon={Settings} label={t('mobileApp.localNetwork.openSettings')} onPress={actions.openSettings} full testID="voice-open-settings" />
                ) : null}
                {text.action === 'local' ? (
                    <Button variant="primary" icon={Cpu} label={t('runMode.settings.use.local')} busy={localSwitch?.busy} onPress={actions.useLocal} full testID="voice-use-local" />
                ) : null}
                {localFailure ? <Notice tone="danger" message={localFailure.text} detail={localFailure.detail} testID="voice-use-local-error" /> : null}
                {text.action === 'pair' ? <Button variant="primary" label={t('mobileApp.voice.pairPc')} onPress={actions.pair} full testID="voice-pair" /> : null}
            </Stack>
        </Surface>
    );
}
