// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { StoreApi } from 'zustand';

import { dropAllTurns } from '@/data';
import { stopPcAudio } from '@/features/audio/playPcAudio';
import { useReadAloudStore } from '@/features/audio/readAloudStore';
import { stopTalkBack, useTalkBack } from '@/features/audio/talkBack';
import { dropUnsavedDocuments } from '@/features/chat/documents/useArtifact';
import { useOpenDocument } from '@/features/chat/documents/openDocument';
import { useReplyDone } from '@/features/chat/eyes/replyDone';
import { useResourceChoices } from '@/features/chat/header/resourceChoices';
import { forgetUploadedImages } from '@/features/chat/messages/uploadedImage';
import { useSessionPanelStore } from '@/features/chat/session-panel/panelStore';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { useNextChatFolder } from '@/features/composer/nextChatFolder';
import { useDevicePromptStore } from '@/features/devices/devicePrompts';
import { useNextChatDocs } from '@/features/documents/nextChatDocs';
import { usePreviewStore } from '@/features/files/previewStore';
import { sweepTempFiles } from '@/features/files/shareTemp';
import { forgetSettingsReturn } from '@/features/nav/settingsReturn';
import { useNextChatPlace } from '@/features/offline/placeSwitch';
import { usePushStore } from '@/features/push/pushStore';
import { useDownloadQueue } from '@/features/settings/panes/model/downloadQueue';
import { useKeyAccepted } from '@/features/setup/keyAccepted';
import { useQueuedModels } from '@/features/setup/optionalModels';
import { useAgentPickStore } from '@/features/setup/steps/agentPick';
import { usePlanScreenRequest } from '@/features/setup/steps/planScreenRequest';
import { usePlanSelection } from '@/features/setup/steps/planSelection';
import { useAlertSettings } from '@/state/alertSettings';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { useComparisonStore } from '@/state/answerComparison';
import { useAppActivity } from '@/state/appActivity';
import { holdAppStorage, releaseAppStorage } from '@/state/appStorage';
import { useBannerDismissedStore } from '@/state/bannerDismissed';
import { useChatAlertBannerStore } from '@/state/chatAlertBanner';
import { useChatRunsStore } from '@/state/chatRuns';
import { useChatStreamStore } from '@/state/chatStreams';
import { useFeaturesChangedStore } from '@/state/featuresChanged';
import { useLastChatStore } from '@/state/lastChat';
import { forgetModelChecks, useModelNeededStore } from '@/state/modelNeeded';
import { useNewChatReset } from '@/state/newChatReset';
import { useNotificationStore } from '@/state/notifications';
import { usePairAgainCardStore } from '@/state/pairAgainCard';
import { forgetPromptDeadlines, usePermissionPromptStore } from '@/state/permissionPrompts';
import { usePickLoadStore } from '@/state/pickLoad';
import { useResearchStore } from '@/state/research';
import { useRouteNoticeStore } from '@/state/routeNotice';
import { useSaveFailedStore } from '@/state/saveFailed';
import { useVoiceStore } from '@/state/voice';
import { sheetDrafts } from '@/ui/overlays/sheetDrafts';
import { sheetStore } from '@/ui/overlays/sheetStore';

const restart =
    <T>(store: Pick<StoreApi<T>, 'setState' | 'getInitialState'>) =>
    () =>
        store.setState(store.getInitialState(), true);

/** Holds what came from a PC or was typed for one: back to its start when the demo starts and again when it ends. */
export const CLEARED_STORES: Record<string, () => void> = {
    // First: the notification feed and the running-chats list follow the turns.
    useChatStreamStore: restart(useChatStreamStore),
    useAgentPickStore: restart(useAgentPickStore),
    useAppActivity: restart(useAppActivity),
    useBannerDismissedStore: restart(useBannerDismissedStore),
    useChatAlertBannerStore: restart(useChatAlertBannerStore),
    useChatRunsStore: restart(useChatRunsStore),
    useComparisonStore: restart(useComparisonStore),
    useComposerQueueStore: restart(useComposerQueueStore),
    useDevicePromptStore: restart(useDevicePromptStore),
    useDownloadQueue: restart(useDownloadQueue),
    useFeaturesChangedStore: restart(useFeaturesChangedStore),
    useKeyAccepted: restart(useKeyAccepted),
    useLastChatStore: restart(useLastChatStore),
    useModelNeededStore: restart(useModelNeededStore),
    useNewChatReset: restart(useNewChatReset),
    useNextChatDocs: restart(useNextChatDocs),
    useNextChatFolder: restart(useNextChatFolder),
    useNextChatPlace: restart(useNextChatPlace),
    useNotificationStore: restart(useNotificationStore),
    useOpenDocument: restart(useOpenDocument),
    usePairAgainCardStore: restart(usePairAgainCardStore),
    usePermissionPromptStore: restart(usePermissionPromptStore),
    usePickLoadStore: restart(usePickLoadStore),
    usePlanScreenRequest: restart(usePlanScreenRequest),
    usePlanSelection: restart(usePlanSelection),
    usePreviewStore: restart(usePreviewStore),
    useQueuedModels: restart(useQueuedModels),
    useReadAloudStore: restart(useReadAloudStore),
    useReplyDone: restart(useReplyDone),
    useResearchStore: restart(useResearchStore),
    useRouteNoticeStore: restart(useRouteNoticeStore),
    useSessionPanelStore: restart(useSessionPanelStore),
    useTalkBack: restart(useTalkBack),
    useVoiceStore: restart(useVoiceStore),
};

const keep =
    <T>(store: Pick<StoreApi<T>, 'setState' | 'getState'>) =>
    () => {
        const saved = store.getState();
        return () => store.setState(saved, true);
    };

/** The person's own choices for use with a PC: the demo starts with them, and what it changes is undone when it ends. */
export const RESTORED_STORES: Record<string, () => () => void> = {
    useAlertSettings: keep(useAlertSettings),
    useAlwaysEverywhere: keep(useAlwaysEverywhere),
    usePushStore: keep(usePushStore),
    useResourceChoices: keep(useResourceChoices),
    // A save that failed before the demo is retried after it, never into the demo's memory.
    useSaveFailedStore: () => {
        const { retries } = useSaveFailedStore.getState();
        useSaveFailedStore.setState({ retries: {} });
        return () => useSaveFailedStore.setState((now) => ({ retries: { ...retries, ...now.retries } }));
    },
};

function clearAppState(): void {
    useReadAloudStore.getState().stop();
    stopTalkBack();
    stopPcAudio();
    dropAllTurns();
    useModelNeededStore.getState().settle(false);
    usePickLoadStore.getState().clear();
    for (const clear of Object.values(CLEARED_STORES)) clear();
    forgetModelChecks();
    forgetPromptDeadlines();
    forgetSettingsReturn();
    forgetUploadedImages();
    dropUnsavedDocuments();
    sheetDrafts.reset();
    sheetStore.reset();
    try {
        sweepTempFiles();
    } catch (error) {
        console.error('Clearing temporary files failed; the next launch clears them', error);
    }
}

let putBack: (() => void)[] = [];

export function enterDemoState(): void {
    holdAppStorage();
    putBack = Object.values(RESTORED_STORES).map((set) => set());
    clearAppState();
}

/** Storage is released last, so putting a choice back is never taken for a new one to save. */
export function leaveDemoState(): void {
    clearAppState();
    for (const restore of putBack) restore();
    putBack = [];
    releaseAppStorage();
}
