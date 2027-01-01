// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatBytes, ltrIn } from '@webui/components/setup/format';
import { isolate, keepTogether } from '@webui/i18n/registry';

import type { AgentDownload } from '@/api/client.types';
import { useHasAgentChoice } from '@/data';
import { downloadRefusal, agentName } from '@/features/settings/panes/model/agentText';
import { technicalDetail, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { Button, Icon, Ltr, ProgressLine, Row, Spinner, Stack, Text } from '@/ui';
import { Check, CircleAlert, RotateCw } from '@/ui/icons';

import { Details } from './DownloadRows';

export interface AgentDownloadRowProps {
    job: AgentDownload;
    name: string;
    onRetry: () => void;
    /** What happens meanwhile, said under the failure. */
    failedNote?: string;
    /** The PC restarted and dropped the download. */
    interrupted?: boolean;
    /** The start or read that failed, for Details when the PC sent no error of its own. */
    failure?: unknown;
    busy?: boolean;
    /** The host's own Details carries `agentDownloadDetail`, so the row has none. */
    detailsElsewhere?: boolean;
    /** Says what Retry does where the host has a Try again of its own. */
    retryLabel?: string;
}

/** What the PC said about a failed download: its error, else the failed start or read. A refusal with its own words has none. */
export function agentDownloadDetail(job: AgentDownload, failure: unknown, choice: boolean): string | null {
    return job.error ?? (failure && !downloadRefusal(failure, choice) ? technicalDetail(failure) : null);
}

/** The gaiacpp download in the model rows' look: name, state, a bar, bytes done of total, and Retry once it failed. */
export function AgentDownloadRow({ job, name: id, onRetry, failedNote, interrupted = false, failure, busy = false, detailsElsewhere = false, retryLabel }: AgentDownloadRowProps) {
    const t = useT();
    const pc = useNeedsPc();
    const known = id === 'gaiacpp' || id === 'gaiapy';
    // The screen showing this row has the listing already; an unread one gets the plain name.
    const choice = useHasAgentChoice(false);
    const named = agentName(id, choice || !known);
    const name = !known ? id : t(choice ? `setup.agent.${id}` : 'mobileApp.agent.name');
    const total = job.bytes_total ?? 0;
    const pct = job.state === 'done' ? 100 : total > 0 ? Math.min(100, (job.bytes_done / total) * 100) : 0;
    const failed = job.state === 'failed';
    const state = t(job.state === 'done' ? 'setup.state.ready' : failed ? 'setup.state.failed' : 'setup.state.downloading');
    const sizes = total > 0
        ? t.compose((say, code) => say('setup.progress.of', { done: ltrIn(code, formatBytes(job.bytes_done)), total: ltrIn(code, formatBytes(total)) }))
        : formatBytes(job.bytes_done);
    const refusal = failure ? downloadRefusal(failure, choice || !known) : undefined;
    const details = detailsElsewhere ? null : agentDownloadDetail(job, failure, choice || !known);
    const mark = job.state === 'done' ? <Icon icon={Check} size="sm" tone="success" />
        : failed ? <Icon icon={CircleAlert} size="sm" tone="danger" />
        : <Spinner />;
    return (
        <Stack gap="xs" testID="agent-download-row">
            <Row gap="sm" align="center">
                {mark}
                <Stack flex={1}>
                    <Text weight="medium" dir={known ? undefined : 'ltr'} numberOfLines={1} ellipsize="tail">{keepTogether(name)}</Text>
                </Stack>
            </Row>
            <Row gap="sm" align="center">
                <Text role="caption" tone={failed ? 'danger' : 'secondary'}>{state}</Text>
                {job.state === 'downloading' ? <Ltr>{`${Math.floor(pct)}%`}</Ltr> : null}
            </Row>
            <ProgressLine value={pct / 100} accessibilityLabel={t('setup.progress.rowLabel', { name, state })} />
            {job.state === 'downloading' ? <Text role="caption" tone="secondary">{total > 0 ? sizes : isolate(sizes, 'ltr')}</Text> : null}
            {failed ? (
                <Stack gap="xs">
                    <Text tone="danger" accessibilityRole="alert">{t('setup.agent.downloadFailed', { name: named })}</Text>
                    {refusal ? <Text role="caption" tone="secondary">{t(refusal, { name: named })}</Text> : null}
                    {interrupted ? <Text role="caption" tone="secondary">{t('setup.agent.downloadInterrupted')}</Text> : null}
                    {failedNote ? <Text role="caption" tone="secondary">{failedNote}</Text> : null}
                    {details ? <Details text={details} /> : null}
                    <Row gap="sm">
                        <Button locked={pc} label={retryLabel ?? t('setup.progress.retry')} icon={RotateCw} variant="primary" size="sm" disabled={busy} onPress={onRetry} testID="agent-download-retry" />
                    </Row>
                </Stack>
            ) : null}
        </Stack>
    );
}
