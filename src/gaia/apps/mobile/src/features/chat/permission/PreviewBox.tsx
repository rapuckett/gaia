// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useWindowDimensions, View, type ViewProps } from 'react-native';

import { isMessageKey } from '@webui/i18n/registry';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { pluralCategory } from '@/i18n/plural';
import { useDirection, useT, type Translate } from '@/i18n/useT';
import { SCROLL_FADE_WIDTH, Surface, Text, useTheme, VScrollFade, type ScrollWindow } from '@/ui';
import { lineHeightOf } from '@/ui/text/Text';

import { afterDrawn } from './afterDrawn';
import { Measured, RemeasureContext, type Remeasure, type Span } from './Measured';

/** The least the box shows of a longer text, in lines. */
const MIN_LINES = 3;

/** Lines of what runs that must have been in view before anything can allow it. */
const LEAD_LINES = 2;

/** A stretch of the content, in points from its top: `from`-`to` clear of the faded edges, `top`-`bottom` with them. */
interface Range {
    from: number;
    to: number;
    top: number;
    bottom: number;
}
const NO_WINDOW: ScrollWindow = { content: 0, view: 0, above: 0, below: 0, dragged: false };

/** The part of the box its page shows, in points from the box's top; null until the page is laid out. */
export interface BoxPart {
    from: number;
    to: number;
}
const WHOLE_BOX: BoxPart = { from: 0, to: Infinity };
/** Where a page that can scroll the box out of view tells which part of it shows. */
export interface BoxPartStore {
    get(): BoxPart | null;
    set(part: BoxPart): void;
    subscribe(onChange: () => void): () => void;
}
export function boxPartStore(): BoxPartStore {
    let part: BoxPart | null = null;
    const listeners = new Set<() => void>();
    return {
        get: () => part,
        set: (next) => {
            if (part?.from === next.from && part.to === next.to) return;
            part = next;
            listeners.forEach((tell) => tell());
        },
        subscribe: (onChange) => {
            listeners.add(onChange);
            return () => listeners.delete(onChange);
        },
    };
}
/** Unset on the card, which is always whole. */
export const BoxPartContext = createContext<BoxPartStore | null>(null);
const wholeBox = () => WHOLE_BOX;
const neverChanges = () => () => undefined;

/** What shows of the content: the points along an edge with more past it are faded, and the page may cut the box off. */
function shownIn({ above, below, view }: ScrollWindow, part: BoxPart | null): Range | null {
    // The border is above the first point.
    const from = part ? Math.max(0, part.from - 1) : 0;
    const to = part ? part.to - 1 : 0;
    if (to <= from || (view > 0 && from >= view)) return null;
    const cut = to < view;
    const bottom = cut ? above + to : below > 0 ? above + view : Infinity;
    return {
        from: Math.max(above > 0 ? above + SCROLL_FADE_WIDTH : 0, from > 0 ? above + from : 0),
        to: Math.min(bottom, below > 0 ? above + view - SCROLL_FADE_WIDTH : Infinity),
        top: above + from,
        bottom,
    };
}
const both = (a: Range | null, b: Range | null): Range | null => a && b && ({ from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) });
/** Steps that left nothing out between them add up; after a jump only where it landed counts. */
const join = (was: Range | null, now: Range | null): Range | null => (!now ? was : was && now.top <= was.bottom && now.bottom >= was.top ? both(was, now) : now);

/** `measuring`: not laid out yet, so nothing is known to be in view. `scroll`: the first lines of what runs still have to be scrolled to. */
export type LeadView = 'measuring' | 'scroll' | 'seen';
/** Where the first unseen line is: further along inside the box, or above or below what its page shows. */
export type Toward = 'box' | 'up' | 'down';

/** Where a part to see is, and in it the text its label is for. */
interface LeadSpan extends Span {
    text?: Span & { code: boolean };
}
/** Where what runs starts: its part of the preview, and the rows inside that part that must each be seen, by id. Null until laid out; absent when there is none. */
interface LeadSpans {
    part?: LeadSpan | null;
    rows: Readonly<Record<string, LeadSpan | null>>;
}
const PART = 'part';
const OWN = 'own-';
const WHOLE = 'whole-';
const sameSpan = (a: Span | null | undefined, b: Span | null | undefined) => a === b || (!!a && !!b && a.y === b.y && a.height === b.height);
const sameLead = (a: LeadSpan | null | undefined, b: LeadSpan | null | undefined) => sameSpan(a, b) && sameSpan(a?.text, b?.text);
const LeadContext = createContext<((which: string, at: LeadSpan | null | undefined) => void) | null>(null);
const LeadTextContext = createContext<((at: LeadSpan['text'] | null) => void) | null>(null);
const InPartContext = createContext(false);

/**
 * Marks what runs, or is sent or saved, among the preview's notes. `row` marks one thing to see inside a part that is itself marked, and
 * `own` one beside that part, straight in the preview's own stack: its first lines, or `whole`. `name` tells it apart in tests.
 */
export function Lead({ row, own, whole, name, children }: { row?: boolean; own?: boolean; whole?: boolean; name?: string; children: ReactNode }) {
    const inPart = useContext(InPartContext);
    const reportAll = useContext(LeadContext);
    // A row outside the part would stand in for it.
    const report = row && !inPart ? null : reportAll;
    const id = useId();
    const which = row || own ? `${own ? OWN : ''}${whole ? WHOLE : ''}${id}` : PART;
    // Kept here, so reporting again after being hidden needs no new layout event.
    const at = useRef<Span | null>(null);
    // Null until its label's text is laid out; absent when it has none.
    const text = useRef<LeadSpan['text'] | null>(undefined);
    const tell = useCallback(() => report?.(which, at.current && text.current !== null ? { ...at.current, text: text.current } : null), [report, which]);
    const onText = useCallback((now: LeadSpan['text'] | null) => {
        text.current = now;
        tell();
    }, [tell]);
    useLayoutEffect(() => {
        tell();
        return () => report?.(which, undefined);
    }, [tell, report, which]);
    return (
        <Measured
            onMeasured={(now) => {
                at.current = now;
                tell();
            }}
            testID={report ? `perm-lead-${name ?? (own ? 'own' : row ? 'row' : 'part')}` : undefined}
        >
            <LeadTextContext.Provider value={row || own ? onText : null}>{row || own ? children : <InPartContext.Provider value>{children}</InPartContext.Provider>}</LeadTextContext.Provider>
        </Measured>
    );
}

/** A box around some of what is marked: each `Lead` in it is placed by where the box is, and unknown until the box is laid out. */
export function LeadBox({ children, ...view }: ViewProps & { children: ReactNode }) {
    const report = useContext(LeadContext);
    const box = useRef<Span | null>(null);
    const inside = useRef(new Map<string, LeadSpan | null>());
    const tell = useCallback((which: string, at: LeadSpan | null) => report?.(which, at && box.current ? { ...at, y: box.current.y + at.y } : null), [report]);
    const onInside = useCallback(
        (which: string, at: LeadSpan | null | undefined) => {
            if (at === undefined) {
                inside.current.delete(which);
                report?.(which, undefined);
                return;
            }
            inside.current.set(which, at);
            tell(which, at);
        },
        [report, tell],
    );
    return (
        <Measured
            {...view}
            onMeasured={(now) => {
                box.current = now;
                inside.current.forEach((at, which) => tell(which, at));
            }}
        >
            <LeadContext.Provider value={report ? onInside : null}>{children}</LeadContext.Provider>
        </Measured>
    );
}

/** The text under a label in a `Lead`, straight in its stack: its own first lines are waited for, however tall the label is. `code`: set as code. */
export function LeadText({ code = false, children }: { code?: boolean; children: ReactNode }) {
    const report = useContext(LeadTextContext);
    const at = useRef<LeadSpan['text'] | null>(null);
    useLayoutEffect(() => {
        report?.(at.current);
        return () => report?.(undefined);
    }, [report]);
    return (
        <Measured
            onMeasured={(now) => {
                at.current = { ...now, code };
                report?.(at.current);
            }}
            testID={report ? 'perm-lead-text' : undefined}
        >
            {children}
        </Measured>
    );
}

/** The preview's sizes at the person's text size: a line of its code, a labelled value's first lines, and the least height it is worth showing at. */
export function usePreviewSizes(maxScale: number): { line: number; min: number; row: number } {
    const { type, space } = useTheme();
    const { fontScale } = useWindowDimensions();
    const rtl = useDirection() === 'rtl';
    const scale = Math.min(fontScale, maxScale);
    const line = lineHeightOf(type.caption, 'caption', rtl) * scale;
    // A label over the first lines of its value, which is set larger.
    const row = line + LEAD_LINES * (space.xs + lineHeightOf(type.label, 'label', rtl) * scale);
    // Its lines, the count under them, the padding and the border.
    return { line, row, min: Math.ceil((MIN_LINES + 1) * line + 2 * space.sm + 2) };
}

/** How many lines are still below, in the language's own plural form. */
export function moreLines(t: Translate, n: number): string {
    const form = `msg.moreLines.${pluralCategory(t.locale, n)}`;
    return t.bare(isMessageKey(form) ? form : 'msg.moreLines.other', { n });
}

/**
 * What the call does, wrapped, scrolling inside `maxHeight` with a count of the lines still below. The count has its own
 * strip under the text, kept while the text overflows, so reaching the end moves nothing. While a text is still being drawn, `drawing` is all its lines.
 * With `cut` the text is only a beginning, whose lines would be the wrong count, so there is none.
 * `onLeadView` is told whether the first lines of what runs are in view, or were read or dragged past; a scroll nobody made
 * doesn't count. Null once the box is gone. `onNeeds` is told the height that holds everything that must be seen, without scrolling the box.
 * While `paused` something is over the box: nothing in it counts as in view, and what was read before stays read until `since` changes.
 */
export function PreviewBox({ maxHeight, line, maxScale, drawing = 0, cut = false, paused = false, since = 0, onContent, onNeeds, onLeadView, children }: { maxHeight: number; line: number; maxScale: number; drawing?: number; cut?: boolean; paused?: boolean; since?: number; onContent?(height: number): void; onNeeds?(height: number): void; onLeadView?(view: LeadView | null, toward: Toward | null): void; children: ReactNode }) {
    const t = useT();
    const { colors, space } = useTheme();
    const { row: leadRow } = usePreviewSizes(maxScale);
    // A phone rounds each row up to its own pixels, which adds up over a long text.
    const [rowH, setRowH] = useState(0);
    const codeRow = Math.max(line, rowH);
    const [win, setWin] = useState<ScrollWindow>(NO_WINDOW);
    // What has been in view long enough to read, or was dragged past.
    const [covered, setCovered] = useState<Range | null>(null);
    const last = useRef(NO_WINDOW);
    const lastPart = useRef<BoxPart | null>(null);
    const page = useContext(BoxPartContext);
    const part = useSyncExternalStore(page?.subscribe ?? neverChanges, page?.get ?? wholeBox, page?.get ?? wholeBox);
    const hidden = useRef(paused);
    useLayoutEffect(() => {
        hidden.current = paused;
    }, [paused]);
    const onWindow = useCallback(
        (now: ScrollWindow) => {
            const was = last.current;
            last.current = now;
            const shows = page ? page.get() : WHOLE_BOX;
            setWin(now);
            // A new layout puts the text elsewhere.
            if (was.content !== now.content || was.view !== now.view) setCovered(null);
            // With the page moved too, only where it comes to rest counts.
            else if (now.dragged && !hidden.current && shows === lastPart.current) setCovered((c) => join(c, both(shownIn(was, shows), shownIn(now, shows))));
            lastPart.current = shows;
            // Not laid out yet is not a height of nothing.
            if (now.content > 0) onContent?.(now.content + 2);
        },
        [onContent, page],
    );
    const leadAt = useRef<LeadSpans>({ rows: {} });
    const [lead, setLead] = useState<LeadSpans>({ rows: {} });
    const onLead = useCallback((which: string, at: LeadSpan | null | undefined) => {
        const { part: was, rows } = leadAt.current;
        if (sameLead(which === PART ? was : rows[which], at)) return;
        if (which === PART) leadAt.current = { rows, part: at };
        else {
            const { [which]: _, ...others } = rows;
            leadAt.current = { part: was, rows: at === undefined ? others : { ...others, [which]: at } };
        }
        setLead(leadAt.current);
        // What was read was read somewhere else.
        setCovered(null);
    }, []);
    const [remeasure] = useState<Remeasure>(() => new Set());
    const bodyAt = useRef<Span | null>(null);
    const [body, setBody] = useState<Span | null>(null);
    const onBody = useCallback((now: Span) => {
        if (sameSpan(bodyAt.current, now)) return;
        bodyAt.current = now;
        setBody(now);
        setCovered(null);
        remeasure.forEach((measure) => measure());
    }, [remeasure]);
    // A turned phone or another text size moves everything in the box, before any of it says where to.
    const { width, height, fontScale } = useWindowDimensions();
    const sizes = [width, height, fontScale, line, maxScale].join();
    const [sizedFor, setSizedFor] = useState(sizes);
    if (sizedFor !== sizes) {
        setSizedFor(sizes);
        setCovered(null);
    }
    // The scroller reports its content and its own height apart from the parts inside.
    const measured = part !== null && body !== null && (win.content > 0 ? win.view > 0 : body.height <= 1);
    const now = useMemo(() => shownIn(win, part), [win, part]);
    // Once read, scrolling on doesn't unread it.
    const [read, setRead] = useState<readonly string[]>([]);
    const [readSince, setReadSince] = useState(since);
    if (readSince !== since) {
        setReadSince(since);
        setRead([]);
        setCovered(null);
    }
    // Any layout that moves what runs starts the wait again.
    useEffect(() => {
        if (!measured || paused) return undefined;
        return afterDrawn(APPROVAL_ARM_MS, () => setCovered((c) => join(c, now)), () => { setCovered(null); setRead([]); });
    }, [measured, paused, since, now, lead, body, sizes]);
    let view: LeadView = 'measuring';
    let toward: Toward | null = null;
    let needs = 0;
    const strip = Math.ceil(line) + space.xs;
    const rows = Object.entries(lead.rows);
    if (measured && lead.part !== null && rows.every(([, at]) => at !== null)) {
        const top = space.sm + (lead.part?.y ?? 0);
        const span = (id: string, start: number, height: number, room: number) => ({ id, start, end: start + Math.min(height, room) });
        const code = LEAD_LINES * codeRow;
        // An argument's name may wrap above its first lines.
        const listed = Math.max(leadRow, (2 + LEAD_LINES) * codeRow);
        const rowSpan = ([id, at]: [string, LeadSpan | null], from: number) => {
            const text = at?.text;
            const room = id.includes(WHOLE) ? Infinity : text ? text.y + Math.min(text.height, text.code ? code : leadRow - line) : listed;
            return span(id, from + (at?.y ?? 0), at?.height ?? 0, room);
        };
        const inPart = rows.filter(([id]) => !id.startsWith(OWN));
        const needed = [
            ...rows.filter(([id]) => id.startsWith(OWN)).map((it) => rowSpan(it, space.sm)),
            ...(inPart.length
                ? inPart.map((it) => rowSpan(it, top))
                : lead.part
                  ? [span(PART, top, lead.part.height, code)]
                  : [{ id: PART, start: 0, end: Math.min(body?.height ?? 0, space.sm + code) }]),
        ].sort((a, b) => a.start - b.start);
        if (win.content > 0) needs = Math.min(win.content, Math.ceil(Math.max(...needed.map(({ end }) => end)) + SCROLL_FADE_WIDTH + strip)) + 2;
        const holds = (r: Range | null, { start, end }: { start: number; end: number }) => r !== null && r.from <= start + 1 && r.to >= end - 1;
        const unread = needed.filter(({ id }) => !read.includes(id));
        const nowRead = sizedFor === sizes && readSince === since ? unread.filter((it) => holds(covered, it)) : [];
        if (nowRead.length) setRead([...read, ...nowRead.map(({ id }) => id)]);
        const unseen = unread.find((it) => !nowRead.includes(it) && !holds(now, it));
        view = unseen ? 'scroll' : 'seen';
        if (unseen) {
            // One read in steps goes on from where it was left.
            const next = covered && covered.from <= unseen.start + 1 && covered.to > unseen.start ? covered.to : unseen.start;
            const inBox = shownIn(win, WHOLE_BOX);
            toward = !page || !part || !inBox || next < inBox.from - 1 || next >= inBox.to ? 'box' : next - win.above < part.from ? 'up' : 'down';
        }
    }
    useLayoutEffect(() => {
        onLeadView?.(view, toward);
    }, [onLeadView, view, toward]);
    useLayoutEffect(() => () => onLeadView?.(null, null), [onLeadView]);
    useLayoutEffect(() => {
        if (needs > 0) onNeeds?.(needs);
    }, [onNeeds, needs]);
    const inner = maxHeight - 2;
    const overflows = !cut && (drawing > 0 || win.content > inner + 1);
    // The bottom padding isn't a line, nor is what the fade leaves of one.
    // While parts still arrive, counted from what has passed: what is below grows with each part.
    const left = drawing > 0 ? drawing - (win.above + win.view - space.sm) / codeRow : (win.below - space.sm) / codeRow;
    const lines = overflows ? Math.max(0, Math.ceil(left - 0.25)) : 0;
    return (
        <Surface tone="recessed" radius="sm" border testID="perm-preview-box">
            <View
                aria-hidden
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                onLayout={(e) => setRowH(e.nativeEvent.layout.height)}
                style={{ position: 'absolute', opacity: 0 }}
                testID="perm-preview-row"
            >
                <Text role="caption" mono unjoined maxScale={maxScale}>
                    0
                </Text>
            </View>
            <VScrollFade maxHeight={overflows ? inner - strip : inner} background={colors.bgRecessed} onWindow={onWindow} scrollsToFocus={false} testID="perm-preview">
                <Measured style={{ padding: space.sm }} onMeasured={onBody} testID="perm-preview-content">
                    <RemeasureContext.Provider value={remeasure}>
                        <LeadContext.Provider value={onLead}>{children}</LeadContext.Provider>
                    </RemeasureContext.Provider>
                </Measured>
            </VScrollFade>
            {overflows ? (
                <View style={{ height: strip, paddingHorizontal: space.sm }} testID="perm-preview-more">
                    {lines > 0 ? (
                        <Text role="caption" tone="secondary" weight="medium" maxScale={maxScale} numberOfLines={1}>
                            {moreLines(t, lines)}
                        </Text>
                    ) : null}
                </View>
            ) : null}
        </Surface>
    );
}
