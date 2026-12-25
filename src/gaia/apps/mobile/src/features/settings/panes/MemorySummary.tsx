// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSettings, useSetHistoryCompaction } from '@/data';
import { useReadError } from '@/features/states/WaitsForPc';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Notice, Stack, Switch, Text, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Summarize a long chat's older messages instead of dropping them from the model's view. */
export default function MemorySummary() {
    const pc = useNeedsPc();
    const t = useT();
    const settings = useSettings();
    const save = useSetHistoryCompaction();
    const view = settings.data;
    const readError = useReadError(settings.error);
    const error = save.error ?? readError;
    const failure = error && !isPcRefusal(error) ? describeHttpFailure(error, t) : null;

    return (
        <Stack gap="md">
            <Switch
                label={t('settings.memory.summarize')}
                value={view?.history_compaction ?? false}
                disabled={!view || save.isPending}
                locked={view?.history_compaction_locked ? { reason: t('settings.memory.summarizeLocked') } : pc}
                onValueChange={(on) => save.mutate(on)}
                testID="memory-summarize"
            />
            <Text role="label" tone="muted">{t('settings.memory.summarizeHint')}</Text>
            {view?.history_compaction_locked ? (
                <Text role="label" tone="muted" testID="memory-summarize-locked">{t('settings.memory.summarizeLocked')}</Text>
            ) : null}
            {isPcRefusal(error) ? <PcOnlyNotice testID="memory-summarize-pc-only" /> : null}
            {failure ? <Presence show kind="height"><Notice tone="danger" message={failure.text} detail={failure.detail} testID="memory-summarize-error" /></Presence> : null}
        </Stack>
    );
}
