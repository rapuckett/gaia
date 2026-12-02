// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import { providerName } from '@webui/utils/providerText';

import type { ProviderId } from '@/api/client.types';
import { useActiveModel, useRetryChoices, type RetryModel } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Button, ListRow, Notice, Row, Sheet, Spinner, Stack, Text } from '@/ui';

export interface RetrySheetProps {
    open: boolean;
    onClose: () => void;
    /** The model that answered; it is left out of the list. */
    answeredBy?: string | null;
    onPick: (model: string) => void;
}

/** "Retry with…": pick another model to answer the same question. */
export function RetrySheet({ open, onClose, answeredBy, onPick }: RetrySheetProps) {
    const t = useT();
    const active = useActiveModel().data;
    const cloudName = active?.remote ? active.provider_name ?? null : null;
    const choices = useRetryChoices(open, active?.remote ? active.provider : null);
    const cloudGroups = (choices.data?.cloud ?? [])
        .map(({ provider, models }) => ({ provider, models: models.filter((m) => m.id !== answeredBy) }))
        .filter(({ models }) => models.length > 0);
    const local = choices.data?.local.filter((m) => m.id !== answeredBy) ?? [];
    const [showAll, setShowAll] = useState(false);
    const close = () => {
        setShowAll(false);
        onClose();
    };
    const row = (m: RetryModel, hint: string, providerId: string) => (
        <ListRow
            key={m.id}
            testID={`retry-model-${providerId}-${m.id}`}
            title={isolate(m.name, 'ltr')}
            subtitle={m.sizeGb ? isolate(`${m.sizeGb} GB`, 'ltr') : hint}
            onPress={() => {
                close();
                onPick(m.id);
            }}
        />
    );

    const cloudSection = () =>
        cloudGroups.map(({ provider, models }) => {
            const collapsed = !showAll && models.some((m) => m.rank !== null);
            const visible = collapsed ? models.filter((m) => m.rank !== null) : models;
            const heading = provider.id === active?.provider && cloudName ? t('retry.onProvider', { provider: cloudName }) : providerName(t, { id: provider.id as ProviderId, name: provider.name });
            return (
                <Stack key={provider.id} gap="sm" testID={`retry-group-${provider.id}`}>
                    <Text role="caption" tone="muted">{heading}</Text>
                    {visible.map((m) => row(m, t('retry.cloudHint'), provider.id))}
                    {collapsed && models.some((m) => m.rank === null) ? (
                        <Button size="sm" variant="secondary" label={t('settings.model.showAll')} onPress={() => setShowAll(true)} testID={`retry-show-all-${provider.id}`} />
                    ) : null}
                </Stack>
            );
        });
    const localSection = () => (
        local.length > 0 ? (
            <Stack gap="sm" testID="retry-group-local">
                {cloudName ? <Text role="caption" tone="muted">{t('retry.onThisPc', { provider: cloudName })}</Text> : null}
                {local.map((m) => row(m, t('retry.localHint'), 'local'))}
            </Stack>
        ) : null
    );

    return (
        <Sheet open={open} onClose={close} title={t('retry.head')}>
            <Stack gap="sm">
                {choices.isError ? <Notice tone="danger" message={describeHttpFailure(choices.error, t).text} detail={describeHttpFailure(choices.error, t).detail} /> : null}
                {choices.isPending && !choices.isError ? <Row gap="sm"><Spinner size="sm" /><Text role="body" tone="muted">{t('retry.loading')}</Text></Row> : null}
                {cloudName ? <>{cloudSection()}{localSection()}</> : <>{localSection()}{cloudSection()}</>}
                {choices.data && cloudGroups.length === 0 && local.length === 0 ? <Text role="body" tone="muted">{t('retry.none')}</Text> : null}
            </Stack>
        </Sheet>
    );
}
