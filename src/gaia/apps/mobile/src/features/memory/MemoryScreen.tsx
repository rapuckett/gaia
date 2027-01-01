// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef } from 'react';
import { View, type ScrollView } from 'react-native';

import { translateDraw } from '@webui/i18n/registry';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useLoadGate, useMemoryMaintenance, useMemorySettings, useMemoryStore, useRefreshMemory, type MemoryMaintenanceAction } from '@/data';
import { offlineEngineAvailable } from '@/features/offline/offlineStore';
import { NeedsPc } from '@/features/pairing/NeedsPc';
import { PageReads, ShownAsOf } from '@/features/states/ShownAsOf';
import { plainFailure, useT } from '@/i18n/useT';
import { GaiaError } from '@/api/errors';
import { useWaitsForPc } from '@/state/pcReach';
import { UnreachableSign } from '@/features/unreachable/UnreachableSign';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { ActionSheet, Badge, ErrorState, TitleBar, IconButton, LoadingState, LockGroup, Notice, Row, Screen, Stack, Text, UpButton, type SheetAction, Swap } from '@/ui';
import { Ellipsis, RefreshCw } from '@/ui/icons';

import { failureNotice, MAINTENANCE_ACTIONS, MAINTENANCE_LABELS, outcomeNotice } from './maintenance';
import { MemoryTabs } from './MemoryTabs';
import { MemoryScrollContext } from './revealNotice';
import { MEMORY_TABS, type MemoryPaneProps, type MemoryTabKey } from './tabs';
import { useMemoryNotice } from './useMemoryNotice';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const SHOWN_REFRESH_MS = 400;

export interface MemoryScreenProps {
    onBack: () => void;
    /** Opens a chat from the conversation history. */
    onOpenChat?: (sessionId: string) => void;
    onOpenUnreadImages: MemoryPaneProps['onOpenUnreadImages'];
    /** The tab to open on; the dev gallery uses it. */
    initialTab?: MemoryTabKey;
}

export function MemoryScreen(props: MemoryScreenProps) {
    return (
        <PageReads>
            <MemoryScreenPage {...props} />
        </PageReads>
    );
}

function MemoryScreenPage({ onBack, onOpenChat, onOpenUnreadImages, initialTab = 'about' }: MemoryScreenProps) {
    const t = useT();
    const [tab, setTab] = useState<MemoryTabKey>(initialTab);
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const { notice, notify, dismiss } = useMemoryNotice();
    const settings = useMemorySettings();
    const store = useMemoryStore();
    const pc = useNeedsPc();
    const pcAway = useWaitsForPc();
    const gate = useLoadGate([store, settings]);
    const gateError = useReadError(gate.phase === 'failed' ? gate.error : null);
    const supports = store.data?.supports;
    const refresh = useRefreshMemory();
    const maintenance = useMemoryMaintenance();
    const systemContextRefused = useDeviceRefused('POST', ENDPOINTS.memoryRefreshSystemContext);
    const running = maintenance.isPending ? maintenance.variables : undefined;

    const pullToRefresh = async () => {
        setRefreshing(true);
        try {
            // A PC that answers at once would turn the icon for a frame, too short to see.
            await Promise.all([refresh(), new Promise((resolve) => setTimeout(resolve, SHOWN_REFRESH_MS))]);
        } finally {
            setRefreshing(false);
        }
    };

    const run = (action: MemoryMaintenanceAction) => {
        if (running) {
            notify({ tone: 'info', text: t('mobileApp.mem.maintenanceBusy'), sticky: true });
            return;
        }
        notify({ tone: 'info', text: t(MAINTENANCE_LABELS[action].busy), sticky: true });
        maintenance.mutate(action, {
            onSuccess: (outcome) => notify(outcomeNotice(outcome, t)),
            onError: (error) => notify(failureNotice(action, error, t)),
        });
    };

    const actions: SheetAction[] = [
        { label: t('mem.refresh'), testID: 'memory-action-refresh', locked: pc, onPress: () => void pullToRefresh() },
        ...MAINTENANCE_ACTIONS.map((action) => ({
            label: t(MAINTENANCE_LABELS[action][running === action ? 'busy' : 'idle']),
            disabled: action === 'refreshSystemContext' && systemContextRefused,
            testID: `memory-action-${action}`,
            locked: pc,
            onPress: () => run(action),
        })),
    ];
    const Pane = MEMORY_TABS.find((entry) => entry.key === tab)!.Pane;
    // An older PC's Fast and light keeps no goals, so its Goals tab says so instead of asking the PC.
    const onlyNote = supports && tab === 'goals' && !supports.goals ? 'mem.store.pythonOnly.goals' : null;
    const storeUnknown = gate.error instanceof GaiaError && gate.error.messageKey === 'mem.store.unknown';
    const storeFailure = gate.phase === 'failed' ? plainFailure(t, 'mem.store.loadFailed', {}, gate.error) : null;

    const header = (
        <Stack gap="sm" paddingY="sm">
            <LockGroup locked={pc} inset={16}>
            <Stack paddingX="lg">
                <TitleBar
                    start={<UpButton label={t('mem.back')} onPress={onBack} />}
                    end={
                        <>
                            <UnreachableSign />
                            <IconButton locked={pc} icon={RefreshCw} label={t('mem.refreshAria')} busy={refreshing} onPress={() => void pullToRefresh()} testID="memory-refresh" />
                            {tab === 'advanced' && store.data ? (
                                <IconButton locked={pc} icon={Ellipsis} label={t('mem.maint.label')} busy={!!running} onPress={() => setMenuOpen(true)} testID="memory-maintenance" />
                            ) : null}
                        </>
                    }
                >
                    <Row gap="sm" wrap>
                        <Text role="title" weight="semibold" accessibilityRole="header">
                            {translateDraw(t.locale, 'mem.title')}
                        </Text>
                        {offlineEngineAvailable() ? (
                            <View style={{ alignSelf: 'center' }}>
                                <Badge label={t.bare('mem.beta')} accessibilityLabel={t('mem.beta')} tone="warning" />
                            </View>
                        ) : null}
                    </Row>
                </TitleBar>
            </Stack>
            </LockGroup>
            <MemoryTabs value={tab} onChange={setTab} />
            <ShownAsOf />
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
            <Swap keyed={!store.data && pcAway}>
                {gate.phase === 'noPc' ? (
                    <NeedsPc />
                ) : !store.data && pcAway ? (
                    <WaitsForPc />
                ) : gateError ? (
                    <ErrorState
                        title={storeUnknown ? t('mem.store.unknown') : storeFailure!.text}
                        detail={storeUnknown ? undefined : storeFailure!.detail}
                        action={{ label: t('mem.retry'), onPress: gate.retry }}
                    />
                ) : !store.data ? (
                    <LoadingState title={t('mem.loadingData')} />
                ) : onlyNote ? (
                    <Stack paddingX="lg" paddingY="md" testID="memory-store-only">
                        <Text tone="secondary">{t(onlyNote)}</Text>
                    </Stack>
                ) : (
                    <MemoryScrollContext.Provider value={scrollRef}>
                        <Pane notify={notify} dismissNotice={dismiss} memoryEnabled={settings.data?.memory_enabled} onOpenAdvanced={() => setTab('advanced')} onOpenChat={onOpenChat} onOpenUnreadImages={onOpenUnreadImages} />
                    </MemoryScrollContext.Provider>
                )}
            </Swap>
        </Screen>
    );
}
