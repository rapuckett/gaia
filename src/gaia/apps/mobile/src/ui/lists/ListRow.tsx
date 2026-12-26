// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Icon } from '../controls/Icon';
import { Pressable, PRESSABLE_MIN_SIZE } from '../controls/Pressable';
import { Check } from '../icons';
import { Row } from '../layout/layout';
import { Presence } from '../motion/Presence';
import { FileName } from '../text/FileName';
import { FirstLine } from '../text/FirstLine';
import { useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';
import type { Tone } from '../theme/tone';

export interface ListRowProps {
    title: string;
    subtitle?: string;
    /** `danger` for a failed state such as "1 not sent". */
    subtitleTone?: Tone;
    /** A status word (a colored line) between the title and the subtitle. */
    statusLine?: ReactNode;
    /** A third caption line under the subtitle. */
    detail?: string;
    detailTone?: Tone;
    leading?: ReactNode;
    trailing?: ReactNode;
    /** A mark on the title's line, at its end, inside the row's press target. */
    accessory?: ReactNode;
    onPress?: () => void;
    onLongPress?: () => void;
    selected?: boolean;
    /** Draws the accent focus ring; only for focus that came from a hardware keyboard, never a touch. */
    keyboardFocus?: boolean;
    /** A choice row: `false` keeps the check's column empty so labels line up, `true` draws the check. Leave unset for any other row. */
    checked?: boolean;
    titleLines?: number;
    /** For long user content (a chat title): the lines it keeps at large sizes, where other titles show in full. */
    titleLargeLines?: number;
    /** For a title in the person's own words: at large text it takes the row's whole width, and the leading mark and the trailing control go on a line under the text. */
    wideTitle?: boolean;
    /** The words of the row's status, on a `wideTitle` row at large text: where they fit on one line, the leading mark goes before them and the trailing control after. */
    statusText?: string;
    /** `middle` draws the title as a file name: `titleLines` lines at every text size, cut in the middle with the extension kept. */
    titleEllipsize?: 'tail' | 'middle';
    /** With `middle`: the title is a folder's name. */
    titleFolder?: boolean;
    /** Where the title stops growing with the person's text size: for navigation labels. */
    titleMaxScale?: number;
    /** Let a long subtitle wrap to this many lines instead of truncating. */
    subtitleLines?: number;
    /** Semibold title, e.g. an unread chat. */
    emphasized?: boolean;
    accessibilityLabel?: string;
    testID?: string;
}

const MIN_HEIGHT = 48;
/** A character's average width as a share of the type size, rounded up. */
const CHARACTER_WIDTH = 0.55;
/** The leading mark and the gap after it. */
const MARK_WIDTH = 28;

/** Reports the pressable's pressed look up to the row, so the highlight covers the trailing control too. */
function PressMirror({ highlight, onChange }: { highlight: boolean; onChange: (held: boolean) => void }) {
    useEffect(() => {
        onChange(highlight);
        return () => onChange(false);
    }, [highlight, onChange]);
    return null;
}

export function ListRow({
    title,
    subtitle,
    subtitleTone = 'muted',
    statusLine,
    detail,
    detailTone = 'muted',
    leading,
    trailing,
    accessory,
    onPress,
    onLongPress,
    selected,
    keyboardFocus,
    checked,
    titleLines = 1,
    titleLargeLines,
    wideTitle,
    statusText,
    titleEllipsize,
    titleFolder,
    titleMaxScale,
    subtitleLines = 1,
    emphasized,
    accessibilityLabel,
    testID,
}: ListRowProps) {
    const { colors, space, type } = useTheme();
    const { width, fontScale } = useWindowDimensions();
    // What sits under an inline status line, which the trailing control stands above.
    const [underStatus, setUnderStatus] = useState(0);
    const [held, setHeld] = useState(false);
    // The whole row height stays tappable: the pressable grows to the trailing control's height.
    const [trailingHeight, setTrailingHeight] = useState(0);
    const [contentHeight, setContentHeight] = useState(0);
    const pressable = !!onPress || !!onLongPress;
    const largeText = useLargeText();
    const below = !!wideTitle && largeText;
    // Room the trailing control takes at the end of the status line.
    const reserve = trailing ? PRESSABLE_MIN_SIZE + space.sm : 0;
    // Judged from the length, so a row never changes height once it is drawn.
    const inline = below && !!statusText && statusText.length * type.caption * fontScale * CHARACTER_WIDTH <= width - 2 * space.lg - MARK_WIDTH - reserve;
    const split = pressable && !!trailing;
    // A control taller than the title's line overflows it evenly, so it stays centered on the first line.
    const tail = trailing && below ? (
        <View testID="list-row-trailing">{trailing}</View>
    ) : trailing ? (
        <FirstLine role="ui" maxScale={titleMaxScale} markHeight={trailingHeight}>
            <View testID="list-row-trailing" onLayout={(e) => setTrailingHeight(e.nativeEvent.layout.height)}>{trailing}</View>
        </FirstLine>
    ) : null;
    const rowHeight = Math.max(MIN_HEIGHT, (trailing && !below ? trailingHeight : 0) + 2 * space.sm);
    const status = statusLine ? <Presence kind="height" show>{statusLine}</Presence> : null;
    const subtitleLine = subtitle ? (
        <Text role="caption" tone={subtitleTone} numberOfLines={subtitleLines}>
            {subtitle}
        </Text>
    ) : null;
    const notes = (
        <>
            {statusLine || !inline ? subtitleLine : null}
            {detail ? (
                <Text role="caption" tone={detailTone}>
                    {detail}
                </Text>
            ) : null}
        </>
    );
    const text = (
        // A row that isn't pressable keeps its label on the text block, so a trailing control stays a stop of its own.
        <View
            style={below ? undefined : { flex: 1, minWidth: 0 }}
            {...(!pressable && accessibilityLabel ? { accessible: true, accessibilityLabel } : null)}
        >
            {titleEllipsize === 'middle' ? (
                <FileName role="ui" weight={selected || emphasized ? 'semibold' : 'medium'} lines={titleLines > 1 ? 2 : 1} folder={titleFolder} maxScale={titleMaxScale}>
                    {title}
                </FileName>
            ) : (
                <Text role="ui" weight={selected || emphasized ? 'semibold' : 'medium'} numberOfLines={titleLines} largeLines={titleLargeLines} wholeWords={titleLargeLines !== undefined} ellipsize={titleEllipsize} maxScale={titleMaxScale}>
                    {title}
                </Text>
            )}
            {inline ? null : status}
            {inline ? null : notes}
        </View>
    );
    const content = below ? (
        <View testID="list-row-wide">
            {text}
            {/* As tall as the trailing control, which lies over its end. */}
            {inline ? (
                <>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, minHeight: PRESSABLE_MIN_SIZE, paddingEnd: reserve }} testID="list-row-status">
                        {leading ? <FirstLine role="caption">{leading}</FirstLine> : null}
                        <View style={{ flex: 1, minWidth: 0 }}>{status ?? subtitleLine}</View>
                    </View>
                    <View onLayout={(e) => setUnderStatus(e.nativeEvent.layout.height)}>{notes}</View>
                </>
            ) : leading || trailing ? (
                <View style={{ minHeight: PRESSABLE_MIN_SIZE, justifyContent: 'center', alignItems: 'flex-start' }}>{leading}</View>
            ) : null}
        </View>
    ) : (
        <Row gap="md" align="start">
            {checked !== undefined ? (
                <FirstLine role="ui" maxScale={titleMaxScale}>
                    <View testID="list-row-check" style={{ width: 16 }}>
                        {checked ? (
                            <View testID="list-row-check-mark">
                                <Icon icon={Check} size="sm" tone="accent" />
                            </View>
                        ) : null}
                    </View>
                </FirstLine>
            ) : leading ? (
                <FirstLine role="ui" maxScale={titleMaxScale}>{leading}</FirstLine>
            ) : null}
            {text}
            {accessory ? <View style={{ flexShrink: 0 }}><FirstLine role="ui" maxScale={titleMaxScale}>{accessory}</FirstLine></View> : null}
            {tail && !split ? <View style={{ flexShrink: 0 }}>{tail}</View> : null}
        </Row>
    );
    // A split row's content is centered in the surface, so the trailing control drops by the same slack to meet its first line.
    const slack = !below && contentHeight > 0 ? Math.max(0, (rowHeight - 2 * space.sm - contentHeight) / 2) : 0;
    const surface = {
        minHeight: rowHeight,
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
        backgroundColor: selected ? colors.bgActive : 'transparent',
        justifyContent: 'center',
    } as const;
    const body = <View style={surface}>{content}</View>;
    // Inset, since rows run edge to edge: a ring outside them would fall off the screen.
    const ring = keyboardFocus ? (
        <View
            pointerEvents="none"
            testID="list-row-focus-ring"
            style={{ position: 'absolute', top: 2, bottom: 2, start: 2, end: 2, borderWidth: 2, borderColor: colors.accent }}
        />
    ) : null;
    if (split) {
        // On iOS an accessible element hides its children, so the trailing control sits beside the pressable, not in it.
        return (
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'stretch',
                    paddingEnd: below ? 0 : space.lg,
                    gap: space.md,
                    backgroundColor: selected ? colors.bgActive : 'transparent',
                }}
            >
                <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                    <Pressable
                        onPress={onPress}
                        onLongPress={onLongPress}
                        accessibilityLabel={accessibilityLabel}
                        aria-selected={!!selected}
                        minSize={48}
                        testID={testID}
                    >
                        {({ highlight }) => (
                            <>
                                <PressMirror highlight={highlight} onChange={setHeld} />
                                <View style={{ ...surface, backgroundColor: 'transparent', paddingEnd: below ? space.lg : 0 }}>
                                    <View onLayout={(e) => setContentHeight(e.nativeEvent.layout.height)}>{content}</View>
                                </View>
                            </>
                        )}
                    </Pressable>
                </View>
                {/* Full height, so a control that overflows the line stays inside its parent's touch bounds below. */}
                <View
                    style={[
                        { flexShrink: 0, paddingBottom: space.sm, opacity: held ? 0.72 : 1 },
                        below ? { position: 'absolute', end: space.lg, bottom: inline ? underStatus : 0 } : { paddingTop: space.sm + slack },
                    ]}
                >
                    {tail}
                </View>
                {ring}
            </View>
        );
    }
    if (!onPress && !onLongPress) return <View testID={testID}>{body}{ring}</View>;
    return (
        <Pressable
            onPress={onPress}
            onLongPress={onLongPress}
            accessibilityLabel={accessibilityLabel}
            aria-selected={!!selected}
            minSize={48}
            testID={testID}
        >
            {body}
            {ring}
        </Pressable>
    );
}
