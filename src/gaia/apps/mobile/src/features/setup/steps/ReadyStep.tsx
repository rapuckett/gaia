// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatSize, ltrIn } from '@webui/components/setup/format';
import { cardText } from '@webui/components/startCardText';
import { isolate } from '@webui/i18n/registry';
import type { StartCard } from '@webui/types';
import { router } from 'expo-router';
import { ArrowUpRight } from 'lucide-react-native';
import { useState } from 'react';

import { useAgentLineup, useGpuMemory, useIsFastAgent, useSelectModel, useStartScreen } from '@/data';
import { shortModelName } from '@/features/new-chat/warmUp';
import { describeHttpFailure, useLocaleCode, useT } from '@/i18n/useT';
import { Button, Card, Icon, Notice, Row, Stack, Text, Presence, Swap } from '@/ui';

import { READY_HEAD } from '../heads';
import { SetupFooter } from '../SetupFooter';
import { StepHead } from '../SetupHead';
import type { SetupStepContext } from '../SetupScreen';
import { readyView, starterCards, summaryRows, type SummaryRow } from './readyView';

/** One summary line's label and what it says; `name` marks plain model names, which keep their own direction. */
function summaryText(row: SummaryRow, t: ReturnType<typeof useT>, locale: string, fastAgent: boolean, oneAgent: boolean): { label: string; value: string; warn?: boolean; name?: boolean } {
    const gb = (n: number) => ltrIn(locale, formatSize(n));
    switch (row.kind) {
        case 'chat':
            return { label: t('setup.ready.chat'), value: row.npu ? `${row.model} (${t('setup.models.npu')})` : row.model, name: !row.npu };
        case 'vision':
            return { label: t('setup.ready.vision'), value: row.downloaded ? row.model : t('setup.ready.visionOff', { name: row.model }), name: row.downloaded };
        case 'documents': {
            const note = oneAgent ? t('setup.ready.documentsSearchNote') : fastAgent ? t('setup.ready.documentsWordsNote') : null;
            return { label: t('setup.ready.documents'), value: note ? `${isolate(row.model, 'ltr')} · ${note}` : row.model, name: !note };
        }
        case 'notInstalled':
            return { label: t('setup.ready.notInstalled'), value: row.models.join(', '), name: true };
        case 'gpuRestart':
            return {
                label: t('setup.ready.gpu'),
                value: row.gb == null ? t('gpu.pending.restartAny') : t('gpu.pending.restart', { gb: gb(row.gb) }),
                warn: true,
            };
        case 'gpuNow':
            return { label: t('setup.ready.gpu'), value: row.gb == null ? t('setup.ready.gpuChanged') : t('setup.ready.gpuNow', { gb: gb(row.gb) }) };
    }
}

/** The last step: what answers, what to know about, and tasks to start with. Done opens the app. */
export function ReadyStep({ ctx }: { ctx: SetupStepContext }) {
    const t = useT();
    const locale = useLocaleCode();
    const select = useSelectModel();
    const gpu = useGpuMemory().data;
    const fast = useIsFastAgent();
    const oneAgent = useAgentLineup() === 'one';
    const [error, setError] = useState<{ text: string; detail?: string } | null>(null);
    const view = readyView(ctx.run, ctx.plan);
    const names = new Map((ctx.plan?.catalog ?? []).map((e) => [e.id, e.name]));
    const startCards = useStartScreen().data?.cards;
    // Mail tools need a model whose catalog entry reads mail; on an older PC, Fast and light has none.
    const noMail = fast || (!view.cloud && ctx.plan?.catalog?.find((e) => e.id === view.answering)?.reads_mail === false);
    const cards = starterCards(startCards, ctx.again, noMail);
    const model = view.answering ? (view.cloud ? shortModelName(view.answering) : names.get(view.answering) ?? shortModelName(view.answering)) : null;

    // Chat opens on the model setup set up and tested, not an older pick; a cloud setup keeps its model.
    const finish = async (first?: StartCard) => {
        setError(null);
        try {
            if (!view.cloud && view.answering) await select.mutateAsync(view.answering);
        } catch (err) {
            setError(describeHttpFailure(err, t));
            return;
        }
        ctx.finish();
        if (first) router.replace({ pathname: '/new', params: { prompt: first.prompt, promptId: `start:${first.skill}` } });
    };

    return (
        <Stack gap="md">
            <StepHead head={READY_HEAD} />
            {model ? (
                <Text accessibilityRole="summary">
                    {t(view.cloud ? 'setup.ready.answersCloud' : 'setup.ready.answersLocal', { model })}
                </Text>
            ) : null}
            {cards.length > 0 ? (
                <Stack gap="sm">
                    <Text weight="semibold" accessibilityRole="header">{t('setup.ready.first')}</Text>
                    {cards.map((card) => {
                        const { title, note } = cardText(card, t);
                        return (
                            <Card key={card.skill} onPress={() => void finish(card)} accessibilityLabel={`${title}. ${note}`}>
                                <Stack gap="xs">
                                    <Row gap="xs" align="center" justify="between">
                                        <Text weight="semibold">{title}</Text>
                                        <Icon icon={ArrowUpRight} size="sm" fixed />
                                    </Row>
                                    <Text role="caption" tone="secondary">{note}</Text>
                                </Stack>
                            </Card>
                        );
                    })}
                </Stack>
            ) : null}
            {!view.cloud ? (
                <Stack gap="md">
                    {summaryRows(ctx.plan, view.answering, gpu).map((row) => {
                        const { label, value, warn, name } = summaryText(row, t, locale, fast, oneAgent);
                        return (
                            <Stack key={row.kind} gap="xs">
                                <Text role="label" tone="secondary">{label}</Text>
                                <Swap keyed={value}>
                                    <Text tone={warn ? 'warning' : 'primary'} dir={name ? 'ltr' : 'auto'} testID={`ready-row-${row.kind}`}>{value}</Text>
                                </Swap>
                            </Stack>
                        );
                    })}
                </Stack>
            ) : null}
            {error ? <Presence show kind="height"><Notice tone="danger" message={error.text} detail={error.detail} /></Presence> : null}
            {view.failedJobs.map((job) => (
                <Notice key={job} tone="warning" message={t('setup.ready.extraFailed', { job: t(`setup.test.job.${job}`) })} />
            ))}
            {view.stillFetching.length > 0 ? (
                <Text role="caption" tone="secondary" accessibilityRole="summary" testID="ready-extra-downloading">
                    {t('setup.ready.extraDownloading', { names: view.stillFetching.join(', ') })}
                </Text>
            ) : null}
            {view.localMissing ? <Text role="caption" tone="secondary" testID="ready-local-missing">{t('setup.ready.localMissing')}</Text> : null}
            {view.notDownloaded.length > 0 ? (
                <Presence show kind="height"><Notice tone="warning" message={t('setup.ready.extraNotFetched', { names: view.notDownloaded.join(', ') })} /></Presence>
            ) : null}
            <SetupFooter>
                <Button label={t('setup.ready.start')} variant="primary" full busy={select.isPending} onPress={() => void finish()} />
            </SetupFooter>
        </Stack>
    );
}
