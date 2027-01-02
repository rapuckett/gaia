// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { useLocaleStore } from '@/state/locale';

import { CARD_SCENES, CardScenes, type CardScene } from '@/features/chat/messages/CardScenes';
import { COMPARE_STATES, CompareGallery, type CompareState } from '@/features/chat/compare/CompareGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { MessagesGallery, type MessagesGalleryState } from '@/features/chat/messages/MessagesGallery';
import { FIXTURES } from '@/features/chat/messages/__fixtures__/messages';
import { SessionPanelGallery, type SessionPanelGalleryState } from '@/features/chat/session-panel/SessionPanelGallery';
import { TURN_SCENES, TurnScenes, type TurnScene } from '@/features/chat/messages/TurnScenes';
import { LIVE_SCENES, LiveScenes, type LiveScene } from '@/features/chat/messages/LiveScenes';
import { NEW_ROW_SCENES, NewRowScenes, type NewRowScene } from '@/features/chat/messages/NewRowScenes';
import { UIProvider } from '@/ui';

const OPEN_STATES = ['actions', 'delete', 'edit', 'drop', 'guided', 'guided-sets', 'images-one', 'images-four', 'images-viewer', 'images-long', 'images-failed', 'images-failed-viewer'];
const PANEL_STATES = ['loaded', 'runsOnCpp', 'runsOnPy', 'empty', 'error', 'notRunning', 'ctxMeasuring', 'ctxNormal', 'ctxEstimated', 'ctxFilling', 'ctxChat', 'ctxNoTurn', 'ctxAgentOld', 'ctxMeasureFailed', 'ctxSizePicker', 'ctxSizeWarn', 'ctxSizeWarnNoSummaries', 'ctxSizeReloading', 'envFolders', 'envRemove', 'envOffline', 'envFullWaiting', 'envFull', 'envEmpty', 'envWorkspace', 'envWorkspaceSandboxed', 'chgList', 'chgConfirm', 'chgConflict', 'chgPartial', 'chgOutside', 'chgGit', 'chgGitPr', 'chgGitUnchecked', 'chgPending', 'chgError', 'chgReview', 'chgOriginals', 'ansFull', 'ansPending', 'ansNoLive', 'ansLocal', 'ansError', 'outItems', 'outEmpty', 'envPick', 'envPickRefused', 'sp34', 'sp34Plain', 'sp34Session'];

function isState(state?: string): state is MessagesGalleryState {
    return !!state && (state in FIXTURES || OPEN_STATES.includes(state));
}

export default function MessagesGalleryRoute() {
    const { state, lang } = useLocalSearchParams<{ state?: string; lang?: string }>();
    useEffect(() => {
        if (!lang || !devGalleryEnabled()) return;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    if ((COMPARE_STATES as readonly string[]).includes(state ?? '')) return <KeyedScene sceneKey={state as string} scene={CompareGallery} props={{ state: state as CompareState }} />;
    if ((CARD_SCENES as readonly string[]).includes(state ?? '')) return <KeyedScene sceneKey={state as string} scene={CardScenes} props={{ state: state as CardScene }} />;
    if ((TURN_SCENES as readonly string[]).includes(state ?? '')) return <KeyedScene sceneKey={state as string} scene={TurnScenes} props={{ state: state as TurnScene }} />;
    if ((NEW_ROW_SCENES as readonly string[]).includes(state ?? '')) return <KeyedScene sceneKey={state as string} scene={NewRowScenes} props={{ state: state as NewRowScene }} />;
    if ((LIVE_SCENES as readonly string[]).includes(state ?? '')) return <KeyedScene sceneKey={state as string} scene={LiveScenes} props={{ state: state as LiveScene }} />;
    const panel = state?.startsWith('panel-') ? state.slice('panel-'.length) : undefined;
    if (panel && PANEL_STATES.includes(panel)) {
        return (
            <UIProvider>
                <SessionPanelGallery key={panel} state={panel as SessionPanelGalleryState} />
            </UIProvider>
        );
    }
    const fixture = isState(state) ? state : 'long';
    return (
        <UIProvider>
            <MessagesGallery key={fixture} state={fixture} />
        </UIProvider>
    );
}
