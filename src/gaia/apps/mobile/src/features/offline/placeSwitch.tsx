// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { create } from 'zustand';

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';

import { useConfirmSheet } from '../setup/sheets/ConfirmSheet';
import { OFFLINE_MODELS, type OfflineModelKey } from './modelFiles';
import { useOfflineStore } from './offlineStore';

/** The /offline route's params: `resume` keeps the conversation on screen instead of starting a new one. */
export const OFFLINE_RESUME = { pathname: '/offline', params: { resume: '1' } } as const;

interface NextChatPlace {
    /** The on-device model New chat will start on; null for the PC. */
    phone: OfflineModelKey | null;
    /** The person picked the place; until then New chat may start on the phone when no PC is there. */
    chosen: boolean;
    choose(phone: OfflineModelKey | null): void;
    clear(): void;
}

/** Where the next new chat runs; a choice in New chat's picker only sets this, it never moves a chat. */
export const useNextChatPlace = create<NextChatPlace>((set) => ({
    phone: null,
    chosen: false,
    choose: (phone) => set({ phone, chosen: true }),
    clear: () => set({ phone: null, chosen: false }),
}));

/** Starts a new chat on this phone with this model and opens it; nothing from a PC chat goes with it. */
export function startPhoneChat(router: { push(href: typeof OFFLINE_RESUME): void }, key: OfflineModelKey, first?: string): void {
    void useOfflineStore.getState().begin(key, first);
    router.push(OFFLINE_RESUME);
}

/**
 * Crossing places always asks first, and the chat being left stays where it is: `toPhone` starts a new chat on this phone,
 * `toPc` makes the PC choice and opens New chat on the PC; `switchModel` changes the phone's model. Render `sheet` once.
 */
export function usePlaceSwitch() {
    const t = useT();
    const router = useRouter();
    const { ask, sheet } = useConfirmSheet();
    const toPhone = useCallback(
        async (key: OfflineModelKey) => {
            const ok = await ask({
local: true,
                title: t('mobileApp.models.switchToPhone.title'),
                body: [t('mobileApp.models.switchToPhone.body', { model: isolate(OFFLINE_MODELS[key].name, 'ltr') })],
                confirmLabel: t('mobileApp.models.switchToPhone.confirm'),
                cancelLabel: t('modelMenu.cancel'),
            });
            if (ok) startPhoneChat(router, key);
            return ok;
        },
        [ask, router, t],
    );
    const toPc = useCallback(
        async (go: () => void) => {
            const ok = await ask({
local: true,
                title: t('mobileApp.models.switchToPc.title'),
                body: [t('mobileApp.models.switchToPc.body')],
                confirmLabel: t('mobileApp.models.switchToPc.confirm'),
                cancelLabel: t('modelMenu.cancel'),
            });
            if (!ok) return false;
            useNextChatPlace.getState().choose(null);
            go();
            router.replace('/new');
            return true;
        },
        [ask, router, t],
    );
    /** Another model within this phone: the engine holds one chat, so a chat with messages asks before it is cleared. */
    const switchModel = useCallback(
        async (key: OfflineModelKey) => {
            if (useOfflineStore.getState().messages.length > 0) {
                const ok = await ask({
local: true,
                    title: t('mobileApp.models.switchPhoneModel.title', { model: isolate(OFFLINE_MODELS[key].name, 'ltr') }),
                    body: [t('mobileApp.models.switchPhoneModel.body')],
                    confirmLabel: t('mobileApp.models.switchPhoneModel.confirm'),
                    cancelLabel: t('modelMenu.cancel'),
                });
                if (!ok) return false;
            }
            await useOfflineStore.getState().begin(key);
            return true;
        },
        [ask, t],
    );
    return { toPhone, toPc, switchModel, sheet };
}
