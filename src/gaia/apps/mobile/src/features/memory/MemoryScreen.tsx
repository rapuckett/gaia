// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef } from 'react';
import { View, type ScrollView } from 'react-native';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useMemoryMaintenance, useMemorySettings, useMemoryStore, useRefreshMemory, type MemoryMaintenanceAction } from '@/data';
import { plainFailure, useT } from '@/i18n/useT';
import { GaiaError } from '@/api/errors';
import { ActionSheet, Badge, Button, ErrorState, IconButton, LoadingState, Notice, Row, Screen, Stack, Text, UpButton, type SheetAction } from '@/ui';
import { Ellipsis, RefreshCw } from '@/ui/icons';

import { failureNotice, MAINTENANCE_ACTIONS, MAINTENANCE_LABELS, outcomeNotice } from './maintenance';
import { MemoryTabs } from './MemoryTabs';
import { MemoryScrollContext } from './revealNotice';
import { MEMORY_TABS, type MemoryTabKey } from './tabs';
import { useMemoryNotice } from './useMemoryNotice';

export interface MemoryScreenProps {
    onBack: () => void;
    /** Opens a chat from the conversation history. */
    onOpenChat?: (sessionId: string) => void;
    /** Opens Settings where the agent is chosen; absent where the screen can't navigate (tests), which hides the button. */
    onChangeAgent?: () => void;
    /** The tab to open on; the dev gallery uses it. */
    initialTab?: MemoryTabKey;
}

export function MemoryScreen({ onBack, onOpenChat, onChangeAgent, initialTab = 'about' }: MemoryScreenProps) {
    const t = useT();
    const [tab, setTab] = useState<MemoryTabKey>(initialTab);
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const { notice, notify, dismiss } = useMemoryNotice();
    const settings = useMemorySettings();
    const store = useMemoryStore();
    const supports = store.data?.supports;
    const refresh = useRefreshMemory();
    const maintenance = useMemoryMaintenance();
    const systemContextRefused = useDeviceRefused('POST', ENDPOINTS.memoryRefreshSystemContext);
    const running = maintenance.isPending ? maintenance.variables : undefined;

    const pullToRefresh = async () => {
        setRefreshing(true);
        try {
            await refresh();
        } finally {
            setRefreshing(false);
        }
    };

    const run = (action: MemoryMaintenanceAction) => {
        if (running) return;
        notify({ tone: 'info', text: t(MAINTENANCE_LABELS[action].busy), sticky: true });
        maintenance.mutate(action, {
            onSuccess: (outcome) => notify(outcomeNotice(outcome, t)),
            onError: (error) => notify(failureNotice(action, error, t)),
        });
    };

    const actions: SheetAction[] = [
        { label: t('mem.refresh'), testID: 'memory-action-refresh', onPress: () => void pullToRefresh() },
        ...MAINTENANCE_ACTIONS.map((action) => ({
            label: t(MAINTENANCE_LABELS[action][running === action ? 'busy' : 'idle']),
            disabled: action === 'refreshSystemContext' && systemContextRefused,
            testID: `memory-action-${action}`,
            onPress: () => run(action),
        })),
    ];
    const Pane = MEMORY_TABS.find((entry) => entry.key === tab)!.Pane;
    // A tab this store can't serve says so instead of asking the PC for what it would refuse.
    const onlyNote = supports && tab !== 'about' && !supports[tab] ? (`mem.store.pythonOnly.${tab}` as const) : null;
    const storeUnknown = store.error instanceof GaiaError && store.error.messageKey === 'mem.store.unknown';
    const storeFailure = store.error ? plainFailure(t, 'mem.store.loadFailed', {}, store.error) : null;

    const header = (
        <Stack gap="sm" paddingY="sm">
            <Stack paddingX="lg">
                <Row gap="sm" accessibilityRole="header">
                    <UpButton label={t('mem.back')} onPress={onBack} />
                    <Stack flex={1}>
                        <Row gap="sm" wrap>
                            <Text role="title" weight="semibold" accessibilityRole="header">
                                {t('mem.title')}
                            </Text>
                            <View style={{ alignSelf: 'center' }}>
                                <Badge label={t.bare('mem.beta')} accessibilityLabel={t('mem.beta')} tone="warning" />
                            </View>
                        </Row>
                    </Stack>
                    <IconButton icon={RefreshCw} label={t('mem.refreshAria')} busy={refreshing} onPress={() => void pullToRefresh()} testID="memory-refresh" />
                    {tab === 'advanced' && supports?.advanced ? (
                        <IconButton icon={Ellipsis} label={t('mem.maint.label')} busy={!!running} onPress={() => setMenuOpen(true)} testID="memory-maintenance" />
                    ) : null}
                </Row>
            </Stack>
            <MemoryTabs value={tab} onChange={setTab} />
            {store.data && (store.data.agent === 'gaiacpp' || store.data.other_available) ? (
                <Stack gap="xs" paddingX="lg" align="start" testID="memory-store-banner">
                    <Text role="caption" tone="secondary">
                        {t(store.data.agent === 'gaiacpp' ? 'mem.store.native' : 'mem.store.python')}
                    </Text>
                    {onChangeAgent ? (
                        <Button label={t('mobileApp.settings.changeAgent')} variant="secondary" size="sm" onPress={onChangeAgent} testID="memory-store-change" />
                    ) : null}
                </Stack>
            ) : null}
            {notice ? (
                <Stack paddingX="lg">
                    <Notice tone={notice.tone} message={notice.text} detail={notice.detail} action={notice.action} onDismiss={dismiss} testID="memory-notice" />
                </Stack>
            ) : null}
        </Stack>
    );

    return (
        <Screen scroll scrollRef={scrollRef} refreshing={refreshing} onRefresh={() => void pullToRefresh()} header={header}>
            <ActionSheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t('mem.maint.label')} actions={actions} />
            {store.isError ? (
                <ErrorState
                    title={storeUnknown ? t('mem.store.unknown') : storeFailure!.text}
                    detail={storeUnknown ? undefined : storeFailure!.detail}
                    action={{ label: t('mem.retry'), onPress: () => void store.refetch() }}
                />
            ) : !store.data ? (
                <LoadingState title={t('mem.loadingData')} />
            ) : onlyNote ? (
                <Stack paddingX="lg" paddingY="md" testID="memory-store-only">
                    <Text tone="secondary">{t(onlyNote)}</Text>
                </Stack>
            ) : (
                <MemoryScrollContext.Provider value={scrollRef}>
                    <Pane notify={notify} dismissNotice={dismiss} memoryEnabled={settings.data?.memory_enabled} onOpenAdvanced={() => setTab('advanced')} onOpenChat={onOpenChat} />
                </MemoryScrollContext.Provider>
            )}
        </Screen>
    );
}
