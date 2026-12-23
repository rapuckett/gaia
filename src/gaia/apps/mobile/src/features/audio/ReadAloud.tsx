// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepTogether } from '@webui/i18n/registry';

import { useSpeechSettings } from '@/data';
import { useSpeech } from '@/features/voice/speech';
import { languageName, speechMessage } from '@/features/voice/speechMessage';
import type { SpeechUnavailable } from '@/features/voice/speechTypes';
import { usePhoneLanguages } from '@/features/voice/usePhoneSpeech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { describeError, technicalDetail, useLocaleCode, useT } from '@/i18n/useT';
import { GaiaError } from '@/api/errors';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Disclosure, IconButton, Ltr, Notice, ProgressRing, Text } from '@/ui';
import { Square, Volume2 } from '@/ui/icons';

import { useReadAloudStore, type ReadAloudVoice } from './readAloudStore';

export interface ReadAloudControl {
    /** This reply is the one being read, or queued to read. */
    active: boolean;
    /** Queued on the phone's voice, not yet heard. */
    loading: boolean;
    label: string;
    toggle(): void;
}

/** The voice and speed a reply is read with: Settings › Models › Voice's choices on this phone, at the read-aloud speed. */
export function useReadAloudVoice(): ReadAloudVoice {
    const language = useVoicePrefs((s) => s.language);
    const voiceId = useVoicePrefs((s) => s.voiceId);
    const appLocale = useLocaleCode();
    // The speed is the read-aloud setting, kept on the PC when one is paired; normal without one.
    const speed = useSpeechSettings().data?.speed;
    return { language, voiceId, appLocale, rate: speed ? speed / 100 : 1 };
}

/** Read or stop one reply on the phone's own voice; `messageId` is `<session>:<message>`, as the web keys it. */
export function useReadAloud(messageId: string, content: string): ReadAloudControl {
    const t = useT();
    const { speech } = useSpeech();
    const voice = useReadAloudVoice();
    const active = useReadAloudStore((s) => s.messageId === messageId);
    const status = useReadAloudStore((s) => (s.messageId === messageId ? s.status : null));
    return {
        active,
        loading: status === 'loading',
        label: active ? t('readAloud.stop') : t('readAloud.read'),
        toggle: () => {
            const store = useReadAloudStore.getState();
            if (active) {
                store.stop();
                return;
            }
            if (!speech) throw new Error("This build of the GAIA app can't read aloud on the phone.");
            void store.read(speech, messageId, content, voice);
        },
    };
}

/** The speaker button; while the speech is being made a ring circles the Stop square, which still works, so the row never shifts. */
export function ReadAloudButton({ control, testID }: { control: ReadAloudControl; testID?: string }) {
    const t = useT();
    return (
        <View aria-busy={control.loading}>
            <IconButton
                icon={control.active ? Square : Volume2}
                label={control.label}
                size="sm"
                variant={control.active ? 'filled' : 'ghost'}
                onPress={control.toggle}
                testID={testID}
            />
            {control.loading ? (
                <View pointerEvents="none" testID="read-aloud-ring" style={StyleSheet.absoluteFill}>
                    <ProgressRing size={36} accessibilityLabel={t('readAloud.preparing')} />
                </View>
            ) : null}
        </View>
    );
}

/** The phone's own words for what failed, folded away under "Details" until asked for. */
function ErrorDetails({ text }: { text: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Disclosure title={t('failedTurn.details')} open={open} onToggle={() => setOpen((v) => !v)} headerTestID="read-aloud-details-toggle">
            <Text role="caption" tone="muted" selectable testID="read-aloud-details-text">
                <Ltr>{text}</Ltr>
            </Text>
        </Disclosure>
    );
}

/** Why reading this reply aloud stopped, until dismissed. */
export function ReadAloudErrorNotice({ messageId }: { messageId: string }) {
    const t = useT();
    const error = useReadAloudStore((s) => (s.error?.messageId === messageId ? s.error : null));
    const clear = useReadAloudStore((s) => s.clearError);
    if (!error) return null;
    const dismissLabel = t('mobileApp.readAloud.dismissError');
    if (error.kind === 'phone') return <PhoneCantSpeak cause={error.cause} onDismiss={clear} />;
    const detail = error.kind === 'other' ? (error.cause instanceof GaiaError ? describeError(error.cause, t) : technicalDetail(error.cause)) : undefined;
    return (
        <Notice tone="danger" title={t(`readAloud.error.${error.kind}`)} onDismiss={clear} dismissLabel={dismissLabel}>
            {detail ? <ErrorDetails text={detail} /> : null}
        </Notice>
    );
}

/** The phone has no offline voice for the language (or can't speak for another reason): the fix, in Settings › Models › Voice's words. */
function PhoneCantSpeak({ cause, onDismiss }: { cause: SpeechUnavailable; onDismiss(): void }) {
    const t = useT();
    const { speech, os } = useSpeech();
    const languages = usePhoneLanguages(speech);
    const message = speechMessage({ ok: false, ...cause }, 'voiceMode', os);
    if (!message) return null;
    const params = message.language ? { language: keepTogether(languageName(message.language, languages.data)) } : undefined;
    return (
        <Notice
            tone="danger"
            title={t('readAloud.error.other')}
            message={t(message.body, params)}
            onDismiss={onDismiss}
            dismissLabel={t('mobileApp.readAloud.dismissError')}
            testID="read-aloud-phone-error"
        />
    );
}
