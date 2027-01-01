// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Children, createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Platform, Text as RNText, useWindowDimensions, View, type AccessibilityRole, type TextLayoutEvent, type TextStyle } from 'react-native';
import { glossParts, stripIsolates } from '@webui/i18n/registry';
import { useDirection } from '@/i18n/useT';
import { metrics } from '../tokens/generated';
import { fontFamily, type Weight } from '../theme/fonts';
import { COMPACT_MAX_FONT_SCALE, LARGE_TEXT_SCALE, spoken, TITLE_MAX_FONT_SCALE } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { toneColor, type Tone } from '../theme/tone';
import { ForcedDirection } from './ForcedDirection';
import { breakEmails } from './breakEmail';
import { breakPath } from './breakPath';
import { drawnForms } from './catalogForms';
import { fitBreaks, unmarked } from './fitBreaks';
import { ExactText } from './exactText';
import { contentDir, isolateMisleads, physicalAlign } from './direction';
import { readLeading, type TypeRole } from '../tokens/type';
import { cutAlign, splitLine, wordTooWide } from './wholeWords';

export interface TextProps {
    children?: ReactNode;
    role?: TypeRole;
    tone?: Tone;
    weight?: Weight;
    mono?: boolean;
    italic?: boolean;
    /** `start`/`end` follow the UI direction, whatever `dir` is; `ltr`/`rtl` pin the block to that direction's start edge (code, logs, content blocks). */
    align?: 'start' | 'center' | 'end' | 'ltr' | 'rtl';
    /** Lines to show at normal text size; a person who chose a large size gets the whole text (up to 3 lines) unless `compact`. A string carrying an English gloss gets twice as many. */
    numberOfLines?: number;
    /** Lines kept at large sizes instead of the whole text: only for long user content in a list (a chat title, a file name) or a header title. */
    largeLines?: number;
    /** A clamped text that would split a word at large sizes is cut at its end instead, on fewer lines. */
    wholeWords?: boolean;
    /** Lets Android hyphenate a word too long for the line: for a person's own words, never for a command or a path. */
    hyphenate?: boolean;
    /** A label inside a fixed-size control: stops scaling at 1.3x and keeps `numberOfLines`. Give the control the full label in `accessibilityLabel`. */
    compact?: boolean;
    /** Where this text stops growing with the person's text size, for a label that is not a title (a navigation row). */
    maxScale?: number;
    selectable?: boolean;
    /** Drawn character for character: no break points and no gloss handling (a file name, see FileName). */
    verbatim?: boolean;
    /** The string holds a file path: it wraps between folders, and is spoken exactly. Does nothing on selectable text, whose characters a person can copy, or on a nested span. */
    path?: boolean;
    /** Where a one-line text is cut; `middle` keeps both ends of a path. */
    ellipsize?: 'tail' | 'middle';
    strike?: boolean;
    underline?: boolean;
    /** Equal-width digits, so numbers in a column line up. */
    tabular?: boolean;
    /** Draws every character on its own: the mono font joins pairs such as `--` or `!=` into one glyph, which can also hang out of its line where it wraps. */
    unjoined?: boolean;
    /** A taller line than the role's, in points before the person's text size applies: room for a tall inline formula. */
    minLineHeight?: number;
    /** Inline views (a formula) may draw past the text's box; native Text clips them by default. */
    overflowVisible?: boolean;
    /** Inline code: mono on the code surface. */
    code?: boolean;
    /** Writing direction of this run; explicit `ltr`/`rtl` never move the line, `auto` aligns the block to its content. Content whose language differs from the UI's. `auto` follows the first strong letter of a string child. */
    dir?: 'ltr' | 'rtl' | 'auto';
    /** Keeps a long English gloss inline in brackets instead of a block under the text: for labels inside a control. */
    glossInline?: boolean;
    /** Reports how the text broke into lines (to fold a long text by its measured lines). */
    onTextLayout?: (e: TextLayoutEvent) => void;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityRole?: AccessibilityRole;
    testID?: string;
    /** The text's native view, to move a screen reader's focus to it. */
    ref?: Ref<ComponentRef<typeof RNText>>;
}

// React Native drops the ligature variants, so native text needs a font that has none; the web keeps the app's own.
const UNJOINED_MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: fontFamily({ weight: 'regular', mono: true, display: false }) });

const InsideText = createContext(false);

/** The largest text-size multiplier a role follows: titles cap at 2x, compact labels at 1.3x, the rest scale fully. */
export function maxScaleFor(role: TypeRole | undefined, compact?: boolean): number | undefined {
    if (compact) return COMPACT_MAX_FONT_SCALE;
    return role === 'title' || role === 'display' ? TITLE_MAX_FONT_SCALE : undefined;
}

/** A role's line height in points before the person's text size applies. */
export function lineHeightOf(size: number, role: TypeRole, rtl: boolean): number {
    const ratio = rtl
        ? role === 'prose' || role === 'body' ? metrics.lineHeightArProse : metrics.lineHeightAr
        : role === 'prose' ? readLeading : metrics.lineHeight;
    return Math.round(size * ratio);
}

const GLOSS_MIN_SIZE = 11;
const GLOSS_LINE_HEIGHT = 1.3;
const LONG_GLOSS_LENGTH = 40;
const NBSP = '\u00A0';

/** Whether a string child carries an English gloss, which roughly doubles its length. */
function hasGloss(children: ReactNode): boolean {
    let found = false;
    Children.forEach(children, (child) => {
        if (typeof child === 'string' && glossParts(child)) found = true;
    });
    return found;
}

/** A gloss that is a sentence (or several), or longer than `limit` characters, wraps badly inline, so it gets its own block. */
export function isLongGloss(english: string, limit = LONG_GLOSS_LENGTH): boolean {
    const sentence = /[.!?]$/.test(english) && english.split(/\s+/).length > 3;
    return english.length > limit || sentence || /[.!?]\s+\S/.test(english);
}

/** The English of a gloss part, without its isolates and brackets. */
function glossEnglish(part: string): string {
    return stripIsolates(part).trim().replace(/^\(/, '').replace(/\)$/, '');
}

/** Whether an inline gloss was laid out across lines: it was wider than a line, so a bracket may stand alone. */
export function glossCut(lines: readonly string[], glosses: readonly string[]): boolean {
    const flat = (s: string) => stripIsolates(s).replace(/\s+/g, ' ').trim();
    const flatLines = lines.map(flat);
    return glosses.some((g) => !flatLines.some((line) => line.includes(flat(g))));
}

// Web: an inline block, as the desktop's `.i18n-gloss`, moves to the next line whole and wraps inside itself only when wider than a line.
const WEB_GLOSS = { writingDirection: 'ltr', display: 'inline-block', maxWidth: '100%' } as unknown as TextStyle;
// A line cap only clips inline text: an inline block counts as one line however tall it is.
const WEB_GLOSS_CLAMPED: TextStyle = { writingDirection: 'ltr' };

/** Splits each string child at its English glosses and sets them small and muted, as the web's `.i18n-gloss` does; with `blocks`, long glosses are moved into it instead. Inline glosses are listed in `inline`. */
function withGlosses(children: ReactNode, size: number, color: string, blocks: string[] | null, limit = LONG_GLOSS_LENGTH, inline: string[] = [], wrapWords = false, clamped = false, scale = 1): ReactNode {
    const gloss = Math.max(size * 0.8, GLOSS_MIN_SIZE) * scale;
    // Native keeps the paragraph's direction (a nested writingDirection would apply to the whole line); the gloss's own isolates keep its English run LTR.
    const style = { fontSize: gloss, lineHeight: Math.round(gloss * GLOSS_LINE_HEIGHT), fontWeight: '400' as const, color, ...(Platform.OS === 'web' ? (clamped ? WEB_GLOSS_CLAMPED : WEB_GLOSS) : null) };
    const keepWhole = Platform.OS !== 'web' && !wrapWords;
    let changed = false;
    const mapped = Children.map(children, (child, i) => {
        if (typeof child !== 'string') return child;
        const parts = glossParts(child);
        if (!parts) return child;
        changed = true;
        return parts.map((part, j) => {
            if (!part.gloss) {
                const next = parts[j + 1];
                return blocks && next?.gloss && isLongGloss(glossEnglish(next.text), limit) ? part.text.trimEnd() : part.text;
            }
            const english = glossEnglish(part.text);
            if (blocks && isLongGloss(english, limit)) {
                blocks.push(english);
                return null;
            }
            inline.push(part.text);
            return (
                <RNText key={`${i}.${j}`} style={style}>
                    {keepWhole ? part.text.replace(/ /g, NBSP) : part.text}
                </RNText>
            );
        });
    });
    return changed ? mapped : children;
}

/** `line` less the English glosses that moved to `blocks`, which are read on their own. */
function withoutMoved(line: string, blocks: readonly string[] | null): string {
    const parts = blocks?.length ? glossParts(line) : null;
    return parts ? parts.filter((part) => !part.gloss).map((part) => part.text).join('').trimEnd() : line;
}

/** The string children joined, ignoring elements. */
function stringsOf(children: ReactNode): string {
    let text = '';
    Children.forEach(children, (child) => {
        if (typeof child === 'string') text += child;
    });
    return text;
}

/** The plain text of string children (a string or an array of strings), else null. */
function plainText(children: ReactNode): string | null {
    if (typeof children === 'string') return children;
    if (Array.isArray(children) && children.every((c) => typeof c === 'string')) return children.join('');
    return null;
}

export function Text({
    children: given,
    role,
    tone,
    weight,
    mono,
    italic,
    align,
    numberOfLines,
    largeLines,
    wholeWords,
    hyphenate,
    compact,
    maxScale,
    selectable,
    verbatim,
    path,
    ellipsize,
    strike,
    underline,
    tabular,
    unjoined,
    minLineHeight,
    overflowVisible,
    code,
    dir: dirProp,
    glossInline,
    onPress,
    accessibilityLabel: labelProp,
    onTextLayout: onTextLayoutProp,
    accessibilityHint,
    accessibilityRole,
    testID,
    ref,
}: TextProps) {
    const { colors, type, space } = useTheme();
    const uiDir = useDirection();
    const rtl = uiDir === 'rtl';
    const nested = useContext(InsideText);
    const forced = useContext(ForcedDirection);
    // One read of the text size serves both: native's own scaling and web's stand-in for it.
    const { fontScale, width } = useWindowDimensions();
    const largeText = fontScale >= LARGE_TEXT_SCALE;
    const shownPath = path && !selectable && !nested && typeof given === 'string' ? breakPath(given) : given;
    // Nested runs have their own label-less span, so their break points need no spoken form.
    const reflow = largeText && !verbatim && !selectable && !mono && !code && typeof shownPath === 'string' ? shownPath : null;
    const emails = reflow === null ? shownPath : breakEmails(reflow);
    // Text that must be exact is drawn as it is: what can be copied or is code, a path, and all of an approval card.
    const exact = useContext(ExactText) || verbatim;
    const ours = !exact && !nested && !selectable && !mono && !code && !path && !unjoined;
    const forms = ours && typeof emails === 'string' ? drawnForms(emails) : undefined;
    const form = forms && (largeText && !wholeWords && forms.broken !== forms.glued ? forms.broken : forms.glued);
    const broken = !!forms && form === forms.broken && forms.broken !== forms.glued;
    const children = broken ? unmarked(forms.broken) : emails;
    const accessibilityLabel = labelProp ?? (children !== given && !nested ? (given as string).replace(/\u00AD/g, '') : undefined);
    const plain = plainText(children);
    // No line of GAIA's own starts with the › between a path's steps.
    const drawn = form ? unmarked(form) : children;
    // An isolated value (a size) must not set the line's direction, but the browser's dir="auto" lets it.
    const isolatePinned = !nested && !dirProp && !forced && plain !== null && isolateMisleads(plain, uiDir);
    const dir = dirProp === 'auto' ? (typeof children === 'string' ? contentDir(children, uiDir) : uiDir) : isolatePinned ? contentDir(plain, uiDir) : dirProp;
    const capped = !compact && largeText && numberOfLines !== undefined && numberOfLines <= 3 ? largeLines : numberOfLines;
    // A cap sized for English would cut the gloss off a translated line, at the wrong end in RTL.
    const glossy = !verbatim && hasGloss(children);
    const lines = capped !== undefined && !compact && glossy ? capped * 2 : capped;
    // Native: a no-break gloss wider than a line is broken anywhere; once seen cut, it moves to a block or wraps between words.
    // Remembered without its numbers, so a countdown keeps its layout as it ticks.
    const glossText = Platform.OS !== 'web' && !nested && glossy ? stringsOf(children).replace(/\p{Nd}+/gu, '0') : null;
    const [cutFor, setCutFor] = useState<string | null>(null);
    const cut = glossText !== null && cutFor === glossText;

    // Break points stay only in words too wide for the box, and names that fit it are kept whole; the box is read before the first paint.
    const soft = !wholeWords && role !== 'display' && form && (form !== unmarked(form) || (largeText && form.includes('\u00AD'))) ? form : null;
    const softKey = soft === null ? null : `${width}|${fontScale}|${soft}`;
    const [room, setRoom] = useState<{ key: string; width: number } | null>(null);
    const softNode = useRef<ComponentRef<typeof RNText> | null>(null);
    const softRef = useCallback(
        (node: ComponentRef<typeof RNText> | null) => {
            softNode.current = node;
            if (typeof ref === 'function') ref(node);
            else if (ref) ref.current = node;
        },
        [ref],
    );
    useLayoutEffect(() => {
        if (softKey === null || room?.key === softKey) return;
        // Nothing measured yet (no layout, or a test) keeps every break: a word split without a hyphen is worse.
        const measured = (softNode.current as unknown as { offsetWidth?: number } | null)?.offsetWidth;
        if (measured) setRoom({ key: softKey, width: measured });
    }, [softKey, room]);

    // What was measured, and the lines it may keep; only a clamp of two or more lines can split a word.
    const fitKey = wholeWords && largeText && lines !== undefined && lines > 1 ? `${width}|${fontScale}|${stringsOf(children)}` : null;
    const [fit, setFit] = useState<{ key: string; lines?: number; align?: 'left' | 'right' } | null>(null);
    const fitted = fit && fit.key === fitKey ? fit : null;
    const shownLines = fitted?.lines ?? lines;
    const webNode = useRef<ComponentRef<typeof RNText>>(null);
    // The web has no onTextLayout: a word wider than the box overflows it, read before the first paint.
    useLayoutEffect(() => {
        if (Platform.OS !== 'web' || fitKey === null || fitted) return;
        const node = webNode.current as unknown as Element | null;
        if (!node) return;
        if (wordTooWide(node)) setFit({ key: fitKey, lines: 1 });
        else {
            const align = cutAlign(node);
            if (align) setFit({ key: fitKey, align });
        }
    }, [fitKey, fitted]);

    // Web never scales text itself; a dev build's ?fontScale= stands in for the phone's text size, up to this text's cap.
    // A card's title stops growing where a screen's does; a heading inside written content keeps the content's scale.
    const cardTitle = accessibilityRole === 'header' && weight === 'semibold' && !selectable && (role === undefined || role === 'body' || role === 'ui');
    const cap = maxScale ?? maxScaleFor(role, compact) ?? (cardTitle ? TITLE_MAX_FONT_SCALE : undefined);
    const webScale = Platform.OS === 'web' ? Math.min(fontScale, cap ?? fontScale) : 1;

    // A nested Text is a span: it inherits everything it isn't given.
    const baseSize = type[role ?? 'body'];
    const style: { -readonly [K in keyof TextStyle]: TextStyle[K] } = {};
    const display = role === 'display';
    if (!nested || role || weight || mono || code || tone) {
        const r: TypeRole = role ?? 'body';
        const w: Weight = weight ?? 'regular';
        style.fontFamily = unjoined && (mono || code) ? UNJOINED_MONO : fontFamily({ weight: w, mono: !!mono || !!code, display });
        if (!nested || role) {
            style.fontSize = type[r] * webScale;
            style.lineHeight = Math.max(lineHeightOf(type[r], r, rtl), minLineHeight ?? 0) * webScale;
        }
    }
    if (!nested || tone) style.color = toneColor(colors, tone ?? 'primary');
    if (overflowVisible) style.overflow = 'visible';
    if (italic) style.fontStyle = 'italic';
    if (tabular || unjoined) style.fontVariant = [...(tabular ? (['tabular-nums'] as const) : []), ...(unjoined ? (['no-contextual', 'no-common-ligatures'] as const) : [])];
    if (code) {
        style.backgroundColor = colors.bgCode;
        style.color = colors.textCode;
    }
    if (strike || underline) style.textDecorationLine = strike && underline ? 'underline line-through' : strike ? 'line-through' : 'underline';
    if (dir) style.writingDirection = dir;
    // iOS lays a paragraph with a nested span out left to right unless told the UI direction.
    else if (Platform.OS !== 'web' && !nested && !dirProp && !forced && glossy) style.writingDirection = uiDir;
    // A gloss roughly doubles a line, so beside an icon in a row it must wrap in the space left (native text doesn't shrink by default; web's does).
    if (!nested && glossy) style.flexShrink = 1;
    // `auto` is a block that follows its own content, as the web's dir="auto" does; explicit ltr/rtl only set the run.
    const startsRight = dirProp === 'auto' || isolatePinned ? dir === 'rtl' : rtl;
    // Inside a pinned-direction block native does not swap left and right, so the side is taken literally.
    const side = (right: boolean): 'left' | 'right' => (forced ? (right ? 'right' : 'left') : physicalAlign(right));
    const pinnedStartsRight = forced ? (dirProp === 'auto' ? dir === 'rtl' : forced === 'rtl') : startsRight;
    if (align === 'center') style.textAlign = 'center';
    else if (align === 'ltr' || align === 'rtl') style.textAlign = side(align === 'rtl');
    else if (align === 'end') style.textAlign = side(!pinnedStartsRight);
    else if (align === 'start' || !nested) style.textAlign = side(pinnedStartsRight);
    if (rtl) style.letterSpacing = 0;
    if (fitted?.align) style.textAlign = fitted.align;
    if (fitKey !== null) {
        if (Platform.OS === 'web') Object.assign(style, { overflowWrap: 'normal' });
        // Hidden until laid out, so a title never re-wraps in view.
        else if (!fitted) style.opacity = 0;
    }

    const blocks: string[] | null = !nested && !glossInline && !compact && numberOfLines === undefined ? [] : null;
    // Larger type wraps sooner, so headings move a shorter gloss to its own line.
    const glossLimit = Math.round((LONG_GLOSS_LENGTH * type.body) / baseSize);
    const inline: string[] = [];
    // Muted vanishes on a filled button, so there a gloss takes the label's own color.
    const glossColor = toneColor(colors, tone === 'onAction' || tone === 'onAccent' ? tone : 'muted');
    let shown = drawn;
    let namesKept = false;
    if (soft !== null && room?.key === softKey) {
        const scale = Math.min(fontScale, cap ?? fontScale);
        const heavy = !!weight && weight !== 'regular';
        const held = fitBreaks(soft, room.width, { size: baseSize * scale, heavy }, { size: Math.max(baseSize * 0.8, GLOSS_MIN_SIZE) * scale, heavy: false });
        namesKept = /[\u2011\u2060\u200B]/.test(held) || held.split('\u00A0').length > unmarked(soft).split('\u00A0').length;
        shown = held;
    }
    const body = verbatim ? shown : withGlosses(shown, baseSize, glossColor, blocks, cut ? 0 : glossLimit, inline, cut, lines !== undefined, webScale);
    const glossLayout =
        glossText !== null && !cut && inline.length > 0
            ? (e: TextLayoutEvent) => {
                  if (glossCut(e.nativeEvent.lines.map((l) => l.text), inline)) setCutFor(glossText);
              }
            : undefined;
    const fitLayout =
        fitKey !== null && Platform.OS !== 'web'
            ? (e: TextLayoutEvent) => {
                  const split = splitLine(e.nativeEvent.lines.map((l) => l.text));
                  if (split >= 0) setFit({ key: fitKey, lines: split + 1 });
                  else if (!fitted) setFit({ key: fitKey });
              }
            : undefined;
    const onTextLayout =
        glossLayout || onTextLayoutProp || fitLayout
            ? (e: TextLayoutEvent) => {
                  fitLayout?.(e);
                  glossLayout?.(e);
                  onTextLayoutProp?.(e);
              }
            : undefined;
    const glossSize = Math.max(baseSize * 0.8, GLOSS_MIN_SIZE) * webScale;
    const blockStyle: TextStyle = {
        fontFamily: fontFamily({ weight: 'regular', mono: false, display: false }),
        fontSize: glossSize,
        lineHeight: Math.round(glossSize * GLOSS_LINE_HEIGHT),
        color: toneColor(colors, 'muted'),
        writingDirection: 'ltr',
        // The gloss sits on the same reading edge as the text it translates, though it reads left to right.
        textAlign: style.textAlign ?? side(pinnedStartsRight),
        marginTop: space.xs,
    };
    // react-native-web turns `dir` into the DOM attribute (else dir="auto"); RN's types don't know it.
    const webDir = Platform.OS === 'web' && isolatePinned ? { dir } : null;
    // Text drawn with soft hyphens: Android ignores them unless asked to hyphenate, and a screen reader gets the plain word.
    const softened = !exact && !selectable && !mono && !code && typeof shown === 'string' && shown.includes('\u00AD') ? shown : null;
    const main = (
        <InsideText.Provider value>
            <RNText
                ref={wholeWords && Platform.OS === 'web' ? webNode : soft !== null ? softRef : ref}
                style={style}
                {...webDir}
                numberOfLines={shownLines}
                onTextLayout={onTextLayout}
                maxFontSizeMultiplier={cap}
                ellipsizeMode={ellipsize ?? 'tail'}
                android_hyphenationFrequency={role === 'prose' || hyphenate || softened !== null ? 'normal' : undefined}
                // Greedy breaking adds a hyphen only to a word wider than the whole line, so an unmarked word keeps its place.
                textBreakStrategy={softened !== null ? 'simple' : undefined}
                selectable={selectable}
                onPress={onPress}
                // A screen reader gets the plain name, not the no-break characters that hold it together.
                accessibilityLabel={spoken(accessibilityLabel ?? (namesKept ? withoutMoved(unmarked(soft!), blocks) : softened)?.replace(/\u00AD/g, ''))}
                accessibilityHint={accessibilityHint}
                accessibilityRole={accessibilityRole}
                testID={testID}
            >
                {body}
            </RNText>
        </InsideText.Provider>
    );
    if (!blocks?.length) return main;
    return (
        // Shrinks inside a row like the Text it replaces.
        <View style={{ flexShrink: 1 }}>
            {main}
            {blocks.map((english, i) => (
                <RNText key={i} style={blockStyle} maxFontSizeMultiplier={cap} testID={testID ? `${testID}-gloss` : undefined}>
                    {english}
                </RNText>
            ))}
        </View>
    );
}
