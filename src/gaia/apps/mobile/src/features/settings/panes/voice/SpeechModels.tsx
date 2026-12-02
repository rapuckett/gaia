// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { VoiceModel } from '@/api/client.types';
import { useDownloadVoiceModel, useVoiceStatus } from '@/data';
import { plainFailure, useT } from '@/i18n/useT';
import { Button, Icon, Notice, Row, Spinner, Stack, Text } from '@/ui';
import { Check, Download } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';

/** The speech models voice needs, each downloaded or with a Download button; the PC downloads them. */
export function SpeechModels() {
    const t = useT();
    const status = useVoiceStatus(t.locale);
    const download = useDownloadVoiceModel();
    const models = status.data?.models ?? [];

    const statusFailure = status.error ? plainFailure(t, 'voice.settings.statusFailed', {}, status.error, 'reason') : null;
    const downloadFailure = download.error && !isPcRefusal(download.error) ? plainFailure(t, 'voice.downloadFailed', {}, download.error, 'reason') : null;
    const busy = download.isPending ? download.variables : null;

    return (
        <Stack gap="md">
            <Text role="label" weight="medium" tone="secondary" accessibilityRole="header">
                {t('voice.settings.models')}
            </Text>
            {statusFailure ? <Notice tone="danger" message={statusFailure.text} detail={statusFailure.detail} testID="voice-models-error" /> : null}
            {status.isPending ? <Spinner size="sm" accessibilityLabel={t('settings.loading')} /> : null}
            {models.map((m) => (
                <ModelRow key={m.id} model={m} busy={busy === m.id} locked={busy !== null} onDownload={() => download.mutate(m.id)} />
            ))}
            {download.error && isPcRefusal(download.error) ? <PcOnlyNotice testID="voice-models-pc-only" /> : null}
            {downloadFailure ? <Notice tone="danger" message={downloadFailure.text} detail={downloadFailure.detail} testID="voice-download-error" /> : null}
        </Stack>
    );
}

function ModelRow({ model, busy, locked, onDownload }: { model: VoiceModel; busy: boolean; locked: boolean; onDownload: () => void }) {
    const t = useT();
    const purpose = t(model.purpose === 'tts' ? 'voice.model.tts' : 'voice.model.transcription');
    return (
        <Row gap="md" align="center" justify="between">
            <Stack gap="xs" flex={1}>
                <Text role="body">{purpose}</Text>
                <Text role="label" tone="muted" dir="ltr" align="ltr" mono>
                    {model.id}
                </Text>
                {model.size_gb != null ? (
                    <Text role="label" tone="muted" dir="ltr" align="ltr">
                        {`${model.size_gb} GB`}
                    </Text>
                ) : null}
            </Stack>
            {model.downloaded ? (
                <Row gap="xs" align="center">
                    <Icon icon={Check} size="sm" tone="success" />
                    <Text role="label" tone="secondary" testID={`voice-model-${model.id}-downloaded`}>
                        {t('voice.settings.downloaded')}
                    </Text>
                </Row>
            ) : (
                <Button
                    variant="secondary"
                    size="sm"
                    icon={Download}
                    busy={busy}
                    disabled={locked}
                    label={busy ? t.bare('voice.downloading') : t.bare('voice.download')}
                    accessibilityLabel={`${t('voice.download')}: ${purpose}`}
                    onPress={onDownload}
                    testID={`voice-model-${model.id}-download`}
                />
            )}
        </Row>
    );
}
