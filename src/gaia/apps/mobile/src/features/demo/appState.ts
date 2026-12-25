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
import { forgetUnsettled, useComposerQueueStore } from '@/features/composer/composerQueue';
import { useNewChatSwitches } from '@/features/composer/newChatChoices';
import { useNewChatLine } from '@/features/composer/newChatLine';
import { useNextChatFolder } from '@/features/composer/nextChatFolder';
import { useDevicePromptStore } from '@/features/devices/devicePrompts';
import { useNextChatDocs } from '@/features/documents/nextChatDocs';
import { usePreviewStore } from '@/features/files/previewStore';
import { sweepTempFiles } from '@/features/files/shareTemp';
import { forgetSettingsReturn } from '@/features/nav/settingsReturn';
import { useNewChatRoomStore } from '@/features/new-chat/newChatRoom';
import { useNextChatPlace } from '@/features/offline/placeSwitch';
import { usePushStore } from '@/features/push/pushStore';
import { useDownloadQueue } from '@/features/settings/panes/model/downloadQueue';
import { rememberSection } from '@/features/settings/lastSection';
import { useKeyAccepted } from '@/features/setup/keyAccepted';
import { useQueuedModels } from '@/features/setup/optionalModels';
import { useAgentPickStore } from '@/features/setup/steps/agentPick';
import { usePlanScreenRequest } from '@/features/setup/steps/planScreenRequest';
import { usePlanSelection } from '@/features/setup/steps/planSelection';
import { useAlertSettings } from '@/state/alertSettings';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { useComparisonStore } from '@/state/answerComparison';
import { useAppActivity } from '@/state/appActivity';
import { holdAppStorage, leaveSide, releaseAppStorage } from '@/state/appStorage';
import { dropAllAttached } from '@/state/attachments';
import { useBannerDismissedStore } from '@/state/bannerDismissed';
import { useChatAlertBannerStore } from '@/state/chatAlertBanner';
import { useChatRunsStore } from '@/state/chatRuns';
import { useChatStreamStore } from '@/state/chatStreams';
import { cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useFeaturesChangedStore } from '@/state/featuresChanged';
import { useLastChatStore } from '@/state/lastChat';
import { forgetModelChecks, useModelNeededStore } from '@/state/modelNeeded';
import { useNewChatReset } from '@/state/newChatReset';
import { useNotificationStore } from '@/state/notifications';
import { usePairAgainCardStore } from '@/state/pairAgainCard';
import { forgetPromptDeadlines, usePermissionPromptStore } from '@/state/permissionPrompts';
import { usePcReachStore } from '@/state/pcReach';
import { usePickLoadStore } from '@/state/pickLoad';
import { useResearchStore } from '@/state/research';
import { useRouteNoticeStore } from '@/state/routeNotice';
import { useSaveFailedStore } from '@/state/saveFailed';
import { useStartupHoldStore } from '@/state/startupHold';
import { useUndecidedStore } from '@/state/undecidedSends';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { useUnsavedRepliesStore } from '@/state/unsavedReplies';
import { useVoiceStore } from '@/state/voice';
import { sheetDrafts } from '@/ui/overlays/sheetDrafts';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { GARDEN_CHAT } from './sample';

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
    useAttachmentStore: dropAllAttached,
    useBannerDismissedStore: restart(useBannerDismissedStore),
    useChatAlertBannerStore: restart(useChatAlertBannerStore),
    useChatRunsStore: restart(useChatRunsStore),
    useCloudConsentPrompt: restart(useCloudConsentPrompt),
    useComparisonStore: restart(useComparisonStore),
    useComposerQueueStore: restart(useComposerQueueStore),
    useDevicePromptStore: restart(useDevicePromptStore),
    useDownloadQueue: restart(useDownloadQueue),
    useFeaturesChangedStore: restart(useFeaturesChangedStore),
    useKeyAccepted: restart(useKeyAccepted),
    useLastChatStore: restart(useLastChatStore),
    useModelNeededStore: restart(useModelNeededStore),
    useNewChatReset: restart(useNewChatReset),
    // The first message's switches, full access among them, must not reach a chat on the other side.
    useNewChatLine: restart(useNewChatLine),
    useNewChatSwitches: restart(useNewChatSwitches),
    useNextChatDocs: restart(useNextChatDocs),
    useNextChatFolder: restart(useNextChatFolder),
    useNextChatPlace: restart(useNextChatPlace),
    useNotificationStore: restart(useNotificationStore),
    useOpenDocument: restart(useOpenDocument),
    usePairAgainCardStore: restart(usePairAgainCardStore),
    usePcReachStore: restart(usePcReachStore),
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
    useStartupHoldStore: restart(useStartupHoldStore),
    useTalkBack: restart(useTalkBack),
    useUndecidedStore: restart(useUndecidedStore),
    useUnreachableSignStore: restart(useUnreachableSignStore),
    useUnsavedRepliesStore: restart(useUnsavedRepliesStore),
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
    // Measured from what the PC adds to New chat, so the demo starts without it.
    useNewChatRoomStore: () => {
        const { room } = useNewChatRoomStore.getState();
        useNewChatRoomStore.setState({ room: null });
        return () => useNewChatRoomStore.setState({ room });
    },
    usePushStore: keep(usePushStore),
    useResourceChoices: keep(useResourceChoices),
    // A save that failed before the demo is retried after it, never into the demo's memory.
    useSaveFailedStore: () => {
        const { retries } = useSaveFailedStore.getState();
        useSaveFailedStore.setState({ retries: {} });
        return () => useSaveFailedStore.setState((now) => ({ retries: { ...retries, ...now.retries } }));
    },
};

/** Every step runs, whatever an earlier one did; the errors come back, logged. */
function runAll(steps: Record<string, () => void>): unknown[] {
    return Object.entries(steps).flatMap(([name, step]) => {
        try {
            step();
            return [];
        } catch (error) {
            console.error(`Clearing the app's state failed at ${name}`, error);
            return [error];
        }
    });
}

/** Stops what runs, then clears. Exported for its test. */
export const CLEARING: Record<string, () => void> = {
    readAloud: () => useReadAloudStore.getState().stop(),
    talkBack: stopTalkBack,
    pcAudio: stopPcAudio,
    // Before the turns: a question let go of ends its send, whose text must not come back on the other side.
    consentAsks: cancelConsentAsks,
    turns: dropAllTurns,
    modelQuestion: () => useModelNeededStore.getState().settle(false),
    modelLoad: () => usePickLoadStore.getState().clear(),
    ...CLEARED_STORES,
    modelChecks: forgetModelChecks,
    promptDeadlines: forgetPromptDeadlines,
    settingsReturn: forgetSettingsReturn,
    settingsSection: () => rememberSection(null),
    unsettledMessages: forgetUnsettled,
    uploadedImages: forgetUploadedImages,
    unsavedDocuments: dropUnsavedDocuments,
    sheetDrafts: sheetDrafts.reset,
    sheets: sheetStore.reset,
};

function sweepFiles(): void {
    try {
        sweepTempFiles();
    } catch (error) {
        console.error('Clearing temporary files failed; the next launch clears them', error);
    }
}

let putBack: Record<string, () => void> = {};

/** Throws, with everything as it was, when a part of the app's state can't be cleared: the demo must not show it. */
export function enterDemoState(): void {
    holdAppStorage();
    const failures = runAll(
        Object.fromEntries(
            Object.entries(RESTORED_STORES).map(([name, set]) => [
                name,
                () => {
                    putBack[name] = set();
                },
            ]),
        ),
    );
    failures.push(...runAll(CLEARING));
    sweepFiles();
    if (failures.length === 0) {
        useLastChatStore.getState().remember(GARDEN_CHAT);
        return;
    }
    leaveDemoState();
    throw failures[0];
}

/** Always ends with the person's choices back and storage released; that comes last, so putting a choice back is never taken for a new one to save. */
export function leaveDemoState(): void {
    leaveSide();
    runAll(CLEARING);
    sweepFiles();
    runAll(putBack);
    putBack = {};
    releaseAppStorage();
}
