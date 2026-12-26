// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { Platform } from 'react-native';

import { useT } from '@/i18n/useT';
import { useVoiceStore } from '@/state/voice';
import { Button, Disclosure, Ltr, Stack, Surface, Text } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { RotateCw, Settings } from '@/ui/icons';

import { voiceErrorText } from './voiceErrors';

export interface VoiceErrorActions {
    retry(): void;
    /** This app's page in the phone's Settings. */
    openSettings(): void;
}

/** Why voice can't go on, in plain words, with the one action that fixes it. */
export function VoiceErrorCard({ actions }: { actions: VoiceErrorActions }) {
    const t = useT();
    const error = useVoiceStore((s) => s.error);
    const [open, setOpen] = useState(false);
    if (!error || error.code === 'speech_unavailable') return null;
    const text = voiceErrorText(error.code, Platform.OS);
    return (
        <Surface tone="card" border radius="lg" padding="md" testID={`voice-error-${error.code}`}>
            <Stack gap="sm" align="stretch">
                <Text role="body" weight="semibold" align="center" maxScale={TITLE_MAX_FONT_SCALE}>
                    {t(text.title)}
                </Text>
                <Text role="ui" tone="secondary" align="center">
                    {t(text.body)}
                </Text>
                {error.detail ? (
                    <Disclosure title={t('failedTurn.details')} open={open} onToggle={() => setOpen((v) => !v)} headerTestID="voice-error-details-toggle">
                        <Text role="caption" tone="muted" selectable testID="voice-error-detail">
                            <Ltr>{error.detail}</Ltr>
                        </Text>
                    </Disclosure>
                ) : null}
                {text.action === 'retry' ? <Button variant="primary" icon={RotateCw} label={t('voice.retry')} onPress={actions.retry} full testID="voice-retry" /> : null}
                {text.action === 'settings' ? (
                    <Button variant="primary" icon={Settings} label={t('mobileApp.localNetwork.openSettings')} onPress={actions.openSettings} full testID="voice-open-settings" />
                ) : null}
            </Stack>
        </Surface>
    );
}
