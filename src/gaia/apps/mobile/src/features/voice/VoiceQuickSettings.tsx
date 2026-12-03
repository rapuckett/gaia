// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import { speedChoices } from '@webui/utils/readAloudSettings.core';

import { useSpeechSettings, useUpdateSpeechSettings } from '@/data';
import { useT } from '@/i18n/useT';
import { useVoiceStore } from '@/state/voice';
import { Select, Sheet, Slider, Stack, Switch, Text } from '@/ui';

import { TurnTaking } from '../settings/panes/voice/TurnTaking';

export interface VoiceQuickActions {
    setVolume(volume: number): void;
    setChime(on: boolean): void;
    setWakeWord(on: boolean): void;
}

/** Volume, speed and turn-taking, changed without leaving voice mode; the PC's popover, as a Sheet. */
export function VoiceQuickSettings({ open, onClose, actions }: { open: boolean; onClose: () => void; actions: VoiceQuickActions }) {
    const t = useT();
    const status = useVoiceStore((s) => s.status);
    const pushToTalk = useVoiceStore((s) => s.pushToTalk);
    const [volume, setVolume] = useState<number | null>(null);
    const speech = useSpeechSettings();
    const updateSpeech = useUpdateSpeechSettings();
    const speeds = useMemo(
        () =>
            speech.data
                ? speedChoices(speech.data.speed).map((s) => ({
                      value: String(s),
                      label: s === 100 ? t.bare('readAloud.settings.normalSpeed') : isolate(`${(s / 100).toLocaleString(t.locale)}×`, 'ltr'),
                  }))
                : [],
        [speech.data, t],
    );
    const shownVolume = volume ?? status?.volume ?? 100;
    return (
        <Sheet open={open} onClose={onClose} title={t('voice.quick.open')}>
            <Stack gap="lg">
                <Slider
                    label={t('voice.quick.volume')}
                    value={shownVolume}
                    min={0}
                    max={100}
                    step={5}
                    formatValue={(v) => isolate(`${v}%`, 'ltr')}
                    onChange={setVolume}
                    onChangeEnd={(v) => actions.setVolume(v / 100)}
                    testID="voice-quick-volume"
                />
                {speech.data ? (
                    <Select
                        label={t('voice.quick.speed')}
                        value={String(speech.data.speed)}
                        options={speeds}
                        disabled={updateSpeech.isPending}
                        onChange={(speed) => updateSpeech.mutate({ speed: Number(speed) })}
                        testID="voice-quick-speed"
                    />
                ) : null}
                <TurnTaking />
                {!pushToTalk ? (
                    <Switch
                        label={t('voice.settings.wakeWord')}
                        value={status?.wake_word !== false}
                        onValueChange={actions.setWakeWord}
                        testID="voice-quick-wake-word"
                    />
                ) : null}
                <Switch label={t('voice.settings.chime')} value={status?.chime !== false} onValueChange={actions.setChime} testID="voice-quick-chime" />
                <Text role="label" tone="muted">
                    {t('mobileApp.voice.quick.note')}
                </Text>
            </Stack>
        </Sheet>
    );
}
