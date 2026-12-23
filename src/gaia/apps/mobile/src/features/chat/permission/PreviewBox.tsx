// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { useDirection, useT } from '@/i18n/useT';
import { SCROLL_FADE_WIDTH, Surface, Text, useTheme, VScrollFade } from '@/ui';
import { lineHeightOf } from '@/ui/text/Text';

/** The least the box shows of a longer text, in lines. */
const MIN_LINES = 3;

/** Lines of what runs that must have been in view before anything can allow it. */
const LEAD_LINES = 2;
/** A value under its label is set larger than the caption lines the box counts in. */
const LEAD_LINE_ROOM = 1.25;

interface Span {
    y: number;
    height: number;
}
/** Where what runs starts: its part of the preview, and its row inside that part when notes come first. */
interface LeadSpans {
    part: Span | null;
    row: Span | null;
}
const LeadContext = createContext<((which: keyof LeadSpans, at: Span | null) => void) | null>(null);

/** Marks what runs, or is sent or saved, among the preview's notes. `row` marks it inside a part that is itself marked. */
export function Lead({ row, children }: { row?: boolean; children: ReactNode }) {
    const report = useContext(LeadContext);
    const which = row ? 'row' : 'part';
    useLayoutEffect(() => () => report?.(which, null), [report, which]);
    return (
        <View
            onLayout={(e) => report?.(which, { y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })}
            testID={report ? `perm-lead-${which}` : undefined}
        >
            {children}
        </View>
    );
}

/** The preview's sizes at the person's text size: a line of its code, and the least height it is worth showing at. */
export function usePreviewSizes(maxScale: number): { line: number; min: number } {
    const { type, space } = useTheme();
    const { fontScale } = useWindowDimensions();
    const rtl = useDirection() === 'rtl';
    const line = lineHeightOf(type.caption, 'caption', rtl) * Math.min(fontScale, maxScale);
    // Its lines, the count under them, the padding and the border.
    return { line, min: Math.ceil((MIN_LINES + 1) * line + 2 * space.sm + 2) };
}

/**
 * What the call does, wrapped, scrolling inside `maxHeight` with a count of the lines still below. The count has its own
 * strip under the text, kept while the text overflows, so reaching the end moves nothing. `undrawn` lines count as below.
 * `onLeadSeen` is told whether the first lines of what runs are in view, or were scrolled past.
 */
export function PreviewBox({ maxHeight, line, maxScale, undrawn = 0, onContent, onLeadSeen, children }: { maxHeight: number; line: number; maxScale: number; undrawn?: number; onContent?(height: number): void; onLeadSeen?(seen: boolean): void; children: ReactNode }) {
    const t = useT();
    const { colors, space } = useTheme();
    const [seen, setSeen] = useState({ content: 0, below: 0 });
    const onHidden = useCallback(
        (content: number, below: number) => {
            setSeen({ content, below });
            onContent?.(content + 2);
        },
        [onContent],
    );
    const [lead, setLead] = useState<LeadSpans>({ part: null, row: null });
    const onLead = useCallback((which: keyof LeadSpans, at: Span | null) => setLead((was) => (was[which]?.y === at?.y && was[which]?.height === at?.height ? was : { ...was, [which]: at })), []);
    const starts = lead.part && space.sm + lead.part.y + (lead.row?.y ?? 0);
    const needed = lead.part && starts !== null ? starts + Math.min((lead.row ?? lead.part).height, LEAD_LINES * line * LEAD_LINE_ROOM) : 0;
    // While more is below, the last points above the edge are faded.
    const leadSeen = seen.below <= 0 || seen.content - seen.below - SCROLL_FADE_WIDTH >= needed - 1;
    useLayoutEffect(() => onLeadSeen?.(leadSeen), [onLeadSeen, leadSeen]);
    const inner = maxHeight - 2;
    const overflows = undrawn > 0 || seen.content > inner + 1;
    const strip = Math.ceil(line) + space.xs;
    // The bottom padding isn't a line.
    const lines = overflows ? Math.max(0, Math.ceil((seen.below - space.sm) / line)) + undrawn : 0;
    return (
        <Surface tone="recessed" radius="sm" border testID="perm-preview-box">
            <VScrollFade maxHeight={overflows ? inner - strip : inner} background={colors.bgRecessed} onHidden={onHidden} testID="perm-preview">
                <View style={{ padding: space.sm }}>
                    <LeadContext.Provider value={onLead}>{children}</LeadContext.Provider>
                </View>
            </VScrollFade>
            {overflows ? (
                <View style={{ height: strip, paddingHorizontal: space.sm }} testID="perm-preview-more">
                    {lines > 0 ? (
                        <Text role="caption" tone="secondary" weight="medium" maxScale={maxScale} numberOfLines={1}>
                            {t.bare(lines === 1 ? 'msg.moreLines.one' : 'msg.moreLines.other', { n: lines })}
                        </Text>
                    ) : null}
                </View>
            ) : null}
        </Surface>
    );
}
