// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useState, type ReactNode } from 'react';

import { isolate } from '@webui/i18n/registry';

import { useActiveModel } from '@/data';
import { OFFLINE_MODELS, type OfflineModelKey } from '@/features/offline/modelFiles';
import { useOfflineStore } from '@/features/offline/offlineStore';
import { useNextChatPlace, usePlaceSwitch } from '@/features/offline/placeSwitch';
import { useT } from '@/i18n/useT';

import type { ComposerOptions } from './composerOptions';
import { useRunModeSheet } from './RunModeChip';
import type { PhonePlace } from './RunModeMenu';

/** Where the chat the sheet opens from runs: a PC chat, an on-device chat on its model, or New chat with its chosen place. */
export type RunsOnWhere = { where: 'pc' } | { where: 'phone'; model: OfflineModelKey } | { where: 'newChat'; model: OfflineModelKey | null };

export interface RunsOn {
    /** The + menu's "Runs on" row. */
    option: NonNullable<ComposerOptions['runsOn']>;
    /** Opens the model sheet. */
    open: () => void;
    /** The model sheet and its confirmations; render once. */
    sheet: ReactNode;
}

/**
 * The + menu's "Runs on" row and the model sheet it opens: PC models by place, then the models on this phone. Choosing across
 * places asks first and starts a new chat (New chat only sets its place); the chat being left stays where it is.
 */
export function useRunsOn({ place = { where: 'pc' }, sessionId, turnRunning }: { place?: RunsOnWhere; sessionId?: string; turnRunning?: boolean } = {}): RunsOn {
    const t = useT();
    // A chat on this phone reads nothing from the PC until the sheet opens.
    const active = useActiveModel({ enabled: place.where !== 'phone' }).data;
    const cross = usePlaceSwitch();
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);
    const model = place.where === 'pc' ? null : place.model;
    const phone: PhonePlace =
        place.where === 'pc'
            ? {
                  current: null,
                  onChoose: (key) => {
                      close();
                      void cross.toPhone(key);
                  },
              }
            : place.where === 'phone'
              ? {
                    current: place.model,
                    onChoose: (key) => {
                        close();
                        // Within this phone: no question, the next reply uses it.
                        if (key !== place.model) void useOfflineStore.getState().begin(key);
                    },
                    beforePc: (go) => {
                        close();
                        void cross.toPc(go);
                    },
                }
              : {
                    current: place.model,
                    onChoose: (key) => {
                        close();
                        useNextChatPlace.getState().choose(key);
                    },
                    beforePc: (go) => {
                        useNextChatPlace.getState().choose(null);
                        go();
                    },
                };
    const menu = useRunModeSheet({ sessionId, turnRunning, phone, control: { open, setOpen } });
    const mode = active?.model ? (active.remote ? 'cloud' : 'local') : null;
    const openSheet = setOpen;
    const option = useMemo(
        () => ({
            place: model ? t('mobileApp.composer.runsOnPhone', { model: isolate(OFFLINE_MODELS[model].name, 'ltr') }) : mode ? t('mobileApp.composer.runsOnPlace', { mode: t(`runMode.${mode}`) }) : t('env.notKnownYet'),
            onOpen: () => openSheet(true),
        }),
        [model, mode, t, openSheet],
    );
    return {
        option,
        open: () => openSheet(true),
        sheet: (
            <>
                {menu.sheet}
                {cross.sheet}
            </>
        ),
    };
}
