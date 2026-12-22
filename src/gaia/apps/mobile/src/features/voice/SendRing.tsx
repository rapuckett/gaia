// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AUTO_SEND_MS } from './dictation';

/** Send's own size; the ring traces its shape `GAP` outside it. */
const BUTTON = 44;
const GAP = 4;
const STROKE = 2.5;
export const RING_SIZE = BUTTON + 2 * GAP;

/** A rounded square starting at top center and running clockwise, so the fill begins there in either direction of text. */
function outline(buttonRadius: number): { d: string; length: number } {
    const s = STROKE / 2;
    const w = RING_SIZE;
    const r = Math.max(0, buttonRadius + GAP - s);
    const e = w - s;
    const length = 4 * (e - s - 2 * r) + 2 * Math.PI * r;
    const d = [
        `M ${w / 2} ${s}`,
        `H ${e - r}`,
        `A ${r} ${r} 0 0 1 ${e} ${s + r}`,
        `V ${e - r}`,
        `A ${r} ${r} 0 0 1 ${e - r} ${e}`,
        `H ${s + r}`,
        `A ${r} ${r} 0 0 1 ${s} ${e - r}`,
        `V ${s + r}`,
        `A ${r} ${r} 0 0 1 ${s + r} ${s}`,
        'Z',
    ].join(' ');
    return { d, length };
}

/** The ring that fills around Send over the pause countdown; `fraction` holds it part-way instead, for still shots. */
export function RingFill({ color, track, buttonRadius, fraction }: { color: string; track: string; buttonRadius: number; fraction?: number }) {
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        if (fraction !== undefined) return;
        const began = Date.now();
        const timer = setInterval(() => setElapsed(Math.min(AUTO_SEND_MS, Date.now() - began)), 50);
        return () => clearInterval(timer);
    }, [fraction]);
    const filled = fraction ?? elapsed / AUTO_SEND_MS;
    const { d, length } = outline(buttonRadius);
    return (
        <View testID="dictation-send-ring" style={{ direction: 'ltr' }}>
            <Svg width={RING_SIZE} height={RING_SIZE}>
                <Path d={d} stroke={track} strokeWidth={STROKE} fill="none" />
                <Path d={d} stroke={color} strokeWidth={STROKE} fill="none" strokeLinecap="round" strokeDasharray={`${length * filled} ${length}`} />
            </Svg>
        </View>
    );
}
