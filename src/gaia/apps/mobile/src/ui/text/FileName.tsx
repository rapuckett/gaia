// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useRef, useState, type ComponentRef, type Ref } from 'react';
import { useWindowDimensions, View, type LayoutChangeEvent, type Text as RNText } from 'react-native';
import { isolate, stripIsolates } from '@webui/i18n/registry';
import { useDirection } from '@/i18n/useT';
import { contentDir } from './direction';
import type { Weight } from '../theme/fonts';
import type { Tone } from '../theme/tone';
import { typeScale, type TypeRole } from '../tokens/type';
import { cutName, nameWidth } from './cutName';
import { a11yVisibility } from '../theme/a11y';
import { maxScaleFor, Text, type TextProps } from './Text';

export interface FileNameProps extends Pick<TextProps, 'align' | 'accessibilityRole' | 'accessibilityLabel' | 'testID' | 'compact' | 'maxScale'> {
    /** The whole name; it is what a screen reader hears. */
    children: string;
    lines?: 1 | 2;
    /** A folder's name, which reads in the direction of its first letter. */
    folder?: boolean;
    role?: TypeRole;
    weight?: Weight;
    tone?: Tone;
    /** Told whether the name had to be cut, so a screen can show it whole elsewhere. */
    onCut?: (cut: boolean) => void;
    ref?: Ref<ComponentRef<typeof RNText>>;
}

// Far wider than any screen, so the hidden copy of the name is laid out at its own width.
const UNBOUNDED = 10000;

interface Size {
    /** The box's width: what the row gives the whole name. */
    room?: number;
    /** The whole name's own width on one line. */
    natural?: number;
    /** There is a layout to read, so the name's own width is coming. */
    measurable?: boolean;
}

const same = (a: number | undefined, b: number | undefined) => a === b || (a !== undefined && b !== undefined && Math.abs(a - b) < 1);
const widthOf = (node: unknown) => (node as { offsetWidth?: number } | null)?.offsetWidth || undefined;

/**
 * A file or folder name on `lines` lines at every text size, cut in the middle with its extension kept. Cut by measured width before the
 * first paint, and again whenever its row's room changes.
 */
export function FileName({ children, lines = 1, folder, role = 'body', weight, tone, onCut, compact, maxScale, accessibilityLabel, ...rest }: FileNameProps) {
    const { fontScale } = useWindowDimensions();
    const name = stripIsolates(children);
    // A file name reads left to right in every language, its extension at the right end; a folder's follows its first letter.
    const own = contentDir(name, 'ltr');
    const fenced = useDirection() === 'rtl' || name !== children || own === 'rtl';
    const box = useRef<ComponentRef<typeof View>>(null);
    const ruler = useRef<ComponentRef<typeof RNText>>(null);
    const [size, setSize] = useState<Size>({});
    // After every render, before it is painted: a sibling or a text style may have changed the room or the name's width.
    useLayoutEffect(() => {
        const room = widthOf(box.current);
        if (!room) return;
        const natural = widthOf(ruler.current);
        setSize((was) => (was.measurable && same(was.room, room) && same(was.natural, natural) ? was : { measurable: true, room, natural }));
    });
    // A pane resized around it renders nothing here; only layout says so.
    const onLayout = (e: LayoutChangeEvent) => {
        const room = e.nativeEvent.layout.width;
        if (room) setSize((was) => (same(was.room, room) ? was : { ...was, room }));
    };

    const scale = Math.min(fontScale, maxScale ?? maxScaleFor(role, compact) ?? fontScale);
    const font = { size: typeScale[role] * scale, heavy: !!weight && weight !== 'regular' };
    const { room, natural, measurable } = size;
    const whole = room === undefined || (measurable && natural === undefined) || (natural !== undefined && natural <= room + 1);
    // A one-line name measured wider than its room is cut even where the estimate says it fits: the web would cut off its end.
    const tight = lines === 1 && natural !== undefined ? nameWidth(name, font) - 1 : Infinity;
    const fitted = whole ? null : cutName(name, Math.min(room - 2, tight), font, lines);
    const cut = !!fitted?.cut;
    useLayoutEffect(() => {
        if (room !== undefined) onCut?.(cut);
    }, [room, cut, onCut]);

    const shown = (line: string) => (fenced ? isolate(line, folder ? own : 'ltr') : line);
    const text = { role, weight, compact, maxScale, verbatim: true };
    return (
        // The spacer, not the drawn text, sizes the box, so a cut name's box still widens when its row gives it more.
        <View ref={box} onLayout={onLayout} style={{ flexShrink: 1, minWidth: 0, maxWidth: '100%', overflow: 'hidden' }} testID="file-name-box">
            {natural !== undefined ? <View style={{ width: natural, maxWidth: '100%', height: 0 }} /> : null}
            {measurable ? (
                <View
                    style={{ position: 'absolute', width: UNBOUNDED, alignItems: 'flex-start', opacity: 0 }}
                    pointerEvents="none"
                    {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}
                >
                    <Text {...text} ref={ruler} numberOfLines={1} largeLines={1}>
                        {shown(name)}
                    </Text>
                </View>
            ) : null}
            <Text {...rest} {...text} tone={tone} numberOfLines={lines} largeLines={lines} ellipsize="middle" accessibilityLabel={accessibilityLabel ?? (cut ? name : undefined)}>
                {(fitted?.text ?? [name]).map(shown).join('\n')}
            </Text>
        </View>
    );
}
