// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { useWindowDimensions, View, type ViewProps } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { isMessageKey } from '@webui/i18n/registry';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { pluralCategory } from '@/i18n/plural';
import { useDirection, useT, type Translate } from '@/i18n/useT';
import { Presence, SCROLL_FADE_WIDTH, Surface, Text, useTheme, VScrollFade, type ScrollWindow, type VScrollHandle } from '@/ui';
import { useScreenReader } from '@/platform/useScreenReader';
import { lineHeightOf } from '@/ui/text/Text';

import { afterDrawn } from './afterDrawn';
import { Content, ContentContext, Measured, RemeasureContext, UNPLACED, type ContentSpan, type Remeasure, type Span } from './Measured';

/** The least the box shows of a longer text, in whole lines. */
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

/** The part of the box, or of the notes under it, that the page shows, in points from its top; null until the page is laid out. */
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
    /** Scrolls the page to these points of it. */
    reveal(from: number, to: number): void;
    onReveal(scroll: (from: number, to: number) => void): void;
}
export function boxPartStore(): BoxPartStore {
    let part: BoxPart | null = null;
    const listeners = new Set<() => void>();
    let scroll: ((from: number, to: number) => void) | null = null;
    return {
        reveal: (from, to) => scroll?.(from, to),
        onReveal: (next) => {
            scroll = next;
        },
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

/** How much of what was seen a press shows again above what it goes on to: the phone moves to a whole pixel, which could leave a sliver between the two. */
const OVERLAP = 4;

/** Where to scroll so that `part` shows clear of both edges, moving no further than that; from its top when it is taller than the room. */
export function scrollToShow(part: BoxPart, { at, view, content, top, bottom }: { at: number; view: number; content: number; top: number; bottom: number }): number {
    const y = part.from < at + top ? part.from - top : Math.max(at, Math.min(part.to - view + bottom, part.from - top));
    return Math.max(0, Math.min(y, content - view));
}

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

/** `measuring`: not laid out yet, so nothing is known to be in view. `scroll`: the first lines of what runs still have to be scrolled to. `end`: only the last line of a short command or script does. */
export type LeadView = 'measuring' | 'scroll' | 'end' | 'seen';
/** Where the first unseen line is: further along inside the box, or above or below what its page shows. */
export type Toward = 'box' | 'up' | 'down';

/** Whether notes on a page have been in view: `up` and `down` say where the first part not seen yet is. */
export type NotesView = 'measuring' | 'up' | 'down' | 'seen';

/**
 * Notes on a page that must have been in view, at rest, before anything is allowed: whole, or part by part when they are
 * taller than the page. `part` tells what shows of the view they are in. `paused` and `since` are as on `PreviewBox`;
 * `revealRef` scrolls to the first part not seen yet.
 */
export function SeenNotes({ part: store, paused, since, onView, revealRef, children }: { part: BoxPartStore; paused: boolean; since: number; onView(view: NotesView | null): void; revealRef: RefObject<(() => void) | null>; children: ReactNode }) {
    const part = useSyncExternalStore(store.subscribe, store.get, store.get);
    const { width, height, fontScale } = useWindowDimensions();
    const [at, setAt] = useState<Span | null>(null);
    const [covered, setCovered] = useState<Range | null>(null);
    const [read, setRead] = useState(false);
    const [readSince, setReadSince] = useState(since);
    if (readSince !== since) {
        setReadSince(since);
        setRead(false);
        setCovered(null);
    }
    // Another layout puts them elsewhere.
    const laid = [width, height, fontScale, at?.y, at?.height].join();
    const [laidFor, setLaidFor] = useState(laid);
    if (laidFor !== laid) {
        setLaidFor(laid);
        setCovered(null);
    }
    const now = useMemo(() => (part && part.to > part.from ? { ...part, top: part.from, bottom: part.to } : null), [part]);
    const measured = at !== null && part !== null;
    useEffect(() => {
        if (!measured || paused) return undefined;
        return afterDrawn(APPROVAL_ARM_MS, () => setCovered((c) => join(c, now)), () => { setCovered(null); setRead(false); });
    }, [measured, paused, since, now, laid]);
    const start = at?.y ?? 0;
    const end = start + (at?.height ?? 0);
    const holds = (r: Range | null) => r !== null && r.from <= start + 1 && r.to >= end - 1;
    if (!read && readSince === since && laidFor === laid && measured && holds(covered)) setRead(true);
    const next = covered && covered.from <= start + 1 && covered.to > start ? covered.to : start;
    const view: NotesView = !measured ? 'measuring' : read || holds(now) ? 'seen' : next < part.from - 1 ? 'up' : 'down';
    useLayoutEffect(() => onView(view), [onView, view]);
    useLayoutEffect(() => () => onView(null), [onView]);
    useLayoutEffect(() => {
        revealRef.current = () => store.reveal(Math.max(start, next - OVERLAP), end);
        return () => {
            revealRef.current = null;
        };
    }, [revealRef, store, start, next, end]);
    return (
        <Measured onMeasured={(to) => setAt((was) => (sameSpan(was, to) ? was : to))} testID="perm-page-warnings">
            {children}
        </Measured>
    );
}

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
const END = 'end-';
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

/** The lines for what is left out that the box's bottom edge cuts, or that are below it, by name. */
const CutContext = createContext<ReadonlySet<string>>(new Set());

/** Says how many lines are left out here. It shows once all of it is clear of the box's bottom edge: until then the count has them. It scrolls away at the top like any other line. Its place is always kept. */
export function LeftOut({ left, children }: { left: number; children: ReactNode }) {
    const name = useId();
    const cut = useContext(CutContext).has(name);
    const read = useScreenReader(false);
    return (
        <Content left={left} name={name}>
            <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: 0 }}>
                {children}
            </View>
            <View style={{ position: 'absolute', top: 0, start: 0, end: 0 }} testID="perm-lines-left-out">
                <Presence show={read || !cut} kind="fade">
                    {children}
                </Presence>
            </View>
        </Content>
    );
}

/** The preview's sizes at the person's text size: a line of its code, a labelled value's first lines, and the least height it is worth showing at. */
export function usePreviewSizes(maxScale: number): { line: number; min: number; row: number; label: number } {
    const { type, space } = useTheme();
    const { fontScale } = useWindowDimensions();
    const rtl = useDirection() === 'rtl';
    const scale = Math.min(fontScale, maxScale);
    const line = lineHeightOf(type.caption, 'caption', rtl) * scale;
    // A label over the first lines of its value, which is set larger.
    const label = lineHeightOf(type.label, 'label', rtl) * scale;
    const row = line + LEAD_LINES * (space.xs + label);
    // Its lines, the count under them, the padding and the border.
    return { line, row, label, min: Math.ceil((MIN_LINES + 1) * line + 2 * space.sm + 2) };
}

/** How far a drawn size may be from the asked one by rounding alone. */
const ROUNDING = 1;

/** How many rows a text this tall wraps onto. `line` is the height asked for a row, `drawn` that of a text of one row. */
function rowsIn(height: number, line: number, drawn: number): number {
    const near = (row: number) => Math.abs(height - Math.round(height / row) * row) < ROUNDING;
    // iOS rounds up each text, Android each row in it: by the row drawn alone, a long text on iOS would seem rows shorter.
    const row = drawn > 0 && (Math.abs(drawn - line) >= ROUNDING || (!near(line) && near(drawn))) ? drawn : line;
    return Math.max(1, Math.round(height / row));
}

/** How many rows of texts one under the other are not whole above `edge`, in points from the first one's top. */
function rowsBelow(heights: readonly number[], edge: number, line: number, drawn: number): number {
    let below = 0;
    let top = 0;
    for (const height of heights) {
        if (height > 0 && top + height > edge + ROUNDING) {
            const rows = rowsIn(height, line, drawn);
            below += rows - Math.max(0, Math.floor(((edge + ROUNDING - top) * rows) / height));
        }
        top += height;
    }
    return below;
}

/** How many lines are still below, in the language's own plural form. */
export function moreLines(t: Translate, n: number): string {
    const form = `msg.moreLines.${pluralCategory(t.locale, n)}`;
    return t.bare(isMessageKey(form) ? form : 'msg.moreLines.other', { n });
}

/** A line of the card's that takes the count's place. */
export interface BoxCaption {
    shown: boolean;
    /** As laid out: one that wraps takes its other lines from the text above it, never from the card. */
    height: number;
    node: ReactNode;
}

/**
 * What the call does, wrapped, scrolling inside `maxHeight` with a count of the lines still below. The count has its own
 * strip under the text, kept while the text overflows, so reaching the end moves nothing; only lines of what is approved
 * count, never the box's own labels and buttons. While a line in view says how many are left out, the strip says to scroll instead,
 * so one count shows at a time. `caption` shows there instead of the count. While a text is still being drawn, `drawing` is all its lines.
 * With `cut` the text is only a beginning, whose lines would be the wrong count, so there is none.
 * `onLeadView` is told whether the first lines of what runs are in view, or were read or dragged past; a scroll nobody made
 * doesn't count. Null once the box is gone. `onOverflows` is told whether the count has its strip. `onNeeds` is told the height that holds everything that must be seen, without scrolling the box.
 * `revealRef` scrolls to the first line not seen yet.
 * While `paused` something is over the box: nothing in it counts as in view, and what was read before stays read until `since` changes.
 */
export function PreviewBox({ maxHeight, line, maxScale, drawing = 0, cut = false, paused = false, since = 0, caption, onContent, onNeeds, onOverflows, onLeadView, revealRef, children }: { maxHeight: number; line: number; maxScale: number; drawing?: number; cut?: boolean; paused?: boolean; since?: number; caption?: BoxCaption; onContent?(height: number): void; onNeeds?(height: number): void; onOverflows?(on: boolean): void; onLeadView?(view: LeadView | null, toward: Toward | null): void; revealRef?: RefObject<(() => void) | null>; children: ReactNode }) {
    const t = useT();
    const { colors, space } = useTheme();
    const { row: leadRow, label: labelRow } = usePreviewSizes(maxScale);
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
    const scroller = useRef<VScrollHandle>(null);
    const reduced = useReducedMotion();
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
    const contentAt = useRef(new Map<string, ContentSpan>());
    const [content, setContent] = useState<readonly (ContentSpan & { name: string })[]>([]);
    const onLines = useCallback((id: string, at: ContentSpan | null) => {
        const was = contentAt.current.get(id);
        if (at ? was && sameSpan(was, at) && was.role === at.role && was.left === at.left && was.heights === at.heights && was.end === at.end : !was) return;
        if (at) contentAt.current.set(id, at);
        else contentAt.current.delete(id);
        setContent([...contentAt.current].map(([name, span]) => ({ ...span, name })));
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
    let aheadFrom = 0;
    let aheadTo = 0;
    const countStrip = Math.ceil(line) + space.xs;
    const [downH, setDownH] = useState(0);
    const leftOut = content.some(({ left: out }) => out !== undefined);
    // Room for both lines from the start: a strip that grew as the text scrolled would move that text.
    const strip = Math.max(countStrip, leftOut ? Math.ceil(downH) + space.xs : 0, caption?.shown ? Math.ceil(caption.height) + space.xs : 0);
    const rows = Object.entries(lead.rows);
    const ending = content.filter((at) => at.end);
    if (measured && lead.part !== null && rows.every(([, at]) => at !== null) && ending.every(({ height: tall }) => tall !== UNPLACED)) {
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
        // Room for MIN_LINES of it, whole, though fewer are waited for.
        const last = Math.max(...needed.map(({ end }) => end)) + (MIN_LINES - LEAD_LINES) * codeRow;
        if (win.content > 0) needs = Math.min(win.content, Math.ceil(last + SCROLL_FADE_WIDTH + countStrip)) + 2;
        const holds = (r: Range | null, { start, end }: { start: number; end: number }) => r !== null && r.from <= start + 1 && r.to >= end - 1;
        // Until each line's height is known, the whole text stands in for its last line.
        const ends = ending.map(({ name, y, height: tall, heights, end }) => {
            const at = heights ? heights.length - end! : 0;
            const start = y + (heights?.slice(0, at).reduce((sum, h) => sum + h, 0) ?? 0);
            return { id: `${END}${name}`, start, end: heights ? start + heights[at] : y + tall };
        });
        const unread = [...needed, ...ends].filter(({ id }) => !read.includes(id));
        const nowRead = sizedFor === sizes && readSince === since ? unread.filter((it) => holds(covered, it)) : [];
        if (nowRead.length) setRead([...read, ...nowRead.map(({ id }) => id)]);
        const unseen = unread.find((it) => !nowRead.includes(it) && !holds(now, it));
        const atEnd = !!unseen?.id.startsWith(END);
        view = !unseen ? 'seen' : atEnd ? 'end' : 'scroll';
        if (unseen) {
            // One read in steps goes on from where it was left.
            const next = covered && covered.from <= unseen.start + 1 && covered.to > unseen.start ? covered.to : unseen.start;
            aheadFrom = Math.max(unseen.start, next - OVERLAP);
            aheadTo = unseen.end;
            const inBox = shownIn(win, WHOLE_BOX);
            // On the card only the box scrolls, so down is enough to say.
            if (atEnd && !page) toward = inBox && next < inBox.from - 1 ? 'up' : 'down';
            else toward = !page || !part || !inBox || next < inBox.from - 1 || next >= inBox.to ? 'box' : next - win.above < part.from ? 'up' : 'down';
        }
    }
    useLayoutEffect(() => {
        onLeadView?.(view, toward);
    }, [onLeadView, view, toward]);
    useLayoutEffect(() => () => onLeadView?.(null, null), [onLeadView]);
    useLayoutEffect(() => {
        if (!revealRef) return undefined;
        revealRef.current = () => {
            // The border is above the first point.
            if (page && toward !== 'box') page.reveal(aheadFrom - win.above + 1, aheadTo - win.above + 1);
            else scroller.current?.scrollTo(scrollToShow({ from: aheadFrom, to: aheadTo }, { at: win.above, view: win.view, content: win.content, top: SCROLL_FADE_WIDTH, bottom: SCROLL_FADE_WIDTH }), !reduced);
        };
        return () => {
            revealRef.current = null;
        };
    }, [revealRef, page, toward, aheadFrom, aheadTo, win, reduced]);
    useLayoutEffect(() => {
        if (needs > 0) onNeeds?.(needs);
    }, [onNeeds, needs]);
    const inner = maxHeight - 2;
    const overflows = !cut && (drawing > 0 || win.content > inner + 1);
    useLayoutEffect(() => {
        onOverflows?.(overflows);
        return () => onOverflows?.(false);
    }, [onOverflows, overflows]);
    // The bottom padding isn't a line.
    // While parts still arrive, counted from what has passed: what is below grows with each part.
    const left = drawing > 0 ? drawing - (win.above + win.view - space.sm) / codeRow : (win.below - space.sm) / codeRow;
    const edge = win.above + win.view;
    const clear = shownIn(win, WHOLE_BOX);
    // One test for both, so what is left out is always counted or said.
    const isCut = ({ y, height }: Span) => height > 0 && y + height > (clear?.to ?? edge) + 1;
    const cutNames = content.filter((at) => at.left !== undefined && isCut(at)).map(({ name }) => name).join(' ');
    const cuts = useMemo(() => new Set(cutNames.split(' ')), [cutNames]);
    const saysLeftOut = content.some((at) => at.left !== undefined && at.height > 0 && !isCut(at) && at.y + at.height > win.above);
    // A row counts until all of it is in view: a part of one can't be read.
    const below = ({ y, height, role, left: out, heights }: ContentSpan) =>
        out !== undefined ? (isCut({ y, height }) ? out : 0) : rowsBelow(heights ?? [height], edge - y, role === 'label' ? labelRow : line, role === 'label' ? 0 : rowH);
    // Until its lines are laid out, or while they still arrive, the height alone says how many.
    const counted = drawing === 0 && content.some(({ height }) => height > 0);
    const lines = !overflows ? 0 : counted ? content.reduce((sum, span) => sum + below(span), 0) : Math.max(0, Math.ceil(left - ROUNDING / codeRow));
    const down = (
        <Text role="caption" tone="secondary" weight="medium" maxScale={maxScale}>
            {t('mobileApp.approval.scrollDown')}
        </Text>
    );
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
            <VScrollFade ref={scroller} maxHeight={overflows ? inner - strip : inner} background={colors.bgRecessed} onWindow={onWindow} scrollsToFocus={false} testID="perm-preview">
                <CutContext.Provider value={cuts}>
                <ContentContext.Provider value={onLines}>
                    <Measured style={{ padding: space.sm }} onMeasured={onBody} testID="perm-preview-content">
                        <RemeasureContext.Provider value={remeasure}>
                            <LeadContext.Provider value={onLead}>{children}</LeadContext.Provider>
                        </RemeasureContext.Provider>
                    </Measured>
                </ContentContext.Provider>
                </CutContext.Provider>
            </VScrollFade>
            {overflows ? (
                <View style={{ height: strip, paddingHorizontal: space.sm }} testID="perm-preview-more">
                    {leftOut ? (
                        <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" onLayout={(e) => setDownH(e.nativeEvent.layout.height)} style={{ position: 'absolute', top: 0, start: space.sm, end: space.sm, opacity: 0 }} testID="perm-preview-down-size">
                            {down}
                        </View>
                    ) : null}
                    <Presence show={lines > 0 && saysLeftOut && !caption?.shown} kind="fade">
                        <View testID="perm-preview-down">{down}</View>
                    </Presence>
                    <Presence show={lines > 0 && !saysLeftOut && !caption?.shown} kind="fade">
                        <Text role="caption" tone="secondary" weight="medium" maxScale={maxScale} numberOfLines={1} testID="perm-preview-count">
                            {moreLines(t, lines)}
                        </Text>
                    </Presence>
                    {caption?.node}
                </View>
            ) : null}
        </Surface>
    );
}
