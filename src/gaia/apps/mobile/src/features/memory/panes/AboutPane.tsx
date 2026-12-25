// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment, useState } from 'react';

import { ABOUT_GROUPS, ABOUT_PAGE_SIZE, oneLineQuote, type AboutYouItem } from '@webui/utils/memoryFormat.core';

import { useAddMemory, useForgetMemory, useLoadGate, useMemoryKnowledge } from '@/data';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { useWaitsForPc } from '@/state/pcReach';
import { plainFailure, plainFailureText, useT } from '@/i18n/useT';
import { Button, Divider, LoadingState, SectionHeader, Stack, Surface, Text, Swap } from '@/ui';

import { AddMemory } from '../about/AddMemory';
import { MemoryRow } from '../about/MemoryRow';
import type { MemoryPaneProps } from '../tabs';
import { useNeedsPc } from '@/features/states/useNeedsPc';

export function AboutPane({ notify, dismissNotice, memoryEnabled, onOpenAdvanced }: MemoryPaneProps) {
    const pc = useNeedsPc();
    const t = useT();
    const [want, setWant] = useState(ABOUT_PAGE_SIZE);
    const [forgetting, setForgetting] = useState<string | null>(null);
    const list = useMemoryKnowledge(want);
    const gate = useLoadGate([list]);
    const gateError = useReadError(gate.phase === 'failed' ? gate.error : null);
    const away = useWaitsForPc();
    const forget = useForgetMemory();
    const restore = useAddMemory();

    const heading = (
        <Text role="body" weight="semibold" accessibilityRole="header">
            {t('mem.about.title')}
        </Text>
    );

    if (memoryEnabled === undefined) return <Swap keyed={away}>{away ? <WaitsForPc /> : <LoadingState />}</Swap>;
    if (!memoryEnabled) {
        return (
            <Stack gap="md" paddingX="lg" paddingY="md" align="start" testID="memory-pane-about">
                {heading}
                <Text tone="secondary">{t('mem.about.off')}</Text>
                <Button label={t.bare('mem.about.turnOn')} accessibilityLabel={t('mem.about.turnOn')} variant="secondary" onPress={onOpenAdvanced} />
            </Stack>
        );
    }

    const undo = (item: AboutYouItem) =>
        restore.mutate(
            {
                content: item.content,
                category: item.category,
                domain: item.domain ?? undefined,
                context: item.context ?? undefined,
                entity: item.entity ?? undefined,
                sensitive: item.sensitive,
                ...(item.due_at ? { due_at: item.due_at } : {}),
            },
            {
                onSuccess: () => dismissNotice(),
                onError: (error) => notify({ tone: 'danger', text: plainFailureText(t, 'mem.about.restoreFailed', {}, error) }),
            },
        );

    const onForget = (item: AboutYouItem) => {
        setForgetting(item.id);
        forget.mutate(item.id, {
            onSuccess: () =>
                notify({
                    tone: 'info',
                    text: item.sensitive ? t('mem.about.forgottenSensitive') : t('mem.about.forgotten', { content: oneLineQuote(item.content) }),
                    sticky: true,
                    action: { label: t('mem.about.undo'), onPress: () => undo(item) },
                }),
            onError: (error) => notify({ tone: 'danger', text: plainFailureText(t, 'mem.about.forgetFailed', {}, error) }),
            onSettled: () => setForgetting(null),
        });
    };

    const items = list.data?.items;
    const total = list.data?.total ?? 0;
    const groups = ABOUT_GROUPS.map((group) => ({ ...group, rows: (items ?? []).filter((item) => group.categories.includes(item.category)) })).filter(
        (group) => group.rows.length > 0,
    );
    const loadFailure = gateError ? plainFailure(t, 'mem.about.loadFailed', {}, gateError) : null;

    return (
        <Stack gap="lg" paddingY="md" testID="memory-pane-about">
            <Stack gap="md" paddingX="lg">
                {heading}
                <Text tone="secondary">{t('mem.about.intro')}</Text>
                <AddMemory notify={notify} />
            </Stack>
            {list.isError && !items && isPcRefusal(list.error) ? (
                <Stack paddingX="lg">
                    <PcOnlyNotice testID="memory-about-pc-only" />
                </Stack>
            ) : loadFailure && !items ? (
                <Stack gap="md" paddingX="lg" align="start" testID="memory-about-failed">
                    <Text tone="danger">{loadFailure.text}</Text>
                    {loadFailure.detail ? (
                        <Text role="caption" tone="muted" dir="ltr">
                            {loadFailure.detail}
                        </Text>
                    ) : null}
                    <Button label={t.bare('mem.about.retry')} accessibilityLabel={t('mem.about.retry')} variant="secondary" onPress={gate.retry} />
                </Stack>
            ) : !items && away ? (
                <WaitsForPc />
            ) : !items ? (
                <LoadingState />
            ) : groups.length === 0 ? (
                <Stack gap="sm" paddingX="lg" testID="memory-about-empty">
                    <Text tone="secondary">{t('mem.about.empty')}</Text>
                    <Text role="caption" tone="muted">
                        {t('mem.about.emptyHint')}
                    </Text>
                </Stack>
            ) : (
                groups.map((group) => (
                    <Stack key={group.title} testID={`memory-about-group-${group.categories[0]}`}>
                        <SectionHeader title={t.bare(group.title)} />
                        <Stack paddingX="lg">
                            <Surface tone="card" radius="lg" border>
                                {group.rows.map((item, i) => (
                                    <Fragment key={item.id}>
                                        {i > 0 ? <Divider /> : null}
                                        <MemoryRow item={item} forgetting={forgetting === item.id} onForget={onForget} notify={notify} />
                                    </Fragment>
                                ))}
                            </Surface>
                        </Stack>
                    </Stack>
                ))
            )}
            {items && items.length < total ? (
                <Stack gap="sm" paddingX="lg" align="start">
                    <Text role="caption" tone="muted">
                        {t('mem.about.showing', { shown: items.length, total })}
                    </Text>
                    <Button locked={pc}
                        label={t.bare('mem.about.showMore')}
                        accessibilityLabel={t('mem.about.showMore')}
                        variant="secondary"
                        busy={list.isFetching}
                        onPress={() => setWant(Math.max(want, items.length) + ABOUT_PAGE_SIZE)}
                        testID="memory-about-show-more"
                    />
                </Stack>
            ) : null}
        </Stack>
    );
}
