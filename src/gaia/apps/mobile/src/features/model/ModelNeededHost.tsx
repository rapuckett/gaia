// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';

import { formatSize } from '@webui/components/setup/format';
import { isolate } from '@webui/i18n/registry';

import type { ModelNeed } from '@/api/client.types';
import { DOWNLOAD_MISS_LIMIT, DOWNLOAD_NO_ROW_LIMIT, DOWNLOAD_POLL_MS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { requireClient, useGaiaClient } from '@/data';
import { refusalTone } from '@/features/demo/refusal';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useModelNeededStore } from '@/state/modelNeeded';
import { Button, Notice, ProgressLine, Row, Sheet, Spinner, Stack, Text, FirstLine } from '@/ui';

import { needLine } from './modelStatusText';

/**
 * The prompt for a job whose model isn't on the PC: names the model, its size and source, and downloads it
 * on the PC. The message that needed it waits on the answer. Mount once, inside the providers.
 */
export function ModelNeededHost({ initial }: { initial?: NeedPromptInitial } = {}) {
    const need = useModelNeededStore((s) => s.need);
    // A new prompt remounts, so a download and its errors never carry over from the last one.
    return need ? <NeedPrompt key={`${need.job}:${need.model?.id ?? need.off}`} need={need} initial={initial} /> : null;
}

/** Dev gallery only: a prompt that opens mid-download or after a failure. */
export interface NeedPromptInitial {
    downloading?: boolean;
    percent?: number | null;
    /** Opens after a download stopped, with the message the PC's own failure shows. */
    failed?: boolean;
}

/** The prompt itself; the dev gallery mounts it directly so the app's own host stays empty. */
export function NeedPrompt({ need, initial }: { need: ModelNeed; initial?: NeedPromptInitial }) {
    const t = useT();
    const client = useGaiaClient();
    const settle = useModelNeededStore((s) => s.settle);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);
    const noRow = useRef(0);
    const misses = useRef(0);
    // A closed or replaced prompt must not be answered by its download.
    const live = useRef(true);
    const [percent, setPercent] = useState<number | null>(initial?.percent ?? null);
    const [downloading, setDownloading] = useState(initial?.downloading ?? false);
    const [error, setError] = useState<{ text: string; detail?: string; tone?: 'info' | 'danger' } | null>(initial?.failed ? { text: t('modelNeeded.failed') } : null);
    const [serverShort, setServerShort] = useState(false);

    const stop = useCallback(() => {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
    }, []);

    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
            stop();
        };
    }, [stop]);

    const close = () => {
        stop();
        if (downloading && need.model && client) {
            client
                .cancelSetup(need.model.id)
                // tap-feedback: Close dismisses the sheet; nothing is left on screen to update.
                .catch((err) => console.warn('[ModelNeededHost] could not cancel the download', err));
        }
        settle(false);
    };

    const download = async (acknowledgeLowDisk: boolean) => {
        if (!need.model) return;
        const id = need.model.id;
        const c = requireClient(client);
        setError(null);
        setDownloading(true);
        noRow.current = 0;
        misses.current = 0;
        try {
            await c.downloadSetupModel(id, acknowledgeLowDisk);
        } catch (err) {
            if (!live.current) return;
            setDownloading(false);
            setError({ ...describeHttpFailure(err, t), tone: refusalTone(err) });
            if (err instanceof GaiaApiError && err.status === 409) setServerShort(true);
            return;
        }
        if (!live.current) {
            // tap-feedback: the sheet is already closed; nothing is left on screen to update.
            c.cancelSetup(id).catch((err) => console.warn('[ModelNeededHost] could not cancel the download', err));
            return;
        }
        stop();
        timer.current = setInterval(() => {
            c.getSetupStatus()
                .then((status) => {
                    if (!live.current) return stop();
                    misses.current = 0;
                    const row = status.models?.find((m) => m.id === id);
                    if (!row) {
                        if (++noRow.current < DOWNLOAD_NO_ROW_LIMIT) return;
                        stop();
                        setDownloading(false);
                        setError({ text: t('modelNeeded.failed') });
                        return;
                    }
                    if (row.bytes_total > 0) setPercent(Math.floor((row.bytes_done * 100) / row.bytes_total));
                    if (row.state === 'ready' || row.state === 'verifying') {
                        stop();
                        settle(true);
                    } else if (row.state === 'failed' || row.state === 'cancelled') {
                        stop();
                        setDownloading(false);
                        setError({ text: t('modelNeeded.failed'), detail: row.error ?? undefined });
                    }
                })
                .catch((err) => {
                    if (!live.current) return stop();
                    // One unanswered read isn't a lost download: it keeps going on the PC.
                    if (++misses.current < DOWNLOAD_MISS_LIMIT) return;
                    stop();
                    setDownloading(false);
                    setError(describeHttpFailure(err, t));
                });
        }, DOWNLOAD_POLL_MS);
    };

    if (need.off) {
        return (
            <Sheet
                open
                onClose={close}
                title={t(`modelNeeded.off.${need.off}.title`)}
                footer={
                    <Stack gap="sm">
                        <Button full variant="primary" label={t('modelNeeded.off.send')} onPress={() => settle(true)} />
                        <Button full label={t('modelNeeded.notNow')} onPress={close} />
                    </Stack>
                }
            >
                <Text role="body">{t(`modelNeeded.off.${need.off}.body`)}</Text>
            </Sheet>
        );
    }
    if (!need.model) return null;
    const { model, job, disk_free_gb: freeGb } = need;
    // The same rule as setup's: more to download than is free.
    const tooBig = model.size_gb != null && freeGb != null && model.size_gb > freeGb;
    const short = tooBig || serverShort;
    return (
        <Sheet
            open
            onClose={close}
            title={t(`modelNeeded.title.${job}`)}
            footer={
                <Stack gap="sm">
                    <Button
                        full
                        variant="primary"
                        label={
                            short
                                ? t('setup.confirm.downloadAnyway')
                                : error
                                  ? t('setup.tryAgain')
                                  : t('modelNeeded.download')
                        }
                        disabled={downloading}
                        onPress={() => void download(short)}
                    />
                    <Button full label={t('modelNeeded.notNow')} onPress={close} />
                </Stack>
            }
        >
            <Stack gap="md">
                <Text role="body">{needLine(t, model.name, model.size_gb, freeGb)}</Text>
                {model.source ? (
                    <Text role="label" tone="secondary">
                        {`${t('setup.contents.from')} ${isolate(model.source, 'ltr')}`}
                    </Text>
                ) : null}
                <Text role="label" tone="secondary">
                    {t('modelNeeded.waits')}
                </Text>
                {downloading ? (
                    percent != null ? (
                        <ProgressLine value={percent / 100} label={t('modelNeeded.dialog')} />
                    ) : (
                        <Row align="start" gap="sm">
                            <FirstLine role="label">
                                <Spinner />
                            </FirstLine>
                            <Text role="label">{t('modelNeeded.starting')}</Text>
                        </Row>
                    )
                ) : null}
                {tooBig && !downloading ? (
                    <Notice
                        tone="danger"
                        message={t('modelNeeded.lowDisk', {
                            need: formatSize(model.size_gb ?? 0),
                            free: formatSize(freeGb ?? 0),
                            freeUp: formatSize((model.size_gb ?? 0) - (freeGb ?? 0)),
                        })}
                    />
                ) : null}
                {error ? <Notice tone={error.tone ?? 'danger'} message={error.text} detail={error.detail} /> : null}
            </Stack>
        </Sheet>
    );
}
