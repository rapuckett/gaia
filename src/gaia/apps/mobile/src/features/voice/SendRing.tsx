// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { AUTO_SEND_MS } from './dictation';

const SIZE = 44;
const STROKE = 3;

/** A ring that fills over the pause countdown; `fraction` holds it part-way instead, for still shots. */
export function RingFill({ color, fraction }: { color: string; fraction?: number }) {
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        if (fraction !== undefined) return;
        const began = Date.now();
        const timer = setInterval(() => setElapsed(Math.min(AUTO_SEND_MS, Date.now() - began)), 50);
        return () => clearInterval(timer);
    }, [fraction]);
    const filled = fraction ?? elapsed / AUTO_SEND_MS;
    const r = (SIZE - STROKE) / 2;
    const c = 2 * Math.PI * r;
    return (
        <View testID="dictation-send-ring">
            <Svg width={SIZE} height={SIZE}>
                <Circle cx={SIZE / 2} cy={SIZE / 2} r={r} stroke={color} strokeWidth={STROKE} fill="none" strokeLinecap="round" strokeDasharray={`${c * filled} ${c}`} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
            </Svg>
        </View>
    );
}
