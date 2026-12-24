// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo } from 'react';

import { isolate } from '@webui/i18n/registry';
import { speedChoices } from '@webui/utils/readAloudSettings.core';

import { useSpeechSettings, useUpdateSpeechSettings } from '@/data';
import { ENDPOINTS } from '@/api/constants';
import { isRouteMissingError } from '@/api/routeAccess';
import type { SpeechSettingsUpdate } from '@/api/client.types';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { plainFailure, useT } from '@/i18n/useT';
import { Card, Notice, Select, Stack, Switch } from '@/ui';

import { SettingsAnchor } from '../targets';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Settings › Read aloud: the speed replies are read at, and whether every reply is read; the voice is the phone's own (PhoneVoices), so the PC's voice check doesn't apply. */
export default function ReadAloud({ embedded }: { embedded?: boolean } = {}) {
    const pc = useNeedsPc();
    const padding = embedded ? undefined : 'lg';
    const t = useT();
    const settings = useSpeechSettings();
    const update = useUpdateSpeechSettings();
    const saving = update.isPending;
    const data = settings.data;
    const readError = useReadError(settings.error);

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

    if (readError) {
        // The PC's GAIA predates the speech routes.
        const unsupported = isRouteMissingError(readError, 'GET', ENDPOINTS.speechSettings);
        const failure = unsupported ? null : plainFailure(t, 'readAloud.settings.loadFailed', {}, readError, 'reason');
        return (
            <Stack gap="lg" padding={padding}>
                <Notice tone="danger" message={failure ? failure.text : t('mobileApp.readAloud.unsupported')} detail={failure?.detail} testID="read-aloud-load-error" />
            </Stack>
        );
    }
    if (!data) {
        return (
            <Stack padding={padding}>
                <PcLoading role="body" tone="secondary" quiet={embedded} label={t('settings.loading')} />
            </Stack>
        );
    }

    return (
        <Stack gap="lg" padding={padding}>
            <SettingsAnchor name="speed">
                <Card>
                    <Select locked={pc}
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
                    <Switch locked={pc}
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
