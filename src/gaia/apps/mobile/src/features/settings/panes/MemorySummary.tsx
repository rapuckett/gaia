// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSettings, useSetHistoryCompaction } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Notice, Stack, Switch, Text } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';

/** Summarize a long chat's older messages instead of dropping them from the model's view. */
export default function MemorySummary() {
    const t = useT();
    const settings = useSettings();
    const save = useSetHistoryCompaction();
    const view = settings.data;
    const error = save.error ?? settings.error;
    const failure = error && !isPcRefusal(error) ? describeHttpFailure(error, t) : null;

    return (
        <Stack gap="md">
            <Switch
                label={t('settings.memory.summarize')}
                value={view?.history_compaction ?? false}
                disabled={!view || view.history_compaction_locked || save.isPending}
                onValueChange={(on) => save.mutate(on)}
                testID="memory-summarize"
            />
            <Text role="label" tone="muted">{t('settings.memory.summarizeHint')}</Text>
            {view?.history_compaction_light ? (
                <Text role="label" tone="muted" testID="memory-summarize-light">{t('settings.memory.summarizeLight')}</Text>
            ) : null}
            {view?.history_compaction_locked ? (
                <Text role="label" tone="muted" testID="memory-summarize-locked">{t('settings.memory.summarizeLocked')}</Text>
            ) : null}
            {isPcRefusal(error) ? <PcOnlyNotice testID="memory-summarize-pc-only" /> : null}
            {failure ? <Notice tone="danger" message={failure.text} detail={failure.detail} testID="memory-summarize-error" /> : null}
        </Stack>
    );
}
