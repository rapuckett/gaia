// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';

import { useGaiaClient, useSystemStatus } from '@/data';
import { useCheckAgain } from '@/features/banners/useCheckAgain';
import { useComposerQueueStore, waitingCount } from '@/features/composer/composerQueue';
import { offlineEngineAvailable, someModelFits, downloadedModel, hydrateOfflineStore, useOfflineStore } from '@/features/offline/offlineStore';
import { usePcLastReached } from '@/features/pairing/pairedPcs';
import { hasTailnetRoute, useActiveConnection } from '@/features/pairing/routes';
import { useT } from '@/i18n/useT';
import { useAnnounce } from '@/platform/useAnnounce';
import { usePcReach } from '@/state/pcReach';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { Button, Presence, Sheet, Stack, Text } from '@/ui';

import { lastConnectedText } from './lastConnectedText';
import { usePcName } from './usePcName';

/** Once shown, the sign stays at least this long, so a flaky network doesn't make it blink. */
export const SIGN_SHOWN_MS = 3_000;

const close = () => useUnreachableSignStore.setState({ open: false });

/** Decides when the sign shows, says each change once to a screen reader, and holds the details sheet. Mount once, inside the setup gate. */
export function UnreachableHost() {
    const t = useT();
    const reach = usePcReach();
    const pcId = useActiveConnection()?.pcId ?? null;
    const pc = usePcName();
    // With no PC there is nothing to explain.
    const paired = useGaiaClient() !== null;
    const open = useUnreachableSignStore((s) => s.open) && paired;
    const since = useRef<{ at: number; pcId: string | null } | null>(null);
    const say = useRef({ lost: '', back: '' });
    useEffect(() => {
        say.current = { lost: t('mobileApp.unreachable.lost', { pc }), back: t('mobileApp.unreachable.back', { pc }) };
    });

    useEffect(() => {
        const lost = since.current;
        if (reach === 'unreachable') {
            if (lost?.pcId === pcId) return undefined;
            since.current = { at: Date.now(), pcId };
            useUnreachableSignStore.setState({ shown: true });
            AccessibilityInfo.announceForAccessibility(say.current.lost);
            return undefined;
        }
        if (!lost) {
            useUnreachableSignStore.setState({ shown: false });
            return undefined;
        }
        since.current = null;
        // Another PC, or one that is only now being looked for: nothing is known, so nothing is said.
        if (reach === 'unknown' || lost.pcId !== pcId) {
            useUnreachableSignStore.setState({ shown: false, open: false });
            return undefined;
        }
        close();
        AccessibilityInfo.announceForAccessibility(say.current.back);
        const timer = setTimeout(() => useUnreachableSignStore.setState({ shown: false }), Math.max(0, lost.at + SIGN_SHOWN_MS - Date.now()));
        return () => clearTimeout(timer);
    }, [reach, pcId]);
    useEffect(() => () => useUnreachableSignStore.setState({ shown: false, open: false }), []);

    return <UnreachableSheet open={open} onClose={close} />;
}

/** Why the PC may be out of reach, and what can be done about it. */
function UnreachableSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
    const t = useT();
    const router = useRouter();
    const connection = useActiveConnection();
    const pc = usePcName();
    const lastReached = usePcLastReached();
    const waiting = useComposerQueueStore((s) => waitingCount(s.byChat));
    const reached = lastReached.data?.[connection?.pcId ?? ''];
    const readLast = lastReached.refetch;
    const { checking, checkAgain } = useCheckAgain('unreachable', useSystemStatus().refetch);
    const [asked, setAsked] = useState(false);
    const away = usePcReach() === 'unreachable';
    const still = open && asked && !checking && away;
    useAnnounce(still ? t('mobileApp.unreachable.still') : null);
    const fits = useOfflineStore(someModelFits);
    // Any model on the phone will do: the screen it opens says which.
    const ready = useOfflineStore((s) => downloadedModel(s) !== null);
    const offline = offlineEngineAvailable() && fits;
    useEffect(() => {
        if (!open) return undefined;
        void readLast();
        void hydrateOfflineStore();
        if (offlineEngineAvailable()) useOfflineStore.getState().followDownloads();
        return () => setAsked(false);
    }, [open, readLast]);
    return (
        <Sheet
            open={open}
            onClose={onClose}
            title={t('mobileApp.unreachable.title', { pc })}
            footer={
                <Stack gap="sm">
                    <Presence show={still} kind="height">
                        <View accessibilityLiveRegion="polite">
                            <Text role="body" align="center">{t('mobileApp.unreachable.still')}</Text>
                            <Text role="label" tone="muted" align="center" testID="unreachable-switch-hint">
                                {t.compose((say) => say('mobileApp.unreachable.switchHint', { enable: say('settings.devices.enable'), connect: say('settings.devices.connect') }))}
                            </Text>
                        </View>
                    </Presence>
                    <Button
                        full
                        variant="primary"
                        label={t(checking ? 'mobileApp.unreachable.checking' : 'settings.key.checkAgain')}
                        busy={checking}
                        onPress={() => {
                            setAsked(true);
                            checkAgain();
                        }}
                        testID="unreachable-check"
                    />
                    {offline ? (
                        <Button
                            full
                            label={t(ready ? 'mobileApp.offline.unreachable.open' : 'mobileApp.offline.unreachable.setUp')}
                            // Only a press opens it: the phone never moves to the offline engine by itself.
                            onPress={() => {
                                onClose();
                                router.push('/offline');
                            }}
                            testID="unreachable-offline"
                        />
                    ) : null}
                    <Button full variant="secondary" label={t('mobile.close')} onPress={onClose} testID="unreachable-close" />
                </Stack>
            }
        >
            <Stack gap="sm" testID="unreachable-details">
                <Text role="body">{t(hasTailnetRoute(connection) ? 'mobileApp.unreachable.bodyTailscale' : 'mobileApp.unreachable.body')}</Text>
                {reached ? (
                    <Text role="label" tone="muted" testID="unreachable-last">
                        {lastConnectedText(t, reached)}
                    </Text>
                ) : null}
                <Presence show={waiting > 0}>
                    {waiting > 0 ? (
                        <Text role="label" tone="muted" testID="unreachable-waiting">
                            {t.plural('mobileApp.unreachable.waiting', waiting)}
                        </Text>
                    ) : null}
                </Presence>
            </Stack>
        </Sheet>
    );
}
