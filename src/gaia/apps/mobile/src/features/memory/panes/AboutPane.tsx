// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment, useState } from 'react';

import { ref } from '@webui/i18n/registry';
import { ABOUT_GROUPS, ABOUT_PAGE_SIZE, oneLineQuote, type AboutYouItem } from '@webui/utils/memoryFormat.core';

import { useAddMemory, useForgetMemory, useMemoryKnowledge, useMemoryStore } from '@/data';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { plainFailure, plainFailureText, useT } from '@/i18n/useT';
import { Button, Divider, LoadingState, SectionHeader, Stack, Surface, Text } from '@/ui';

import { AddMemory } from '../about/AddMemory';
import { MemoryRow } from '../about/MemoryRow';
import type { MemoryPaneProps } from '../tabs';

export function AboutPane({ notify, dismissNotice, memoryEnabled, onOpenAdvanced }: MemoryPaneProps) {
    const t = useT();
    const [want, setWant] = useState(ABOUT_PAGE_SIZE);
    const [forgetting, setForgetting] = useState<string | null>(null);
    const list = useMemoryKnowledge(want);
    const store = useMemoryStore().data;
    const forget = useForgetMemory();
    const restore = useAddMemory();

    const heading = (
        <Text role="body" weight="semibold" accessibilityRole="header">
            {t('mem.about.title')}
        </Text>
    );

    if (memoryEnabled === undefined) return <LoadingState />;
    if (!memoryEnabled) {
        return (
            <Stack gap="md" paddingX="lg" paddingY="md" align="start" testID="memory-pane-about">
                {heading}
                <Text tone="secondary">{t('mem.about.off')}</Text>
                <Button label={t.bare('mem.about.turnOn')} accessibilityLabel={t('mem.about.turnOn')} variant="secondary" onPress={onOpenAdvanced} />
            </Stack>
        );
    }

    // The Screen shows this pane only once it knows the store, so no answer yet reads as a full one.
    const dueDates = store?.supports.due_dates ?? true;
    const sources = store?.supports.sources ?? true;
    const agentName = ref(store?.agent === 'gaiacpp' ? 'setup.agent.gaiacpp' : 'setup.agent.gaiapy');

    const undo = (item: AboutYouItem) =>
        restore.mutate(
            {
                content: item.content,
                category: item.category,
                domain: item.domain ?? undefined,
                context: item.context ?? undefined,
                entity: item.entity ?? undefined,
                sensitive: item.sensitive,
                // A store without due dates refuses one, even an empty one.
                ...(dueDates && item.due_at ? { due_at: item.due_at } : {}),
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
    const loadFailure = list.error ? plainFailure(t, 'mem.about.loadFailed', {}, list.error) : null;

    return (
        <Stack gap="lg" paddingY="md" testID="memory-pane-about">
            <Stack gap="md" paddingX="lg">
                {heading}
                <Text tone="secondary">{t('mem.about.intro')}</Text>
                {!dueDates || !sources ? (
                    <Text role="caption" tone="muted" testID="memory-about-limits">
                        {[!dueDates ? t('mem.about.limit.dueDates', { name: agentName }) : '', !sources ? t('mem.about.limit.sources', { name: agentName }) : ''].filter(Boolean).join(' ')}
                    </Text>
                ) : null}
                <AddMemory notify={notify} dueDates={dueDates} />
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
                    <Button label={t.bare('mem.about.retry')} accessibilityLabel={t('mem.about.retry')} variant="secondary" onPress={() => void list.refetch()} />
                </Stack>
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
                                        <MemoryRow item={item} dueDates={dueDates} sources={sources} forgetting={forgetting === item.id} onForget={onForget} notify={notify} />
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
                    <Button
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
