// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AUTO_SEND_MS } from './dictation';

/** The ring sits `GAP` outside the button it traces. */
export const RING_GAP = 4;
const STROKE = 2.5;

/** A rounded rect starting at top center and running clockwise, so the fill begins there in either direction of text. */
export function outline(button: { width: number; height: number }, buttonRadius: number): { d: string; length: number; width: number; height: number } {
    const s = STROKE / 2;
    const w = button.width + 2 * RING_GAP;
    const h = button.height + 2 * RING_GAP;
    const r = Math.max(0, Math.min(buttonRadius + RING_GAP - s, (Math.min(w, h) - STROKE) / 2));
    const ex = w - s;
    const ey = h - s;
    const length = 2 * (ex - s - 2 * r) + 2 * (ey - s - 2 * r) + 2 * Math.PI * r;
    const d = [
        `M ${w / 2} ${s}`,
        `H ${ex - r}`,
        `A ${r} ${r} 0 0 1 ${ex} ${s + r}`,
        `V ${ey - r}`,
        `A ${r} ${r} 0 0 1 ${ex - r} ${ey}`,
        `H ${s + r}`,
        `A ${r} ${r} 0 0 1 ${s} ${ey - r}`,
        `V ${s + r}`,
        `A ${r} ${r} 0 0 1 ${s + r} ${s}`,
        'Z',
    ].join(' ');
    return { d, length, width: w, height: h };
}

/** The ring that fills around the labeled button, at its own width and height, over the pause countdown; `fraction` holds it part-way instead, for still shots. */
export function RingFill({ color, track, button, buttonRadius, fraction }: { color: string; track: string; button: { width: number; height: number }; buttonRadius: number; fraction?: number }) {
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        if (fraction !== undefined) return;
        const began = Date.now();
        const timer = setInterval(() => setElapsed(Math.min(AUTO_SEND_MS, Date.now() - began)), 50);
        return () => clearInterval(timer);
    }, [fraction]);
    const filled = fraction ?? elapsed / AUTO_SEND_MS;
    const { d, length, width, height } = outline(button, buttonRadius);
    return (
        <View testID="dictation-send-ring" style={{ direction: 'ltr' }}>
            <Svg width={width} height={height}>
                <Path d={d} stroke={track} strokeWidth={STROKE} fill="none" />
                <Path d={d} stroke={color} strokeWidth={STROKE} fill="none" strokeLinecap="round" strokeDasharray={`${length * filled} ${length}`} />
            </Svg>
        </View>
    );
}
