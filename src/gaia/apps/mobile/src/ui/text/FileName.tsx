// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useRef, useState, type ComponentRef, type Ref } from 'react';
import { useWindowDimensions, View, type Text as RNText } from 'react-native';
import { isolate, stripIsolates } from '@webui/i18n/registry';
import { useDirection } from '@/i18n/useT';
import type { Weight } from '../theme/fonts';
import type { Tone } from '../theme/tone';
import { typeScale, type TypeRole } from '../tokens/type';
import { cutName } from './cutName';
import { maxScaleFor, Text, type TextProps } from './Text';

export interface FileNameProps extends Pick<TextProps, 'align' | 'accessibilityRole' | 'accessibilityLabel' | 'testID' | 'compact' | 'maxScale'> {
    /** The whole name; it is what a screen reader hears. */
    children: string;
    lines?: number;
    role?: TypeRole;
    weight?: Weight;
    tone?: Tone;
    /** Told whether the name had to be cut, so a screen can show it whole elsewhere. */
    onCut?: (cut: boolean) => void;
    ref?: Ref<ComponentRef<typeof RNText>>;
}

// Wider than any line, so while measuring the box takes all the room its row can give it, not just the name's width.
const PROBE = 'M'.repeat(200);

/** A file name on `lines` lines at every text size, cut in the middle with its extension kept. Cut by measured width before the first paint. */
export function FileName({ children, lines = 1, role = 'body', weight, tone, onCut, compact, maxScale, accessibilityLabel, ...rest }: FileNameProps) {
    const { width, fontScale } = useWindowDimensions();
    const name = stripIsolates(children);
    // A right-to-left app keeps a Latin name in its own order; a caller's isolate is kept too.
    const fenced = useDirection() === 'rtl' || name !== children;
    const key = `${width}|${fontScale}|${lines}|${role}|${name}`;
    const box = useRef<ComponentRef<typeof View>>(null);
    const [measured, setMeasured] = useState<{ key: string; room?: number | null } | null>(null);
    const current = measured?.key === key ? measured : null;
    useLayoutEffect(() => {
        if (current?.room !== undefined) return;
        const room = (box.current as unknown as { offsetWidth?: number } | null)?.offsetWidth;
        // No layout to read (a test) leaves the whole name to the platform's own middle cut, and so does a box that measures nothing.
        if (current) setMeasured({ key, room: room || null });
        else if (room) setMeasured({ key });
    }, [key, current]);

    const scale = Math.min(fontScale, maxScale ?? maxScaleFor(role, compact) ?? fontScale);
    const fitted = !current?.room ? null : cutName(name, current.room - 2, { size: typeScale[role] * scale, heavy: !!weight && weight !== 'regular' }, lines);
    const cut = !!fitted?.cut;
    const known = fitted !== null;
    useLayoutEffect(() => {
        if (known) onCut?.(cut);
    }, [known, cut, onCut]);

    const drawn = current && current.room === undefined ? PROBE : (fitted?.text ?? [name]).map((line) => (fenced ? isolate(line, 'ltr') : line)).join('\n');
    return (
        <View ref={box} style={{ flexShrink: 1, minWidth: 0, maxWidth: '100%' }}>
            <Text {...rest} role={role} weight={weight} tone={tone} compact={compact} maxScale={maxScale} verbatim numberOfLines={lines} largeLines={lines} ellipsize="middle" accessibilityLabel={accessibilityLabel ?? (cut ? name : undefined)}>
                {drawn}
            </Text>
        </View>
    );
}
