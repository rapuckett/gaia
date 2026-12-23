// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { EyesMood, EyesPhase } from '@webui/utils/gaiaEyes';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, type Text as RNText } from 'react-native';

import { useT } from '@/i18n/useT';
import { GaiaEyes } from '@/features/chat/eyes/GaiaEyes';
import { useKeyboardHeight } from '@/features/new-chat/startEyesState';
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
    // The tallest the title has been, so a title that grows to a second line doesn't push the lede down.
    const [reserved, setReserved] = useState(0);
    const announced = useRef(title);

    useEffect(() => {
        focusNode(titleRef.current);
    }, []);

    // A title that changes within a step is announced once, politely; focus stays where the reader is.
    useEffect(() => {
        if (announced.current === title) return;
        announced.current = title;
        AccessibilityInfo.announceForAccessibility(title);
    }, [title]);

    return (
        <Stack gap="sm">
            <Presence show={!keyboardUp} kind="height">
                <Swap keyed={state}>
                    <GaiaEyes state={state} still={reduced} scale={EYES_SCALE} tone={state === 'wait' ? 'waiting' : 'idle'} />
                </Swap>
            </Presence>
            <Swap keyed={title} style={{ minHeight: reserved }}>
                <Text
                    ref={titleRef}
                    role="title"
                    weight="semibold"
                    accessibilityRole="header"
                    testID="setup-title"
                    onTextLayout={(e) => {
                        const h = e.nativeEvent.lines.reduce((sum, l) => sum + l.height, 0);
                        setReserved((r) => Math.max(r, Math.ceil(h)));
                    }}
                >
                    {title}
                </Text>
            </Swap>
            {children}
        </Stack>
    );
}

/** A screen's head from its pure description: the title, the eyes and the line under it, in the app's words. */
export function StepHead({ head }: { head: Head }) {
    const t = useT();
    return (
        <SetupHead title={t(head.title, head.params)} eyes={head.eyes}>
            <Presence show={!!head.lede} kind="height">
                <Swap keyed={head.lede ?? ''}>
                    <Text tone="secondary">{head.lede ? t(head.lede) : ''}</Text>
                </Swap>
            </Presence>
        </SetupHead>
    );
}
