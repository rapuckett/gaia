// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepTogether } from '@webui/i18n/registry';

import { useSpeech } from '@/features/voice/speech';
import { speechMessage } from '@/features/voice/speechMessage';
import type { GaiaSpeech, SpeechLanguage } from '@/features/voice/speechTypes';
import { usePhoneLanguages, useRecognitionLanguage } from '@/features/voice/usePhoneSpeech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { plainFailure, useT } from '@/i18n/useT';
import { Card, ChoiceList, Notice, Row, Spinner, Stack, Text, FirstLine } from '@/ui';

/** Settings › Voice › Speech recognition: the languages this phone recognizes on its own, and which one to use. Nothing here reaches the PC. */
export function SpeechRecognition() {
    const t = useT();
    const { speech } = useSpeech();
    return (
        <Stack gap="md">
            <Text role="body" tone="secondary">
                {t('mobileApp.voice.recognition.lede')}
            </Text>
            {speech ? <Languages speech={speech} /> : <Notice tone="info" role="status" message={t('mobileApp.voice.noModule')} testID="voice-no-module" />}
        </Stack>
    );
}

function Languages({ speech }: { speech: GaiaSpeech }) {
    const t = useT();
    const { os } = useSpeech();
    const languages = usePhoneLanguages(speech);
    const chosen = useRecognitionLanguage(languages.data);
    const setLanguage = useVoicePrefs((s) => s.setLanguage);

    if (languages.error) {
        const failure = plainFailure(t, 'mobileApp.voice.languagesFailed', {}, languages.error, 'reason');
        return <Notice tone="danger" message={failure.text} detail={failure.detail} testID="voice-languages-error" />;
    }
    if (!languages.data) {
        return (
            <Row align="start" gap="sm">
                <FirstLine>
                    <Spinner size="sm" />
                </FirstLine>
                <Text role="body" tone="secondary">
                    {t('settings.loading')}
                </Text>
            </Row>
        );
    }
    if (languages.data.length === 0) {
        return <Notice tone="warning" message={t('mobileApp.voice.noLanguages')} testID="voice-no-languages" />;
    }
    const current = languages.data.find((l) => l.tag === chosen);
    const fix = current ? speechMessage(current.recognition, 'voiceMode', os) : null;
    return (
        <Card>
            <Stack gap="sm">
                <Text role="label" weight="medium" tone="secondary" accessibilityRole="header">
                    {t('mobileApp.voice.language')}
                </Text>
                <ChoiceList
                    accessibilityLabel={t('mobileApp.voice.language')}
                    value={chosen ?? undefined}
                    options={languages.data.map((l) => ({ value: l.tag, label: l.name, accessory: <Status language={l} /> }))}
                    onChange={setLanguage}
                    testID="voice-language"
                />
                {fix && current ? (
                    <Text role="label" tone="warning" testID="voice-language-fix">
                        {t(fix.body, fix.language ? { language: keepTogether(current.name) } : undefined)}
                    </Text>
                ) : null}
            </Stack>
        </Card>
    );
}

/** On this phone, or Not set up on this phone: in words, not color alone. */
function Status({ language }: { language: SpeechLanguage }) {
    const t = useT();
    const { recognition } = language;
    if (!recognition.ok && recognition.reason !== 'language_not_on_device') return null;
    return (
        <Text role="label" tone={recognition.ok ? 'success' : 'warning'} testID={`voice-language-${language.tag}-status`}>
            {t(recognition.ok ? 'mobileApp.voice.status.onPhone' : 'mobileApp.voice.status.notSetUp')}
        </Text>
    );
}
