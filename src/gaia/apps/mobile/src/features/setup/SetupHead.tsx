// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { EyesMood, EyesPhase } from '@webui/utils/gaiaEyes';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import type { Text as RNText } from 'react-native';

import { useT } from '@/i18n/useT';
import { GaiaEyes } from '@/features/chat/eyes/GaiaEyes';
import { useKeyboardHeight } from '@/features/new-chat/startEyes';
import { Presence, Stack, Swap, Text, useMotion } from '@/ui';

import type { Head } from './heads';
import { focusNode } from './setupScroll';

/** What the eyes act out: a phase plays on, a mood plays once and holds. */
export type HeadEyes = { phase: EyesPhase } | { mood: EyesMood };

/** Same size as the start screen's eyes. */
const EYES_SCALE = 3;

/**
 * The top of every setup screen: GAIA's eyes acting out the step, one plain sentence, and a short line under it.
 * The eyes fold away while the keyboard is up, the title takes screen-reader focus when the step appears, and
 * Reduce Motion holds the eyes on their last frame.
 */
export function SetupHead({ title, eyes, children }: { title: string; eyes: HeadEyes; children?: ReactNode }) {
    const keyboardUp = useKeyboardHeight() > 0;
    const titleRef = useRef<ComponentRef<typeof RNText>>(null);
    const { reduced } = useMotion();
    const state = 'phase' in eyes ? eyes.phase : eyes.mood;

    useEffect(() => {
        focusNode(titleRef.current);
    }, []);

    return (
        <Stack gap="sm">
            <Presence show={!keyboardUp} kind="height">
                <Swap keyed={state}>
                    <GaiaEyes state={state} still={reduced} scale={EYES_SCALE} tone={state === 'wait' ? 'waiting' : 'idle'} />
                </Swap>
            </Presence>
            <Text ref={titleRef} role="title" weight="semibold" accessibilityRole="header" testID="setup-title">{title}</Text>
            {children}
        </Stack>
    );
}

/** A screen's head from its pure description: the title, the eyes and the line under it, in the app's words. */
export function StepHead({ head }: { head: Head }) {
    const t = useT();
    return (
        <SetupHead title={t(head.title, head.params)} eyes={head.eyes}>
            {head.lede ? <Text tone="secondary">{t(head.lede)}</Text> : null}
        </SetupHead>
    );
}
