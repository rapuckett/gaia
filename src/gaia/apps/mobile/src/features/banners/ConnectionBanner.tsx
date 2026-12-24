// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { useGaiaClient, useModelActions } from '@/data';
import { queryKeys } from '@/data/queries';
import { useT } from '@/i18n/useT';
import { openChat } from '@/features/nav/navigation';
import { OfflineUnreachableLine, useOfflineUnreachable } from '@/features/offline';
import { useLookingAround } from '@/features/pairing/NeedsPc';
import { useGateReach } from '@/features/setup/gateReach';
import { reopenSetup } from '@/features/setup/reopenSetup';
import { useAnnounce } from '@/platform/useAnnounce';
import { useBannerDismissedStore } from '@/state/bannerDismissed';
import { useChatAlertBannerStore, type ChatAlertBanner } from '@/state/chatAlertBanner';
import { retryFailedSaves, useSaveFailedStore } from '@/state/saveFailed';
import { usePairAgainCardStore } from '@/state/pairAgainCard';
import { usePickLoadStore } from '@/state/pickLoad';
import { Disclosure, Ltr, Notice, Presence, ProgressLine, Stack } from '@/ui';

import { isServerDownBanner } from './pickBanner';
import { ServerDownCard } from './ServerDownCard';
import { useBannerPick } from './useBannerPick';
import { useCheckAgain } from './useCheckAgain';

export function ChatAlertNotice({ alert }: { alert: ChatAlertBanner }) {
    const t = useT();
    const router = useRouter();
    const dismiss = useChatAlertBannerStore((s) => s.dismiss);
    return (
        <Notice
            tone={alert.tone}
            title={alert.title}
            message={alert.message}
            onDismiss={dismiss}
            action={{
                label: t('mobileApp.banner.openChat'),
                onPress: () => {
                        dismiss();
                        openChat(router, alert.sessionId);
                    },
                }}
            testID="banner-chat-alert"
        />
    );
}

function BannerDetails({ text }: { text: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Disclosure title={t('setup.progress.details')} open={open} onToggle={() => setOpen((o) => !o)}>
            <Ltr>{text}</Ltr>
        </Disclosure>
    );
}

/** The banner for the top of a `Screen`: a chat alert, then connection trouble; nothing while all is well. Looking around with no PC, nothing: pairing waits in the drawer. */
export function ConnectionBanner({ hideServerDown = false }: { /** Settings carries the model server's state in its own pane, so no server-down card sits above it. */ hideServerDown?: boolean } = {}) {
    const t = useT();
    const client = useGaiaClient();
    const { picked, refetch, status } = useBannerPick();
    const redownload = useModelActions(picked?.downloadRetry ?? null, status.data);
    const { dismissed, dismiss, reconcile } = useBannerDismissedStore();
    useEffect(() => reconcile(picked), [picked?.id, picked?.dismissible, reconcile]); // eslint-disable-line react-hooks/exhaustive-deps
    // Until the launch check has an answer, nothing says the PC can't be reached.
    const unsaid = useGateReach() === 'unknown' && picked?.id === 'unreachable';
    const shown = unsaid || (hideServerDown && isServerDownBanner(picked)) ? null : picked;
    const cardShown = usePairAgainCardStore((s) => s.shown);
    // The Pair-again card already explains the problem.
    const banner = cardShown || (shown && shown.id === dismissed) ? null : shown;
    const queryClient = useQueryClient();
    const { checking, checkAgain } = useCheckAgain(banner?.id, refetch);
    // The PC forgets the failure, so it stays closed after a reload; a refused call brings the banner back.
    const dismissBanner = (b: NonNullable<typeof banner>) => {
        if (b.id === 'pickLoad') return usePickLoadStore.getState().clear();
        dismiss(b.id);
        if (b.id !== 'download' || !b.downloadRetry || !client) return undefined;
        client
            .dismissDownloadFailure(b.downloadRetry)
            .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }))
            .catch(() => reconcile(null));
        return undefined;
    };
    const alert = useChatAlertBannerStore((s) => s.alert);
    useAnnounce([alert?.title, alert?.message, banner?.title, banner?.message].filter(Boolean).join('. '));
    const saveFailed = useSaveFailedStore((s) => Object.keys(s.retries).length > 0);
    const lookingAround = useLookingAround();
    const offline = useOfflineUnreachable();
    if (lookingAround) return null;
    if (!banner && !alert && !saveFailed) return null;
    const action = !banner
        ? undefined
        : banner.downloadRetry
          ? { label: t('docs.retry'), onPress: () => void redownload.download(false) }
          : banner.pickRetry && client
            ? { label: t('banner.pickLoad.retry'), onPress: () => void usePickLoadStore.getState().retry(client) }
            : banner.retry
              ? { label: t('settings.key.checkAgain'), onPress: checkAgain, busy: checking }
              : undefined;
    // With offline chat on offer, the retry moves into its row so it stays the first button.
    const offlineHere = offline && banner?.id === 'unreachable';
    return (
        <Stack gap="sm">
            <Presence show={saveFailed} kind="height">
                <Notice
                    tone="warning"
                    message={t('mobileApp.settings.saveFailed')}
                    action={{ label: t('msg.tryAgain'), onPress: () => void retryFailedSaves() }}
                    testID="banner-save-failed"
                />
            </Presence>
            {alert ? <ChatAlertNotice alert={alert} /> : null}
            {banner ? (
                <Stack gap="sm" testID={`banner-${banner.id}`}>
                    {isServerDownBanner(banner) ? (
                        <ServerDownCard
                            banner={banner}
                            onDismiss={() => dismiss(banner.id)}
                            onCheckAgain={checkAgain}
                            checking={checking}
                            onOpenSetup={banner.setup ? reopenSetup : undefined}
                        />
                    ) : (
                    <Notice
                        tone={banner.tone}
                        title={banner.title}
                        message={banner.message}
                        detail={banner.detail ?? banner.command}
                        dismissLabel={banner.id === 'download' ? t('download.dismissFailed') : undefined}
                        onDismiss={banner.dismissible ? () => void dismissBanner(banner) : undefined}
                        action={offlineHere ? undefined : action}
                    >
                        {offlineHere ? <OfflineUnreachableLine retry={action} /> : null}
                    </Notice>
                    )}
                    {banner.details ? <BannerDetails text={banner.details} /> : null}
                    {banner.progress ? <ProgressLine value={banner.progress.value} label={banner.progress.label} /> : null}
                </Stack>
            ) : null}
        </Stack>
    );
}
