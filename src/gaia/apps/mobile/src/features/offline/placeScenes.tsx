// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef } from 'react';
import { View, useWindowDimensions } from 'react-native';

import type { ActiveModel, ProviderModel, ProviderSummary, RunModesView } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { ChatDrawerContent } from '@/features/chats/ChatDrawerContent';
import { useRunsOn } from '@/features/composer/useRunsOn';
import { NewChatScreen } from '@/features/new-chat/NewChatScreen';
import RunMode from '@/features/settings/panes/RunMode';
import { Screen, ScreenBannerProvider } from '@/ui';

import { useNextChatPlace, usePlaceSwitch } from './placeSwitch';

export type PlaceView = 'sheet' | 'confirmPhone' | 'confirmPc' | 'newChat' | 'drawer' | 'settings';

const noop = () => undefined;

/** The fake PC's model for these scenes: Gemma on Local. */
const PLACE_ACTIVE_MODEL: ActiveModel = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, inference_remote: false, is_default: true, downloaded: true };

const chat = (model: string, display_name: string, provider: 'local' | 'fireworks') => ({ model, display_name, provider, provider_name: null, default_model: model, default_display_name: display_name, customized: false });
const RUN_MODES: RunModesView = {
    active: 'local',
    modes: [
        { id: 'local', active: true, chat: chat('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B', 'local'), capabilities: [] },
        { id: 'cloud', active: false, chat: chat('accounts/fireworks/models/kimi-k2', 'Kimi K2', 'fireworks'), capabilities: [] },
    ],
};
const PROVIDERS: ProviderSummary[] = [
    { id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false },
    { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: '', configured: true, blocked: false },
];
const GEMMA: ProviderModel = { id: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', context_length: 131072, downloaded: true, labels: [], rank: null, note: null, evidence: null, available: true, size_gb: 8.5, support: 'verified' };

/** The fake PC these scenes run on: Gemma on Local, Kimi K2 on Cloud. */
export function placeSceneClient() {
    return createFakeClient({
        activeModel: PLACE_ACTIVE_MODEL,
        runModes: RUN_MODES,
        providers: { providers: PROVIDERS, lemonade_error: null },
        providerModels: { local: { provider: 'local', models: [GEMMA] }, fireworks: { provider: 'fireworks', models: [] } },
    });
}

/** The model sheet as a PC chat opens it, with all three places. */
function SheetScene() {
    const runsOn = useRunsOn({ place: { where: 'pc' } });
    const opened = useRef(false);
    useEffect(() => {
        if (opened.current) return;
        opened.current = true;
        runsOn.open();
    }, [runsOn]);
    return (
        <Screen banner={null}>
            {runsOn.sheet}
        </Screen>
    );
}

/** The question crossing places asks: to this phone from a PC chat, or back to the PC from a chat on the phone. */
function ConfirmScene({ to }: { to: 'phone' | 'pc' }) {
    const cross = usePlaceSwitch();
    const asked = useRef(false);
    useEffect(() => {
        if (asked.current) return;
        asked.current = true;
        void (to === 'phone' ? cross.toPhone('small') : cross.toPc(noop));
    }, [cross, to]);
    return <Screen banner={null}>{cross.sheet}</Screen>;
}

function NewChatScene() {
    useEffect(() => {
        useNextChatPlace.getState().choose('small');
        return () => useNextChatPlace.getState().clear();
    }, []);
    return <NewChatScreen onOpen={noop} onChooseDocuments={noop} initialText="" />;
}

function DrawerScene() {
    // The drawer fills the window, as it does in the navigator; without a height its list collapses.
    const { height } = useWindowDimensions();
    return (
        <ScreenBannerProvider banner={null}>
            <View style={{ height }}>
                <ChatDrawerContent onSelect={noop} onClose={noop} onNewChat={noop} />
            </View>
        </ScreenBannerProvider>
    );
}

/** `/dev/offline` scenes for where a chat runs, on a fake PC and the fake engine. */
export function PlaceScene({ view }: { view: PlaceView }) {
    switch (view) {
        case 'sheet':
            return <SheetScene />;
        case 'confirmPhone':
            return <ConfirmScene to="phone" />;
        case 'confirmPc':
            return <ConfirmScene to="pc" />;
        case 'newChat':
            return <NewChatScene />;
        case 'drawer':
            return <DrawerScene />;
        case 'settings':
            return (
                <Screen scroll banner={null} scrollTestID="place-settings-scroll">
                    <RunMode />
                </Screen>
            );
    }
}
