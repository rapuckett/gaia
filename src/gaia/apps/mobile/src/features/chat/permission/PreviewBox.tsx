// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { useDirection, useT } from '@/i18n/useT';
import { SCROLL_FADE_WIDTH, Surface, Text, useTheme, VScrollFade, type ScrollWindow } from '@/ui';
import { lineHeightOf } from '@/ui/text/Text';

import { Measured, type Span } from './Measured';

/** The least the box shows of a longer text, in lines. */
const MIN_LINES = 3;

/** Lines of what runs that must have been in view before anything can allow it. */
const LEAD_LINES = 2;
/** A row is a value under its label, set larger than the caption lines the box counts in; code is those lines. */
const LEAD_LINE_ROOM = 1.25;

/** A stretch of the content, in points from its top: `from`-`to` clear of the faded edges, `top`-`bottom` with them. */
interface Range {
    from: number;
    to: number;
    top: number;
    bottom: number;
}
const NO_WINDOW: ScrollWindow = { content: 0, view: 0, above: 0, below: 0, dragged: false };
/** What shows in the box: the points along an edge with more past it are faded. */
function shownIn({ above, below, view }: ScrollWindow): Range {
    const bottom = below > 0 ? above + view : Infinity;
    return { from: above > 0 ? above + SCROLL_FADE_WIDTH : 0, to: bottom - (below > 0 ? SCROLL_FADE_WIDTH : 0), top: above, bottom };
}
const both = (a: Range, b: Range): Range => ({ from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) });
/** Steps that left nothing out between them add up; after a jump only where it landed counts. */
const join = (was: Range | null, now: Range): Range => (was && now.top <= was.bottom && now.bottom >= was.top ? both(was, now) : now);

/** `measuring`: not laid out yet, so nothing is known to be in view. `scroll`: the first lines of what runs still have to be scrolled to. */
export type LeadView = 'measuring' | 'scroll' | 'seen';

/** Where what runs starts: its part of the preview, and its row inside that part when notes come first. Null until laid out; absent when there is none. */
interface LeadSpans {
    part?: Span | null;
    row?: Span | null;
}
const sameSpan = (a: Span | null | undefined, b: Span | null | undefined) => a === b || (!!a && !!b && a.y === b.y && a.height === b.height);
const LeadContext = createContext<((which: keyof LeadSpans, at: Span | null | undefined) => void) | null>(null);

/** Marks what runs, or is sent or saved, among the preview's notes. `row` marks it inside a part that is itself marked. */
export function Lead({ row, children }: { row?: boolean; children: ReactNode }) {
    const report = useContext(LeadContext);
    const which = row ? 'row' : 'part';
    // Kept here, so reporting again after being hidden needs no new layout event.
    const at = useRef<Span | null>(null);
    useLayoutEffect(() => {
        report?.(which, at.current);
        return () => report?.(which, undefined);
    }, [report, which]);
    return (
        <Measured
            onMeasured={(now) => {
                at.current = now;
                report?.(which, now);
            }}
            testID={report ? `perm-lead-${which}` : undefined}
        >
            {children}
        </Measured>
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
 * `onLeadView` is told whether the first lines of what runs are in view, or were read or dragged past; a scroll nobody made
 * doesn't count. Null once the box is gone.
 */
export function PreviewBox({ maxHeight, line, maxScale, undrawn = 0, onContent, onLeadView, children }: { maxHeight: number; line: number; maxScale: number; undrawn?: number; onContent?(height: number): void; onLeadView?(view: LeadView | null): void; children: ReactNode }) {
    const t = useT();
    const { colors, space } = useTheme();
    const [win, setWin] = useState<ScrollWindow>(NO_WINDOW);
    // What has been in view long enough to read, or was dragged past.
    const [covered, setCovered] = useState<Range | null>(null);
    const last = useRef(NO_WINDOW);
    const onWindow = useCallback(
        (now: ScrollWindow) => {
            const was = last.current;
            last.current = now;
            setWin(now);
            // A new layout puts the text elsewhere.
            if (was.content !== now.content || was.view !== now.view) setCovered(null);
            else if (now.dragged) setCovered((c) => join(c, both(shownIn(was), shownIn(now))));
            onContent?.(now.content + 2);
        },
        [onContent],
    );
    const leadAt = useRef<LeadSpans>({});
    const [lead, setLead] = useState<LeadSpans>({});
    const onLead = useCallback((which: keyof LeadSpans, at: Span | null | undefined) => {
        if (sameSpan(leadAt.current[which], at)) return;
        leadAt.current = { ...leadAt.current, [which]: at };
        setLead(leadAt.current);
        // What was read was read somewhere else.
        setCovered(null);
    }, []);
    const bodyAt = useRef<Span | null>(null);
    const [body, setBody] = useState<Span | null>(null);
    const onBody = useCallback((now: Span) => {
        if (sameSpan(bodyAt.current, now)) return;
        bodyAt.current = now;
        setBody(now);
        setCovered(null);
    }, []);
    // A turned phone or another text size moves everything in the box, before any of it says where to.
    const { width, height, fontScale } = useWindowDimensions();
    const sizes = [width, height, fontScale, line, maxScale].join();
    const [sizedFor, setSizedFor] = useState(sizes);
    if (sizedFor !== sizes) {
        setSizedFor(sizes);
        setCovered(null);
    }
    // The scroller reports its content and its own height apart from the parts inside.
    const measured = body !== null && (win.content > 0 ? win.view > 0 : body.height <= 1);
    const now = useMemo(() => shownIn(win), [win]);
    // Any layout that moves what runs starts the wait again.
    useEffect(() => {
        if (!measured) return undefined;
        const timer = setTimeout(() => setCovered((c) => join(c, now)), APPROVAL_ARM_MS);
        return () => clearTimeout(timer);
    }, [measured, now, lead, body, sizes]);
    // Once read, scrolling on doesn't unread it.
    const [read, setRead] = useState(false);
    let view: LeadView = 'measuring';
    if (measured && lead.part !== null && lead.row !== null) {
        const room = LEAD_LINES * line * (lead.row ? LEAD_LINE_ROOM : 1);
        const start = lead.part ? space.sm + lead.part.y + (lead.row?.y ?? 0) : 0;
        const end = lead.part ? start + Math.min((lead.row ?? lead.part).height, room) : Math.min(body.height, space.sm + room);
        const holds = (r: Range | null) => r !== null && r.from <= start + 1 && r.to >= end - 1;
        const wasRead = sizedFor === sizes && holds(covered);
        if (!read && wasRead) setRead(true);
        view = read || wasRead || holds(now) ? 'seen' : 'scroll';
    }
    useLayoutEffect(() => {
        onLeadView?.(view);
    }, [onLeadView, view]);
    useLayoutEffect(() => () => onLeadView?.(null), [onLeadView]);
    const inner = maxHeight - 2;
    const overflows = undrawn > 0 || win.content > inner + 1;
    const strip = Math.ceil(line) + space.xs;
    // The bottom padding isn't a line.
    const lines = overflows ? Math.max(0, Math.ceil((win.below - space.sm) / line)) + undrawn : 0;
    return (
        <Surface tone="recessed" radius="sm" border testID="perm-preview-box">
            <VScrollFade maxHeight={overflows ? inner - strip : inner} background={colors.bgRecessed} onWindow={onWindow} scrollsToFocus={false} testID="perm-preview">
                <Measured style={{ padding: space.sm }} onMeasured={onBody} testID="perm-preview-content">
                    <LeadContext.Provider value={onLead}>{children}</LeadContext.Provider>
                </Measured>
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
