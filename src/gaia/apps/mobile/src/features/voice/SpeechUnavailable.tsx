// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepTogether } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { Button, ErrorState, Icon, LoadingState, Notice, Presence, Row, Screen, Stack, Text } from '@/ui';
import { MicOff } from '@/ui/icons';

import { FieldLine } from '../states/FieldLine';
import { useOpenPhoneSettings } from '../states/useOpenPhoneSettings';
import type { SpeechMessage } from './speechMessage';
import { startFailureText } from './voiceFailure';

function useMessageText(message: SpeechMessage, name: string | undefined) {
    const t = useT();
    const params = message.language ? { language: keepTogether(name ?? message.language) } : undefined;
    return { title: t(message.title, params), body: t(message.body, params) };
}

/** Dictation can't start: a warning above the message box, shown on a mic tap. The box keeps its text. */
export function SpeechUnavailableNotice({ message, language, onDismiss }: { message: SpeechMessage; language?: string; onDismiss(): void }) {
    const t = useT();
    const text = useMessageText(message, language);
    const settings = useOpenPhoneSettings();
    return (
        <Presence show kind="height">
            <Notice
                tone="warning"
                title={text.title}
                message={text.body}
                action={message.actions.includes('openSettings') ? { label: t('mobileApp.voice.openSettings'), onPress: settings.open } : undefined}
                onDismiss={onDismiss}
                dismissLabel={t('dictation.dismiss')}
                testID="dictation-unavailable"
            >
                <FieldLine message={settings.failure} />
            </Notice>
        </Presence>
    );
}

/** Voice mode can't hear on this phone: the reason in place of the orb, with the way out. */
export function VoiceUnavailable({ message, language, onVoiceSettings, onClose }: { message: SpeechMessage; language?: string; onVoiceSettings(): void; onClose(): void }) {
    const t = useT();
    const text = useMessageText(message, language);
    const settings = useOpenPhoneSettings();
    return (
        <Screen width="flow" banner={null} scroll>
            <Stack flex={1} gap="lg" padding="xl" align="center" justify="center" width="100%" testID="voice-unavailable">
                <Icon icon={MicOff} size="lg" tone="muted" />
                <Text role="title" weight="semibold" align="center" accessibilityRole="header">
                    {text.title}
                </Text>
                <Text role="body" tone="secondary" align="center">
                    {text.body}
                </Text>
                {message.actions.includes('openSettings') ? (
                    <Button variant="primary" label={t('mobileApp.voice.openSettings')} onPress={settings.open} full testID="voice-unavailable-open-settings" />
                ) : null}
                <FieldLine message={settings.failure} />
                <Row gap="sm" justify="center" wrap>
                    <Button variant="secondary" label={t('mobileApp.voice.voiceSettings')} onPress={onVoiceSettings} shrink={false} testID="voice-unavailable-settings" />
                    <Button variant="secondary" label={t('mobile.close')} onPress={onClose} shrink={false} testID="voice-unavailable-close" />
                </Row>
            </Stack>
        </Screen>
    );
}

/** Voice mode between the tap and the orb: the phone is checking it can hear. */
export function VoiceStarting() {
    const t = useT();
    return (
        <Screen width="flow" banner={null}>
            <LoadingState title={t('mobileApp.voice.starting')} />
        </Screen>
    );
}

/** Voice mode couldn't start: why, with Try again where it can help, and Close. */
export function VoiceStartFailed({ error, onRetry, onClose }: { error: unknown; onRetry(): void; onClose(): void }) {
    const t = useT();
    const text = startFailureText(error, 'voiceMode');
    return (
        <Screen width="flow" banner={null} scroll testID="voice-start-failed">
            <ErrorState
                title={t(text.title)}
                message={t(text.body)}
                detail={text.detail}
                onRetry={text.retry ? onRetry : undefined}
                action={{ label: t('mobile.close'), onPress: onClose }}
            />
        </Screen>
    );
}
