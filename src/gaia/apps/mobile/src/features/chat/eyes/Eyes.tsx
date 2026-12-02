// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { EYES_GLYPHS, LONGEST_MOOD_MS, type EyesGlyph, type EyesMood, type EyesPhase } from '@webui/utils/gaiaEyes';
import type { MessageKey } from '@webui/i18n/registry';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { useT } from '@/i18n/useT';

import { GaiaEyes } from './GaiaEyes';

/** The eyes at work on `phase`, in a step's icon spot. */
export function LiveEyes({ phase }: { phase: EyesPhase }) {
    return <GaiaEyes state={phase} />;
}

export const isGlyph = (value: string): value is EyesGlyph => (EYES_GLYPHS as readonly string[]).includes(value);

/** What the eyes became once GAIA answered: the brain says nothing; a reaction says it in words. */
export function SettledGlyph({ glyph }: { glyph: EyesGlyph }) {
    const t = useT();
    if (glyph === 'brain') return <GaiaEyes state="brain" still />;
    return (
        <View accessible accessibilityRole="image" accessibilityLabel={t(`eyes.glyph.${glyph}` as MessageKey)}>
            <GaiaEyes state={glyph} still />
        </View>
    );
}

/** GAIA's reaction to her own reply, played once in a reply with no steps to carry it, then gone. */
export function MoodEyes({ mood }: { mood: EyesMood }) {
    const [over, setOver] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => setOver(true), LONGEST_MOOD_MS);
        return () => clearTimeout(timer);
    }, []);
    return over ? null : <GaiaEyes state={mood} />;
}
