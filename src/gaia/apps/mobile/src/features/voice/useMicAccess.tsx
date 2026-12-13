// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { MicDeniedCard, MicExplainer } from './MicAccess';
import { micPermission as defaultPermission, type MicPermission, type MicStatus } from './micPermission';
import { timedStep, voiceStep } from './voiceSteps';

/** `granted`: go on. `dismissed`: the person chose Not now, on the explainer or the denied card. `denied`: the system prompt was refused but can be asked again. */
export type MicOutcome = 'granted' | 'dismissed' | 'denied';

type Shown = 'explainer' | 'blocked' | null;

export interface MicAccess {
    /** Starts the flow for a mic tap: resolves with the outcome once the explainer, prompt or denied card has run its course. */
    ask(): Promise<MicOutcome>;
    /** The explainer or the denied card to render in place of the screen, or null. */
    element: ReactNode;
    /** Android back on the card: the same as Not now. */
    dismiss(): void;
}

/**
 * The microphone gate for the composer's Dictate button and voice mode. Undetermined, or denied while Android can
 * still ask, shows the explainer and then the system prompt; blocked shows the denied card, which ends in `granted` (back from Settings) or `dismissed`. After a trip to Settings
 * the permission is checked once on return, and `onGranted` runs if it is on now.
 */
export function useMicAccess({ onGranted, permission = defaultPermission, os }: { onGranted?: () => void; permission?: MicPermission; os?: 'ios' | 'android' } = {}): MicAccess {
    const [shown, setShown] = useState<Shown>(null);
    const [busy, setBusy] = useState(false);
    const pending = useRef<{ resolve: (o: MicOutcome) => void; reject: (e: unknown) => void } | null>(null);
    const granted = useRef(onGranted);
    useEffect(() => {
        granted.current = onGranted;
    });

    const settle = useCallback((outcome: MicOutcome) => {
        pending.current?.resolve(outcome);
        pending.current = null;
    }, []);

    const afterStatus = useCallback(
        (status: MicStatus): MicOutcome | null => {
            if (status === 'blocked') {
                setShown('blocked');
                return null;
            }
            if (status === 'granted') {
                setShown(null);
                return 'granted';
            }
            setShown(null);
            return 'denied';
        },
        [],
    );

    const ask = useCallback(async (): Promise<MicOutcome> => {
        const status = await timedStep('micStatus', permission.get());
        voiceStep('mic', 'status', { status });
        if (status === 'granted') return 'granted';
        settle('dismissed');
        if (status === 'blocked') setShown('blocked');
        else setShown('explainer');
        return new Promise<MicOutcome>((resolve, reject) => {
            pending.current = { resolve, reject };
        });
    }, [permission, settle]);

    const onContinue = useCallback(async () => {
        setBusy(true);
        try {
            const status = await permission.request();
            voiceStep('mic', 'requested', { status });
            const outcome = afterStatus(status);
            if (outcome) settle(outcome);
        } catch (e) {
            setShown(null);
            pending.current?.reject(e);
            pending.current = null;
        } finally {
            setBusy(false);
        }
    }, [permission, afterStatus, settle]);

    const onNotNow = useCallback(() => {
        setShown(null);
        settle('dismissed');
    }, [settle]);

    const closeCard = useCallback(() => {
        setShown(null);
        settle('dismissed');
    }, [settle]);

    const openSettings = useCallback(() => {
        permission.openSettings().catch((e: unknown) => console.error("Couldn't open this app's page in the phone's Settings", e));
    }, [permission]);

    // Back from Settings: look once, and carry on only if it is on now.
    useEffect(() => {
        if (shown !== 'blocked') return;
        let left = AppState.currentState !== 'active';
        const sub = AppState.addEventListener('change', (state) => {
            if (state !== 'active') {
                left = true;
                return;
            }
            if (!left) return;
            left = false;
            permission
                .get()
                .then((status) => {
                    if (status !== 'granted') return;
                    setShown(null);
                    settle('granted');
                    granted.current?.();
                })
                .catch((e: unknown) => console.error("Couldn't check the microphone permission", e));
        });
        return () => sub.remove();
    }, [shown, permission, settle]);

    const element =
        shown === 'explainer' ? (
            <MicExplainer os={os} onContinue={() => void onContinue()} onNotNow={onNotNow} busy={busy} />
        ) : shown === 'blocked' ? (
            <MicDeniedCard os={os} onOpenSettings={openSettings} onNotNow={closeCard} />
        ) : null;

    return { ask, element, dismiss: shown === 'blocked' ? closeCard : onNotNow };
}
