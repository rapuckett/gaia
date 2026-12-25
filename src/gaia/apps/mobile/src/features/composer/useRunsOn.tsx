// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useState, type ReactNode } from 'react';

import { isolate, ref } from '@webui/i18n/registry';
import { lostModelShort } from '@webui/utils/lostModel';

import { useActiveModel } from '@/data';
import { useT } from '@/i18n/useT';
import { OFFLINE_MODELS, type OfflineModelKey } from '@/features/offline/modelFiles';
import { useNextChatPlace, usePlaceSwitch } from '@/features/offline/placeSwitch';

import type { ComposerOptions } from './composerOptions';
import { useRunModeSheet } from './RunModeChip';
import { activeRunMode } from './runModes';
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
    // A chat on this phone reads nothing from the PC until the sheet opens.
    const active = useActiveModel({ enabled: place.where !== 'phone' }).data;
    const cross = usePlaceSwitch();
    const t = useT();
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
                        if (key !== place.model) void cross.switchModel(key);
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
    const mode = activeRunMode(active);
    const gone = !model && active?.lost ? `${isolate(active.lost.name, 'ltr')} · ${lostModelShort(t, active.lost)}` : null;
    const unplaced = gone ?? (!model && !mode && active?.model ? active.display_name || active.model : null);
    const openSheet = setOpen;
    const option = useMemo<RunsOn['option']>(() => {
        const onOpen = () => openSheet(true);
        if (unplaced) return { place: null, model: unplaced, onOpen };
        return {
            // A reference, so the English half of an Arabic line words the place in English too.
            place: model ? ref('mobileApp.composer.runsOnPhone', { model: isolate(OFFLINE_MODELS[model].name, 'ltr') }) : mode ? ref('mobileApp.composer.runsOnPlace', { mode: ref(`runMode.${mode}`) }) : ref('env.notKnownYet'),
            onOpen,
        };
    }, [model, mode, unplaced, openSheet]);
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
