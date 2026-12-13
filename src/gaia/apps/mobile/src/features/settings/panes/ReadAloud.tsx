// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo } from 'react';

import { isolate } from '@webui/i18n/registry';
import { speedChoices } from '@webui/utils/readAloudSettings.core';

import { useSpeechSettings, useUpdateSpeechSettings } from '@/data';
import { kindOf } from '@/features/audio/readAloudStore';
import type { SpeechSettingsUpdate } from '@/api/client.types';
import { plainFailure, useT } from '@/i18n/useT';
import { Card, Notice, Row, Select, Spinner, Stack, Switch, Text } from '@/ui';

import { SettingsAnchor } from '../targets';

/** Settings › Read aloud: the speed replies are read at, and whether every reply is read; the voice is the phone's own (PhoneVoices). */
export default function ReadAloud({ embedded }: { embedded?: boolean } = {}) {
    const padding = embedded ? undefined : 'lg';
    const t = useT();
    const settings = useSpeechSettings();
    const update = useUpdateSpeechSettings();
    const saving = update.isPending;
    const data = settings.data;

    const speeds = useMemo(
        () =>
            data
                ? speedChoices(data.speed).map((s) => ({
                      value: String(s),
                      label: s === 100 ? t.bare('readAloud.settings.normalSpeed') : isolate(`${(s / 100).toLocaleString(t.locale)}×`, 'ltr'),
                  }))
                : [],
        [data, t],
    );

    const save = (change: SpeechSettingsUpdate) => update.mutate(change);

    if (settings.error) {
        const unsupported = kindOf(settings.error) === 'unsupported';
        const failure = unsupported ? null : plainFailure(t, 'readAloud.settings.loadFailed', {}, settings.error, 'reason');
        return (
            <Stack gap="lg" padding={padding}>
                <Notice tone="danger" message={failure ? failure.text : t('mobileApp.readAloud.unsupported')} detail={failure?.detail} testID="read-aloud-load-error" />
            </Stack>
        );
    }
    if (!data) {
        return (
            <Stack padding={padding}>
                <Row gap="sm">
                    <Spinner size="sm" />
                    <Text role="body" tone="secondary">
                        {t('settings.loading')}
                    </Text>
                </Row>
            </Stack>
        );
    }

    if (data.available === false) {
        return (
            <Stack gap="lg" padding={padding}>
                <Notice tone="info" role="status" message={t('readAloud.settings.unavailable')} testID="read-aloud-unavailable" />
            </Stack>
        );
    }

    return (
        <Stack gap="lg" padding={padding}>
            <SettingsAnchor name="speed">
                <Card>
                    <Select
                        label={t('readAloud.settings.speed')}
                        value={String(data.speed)}
                        options={speeds}
                        disabled={saving}
                        onChange={(speed) => save({ speed: Number(speed) })}
                        testID="read-aloud-speed"
                    />
                </Card>
            </SettingsAnchor>
            <SettingsAnchor name="auto">
                <Card>
                    <Switch
                        label={t('readAloud.settings.auto')}
                        value={data.auto}
                        disabled={saving}
                        onValueChange={(auto) => save({ auto })}
                        testID="read-aloud-auto"
                    />
                </Card>
            </SettingsAnchor>
            {update.error ? <SaveFailed error={update.error} /> : null}
        </Stack>
    );
}

function SaveFailed({ error }: { error: unknown }) {
    const t = useT();
    const { text, detail } = plainFailure(t, 'readAloud.settings.saveFailed', {}, error, 'reason');
    return <Notice tone="danger" message={text} detail={detail} testID="read-aloud-save-error" />;
}
