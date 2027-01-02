// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, Fragment, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, findNodeHandle, Keyboard, Modal, Platform, ScrollView, useWindowDimensions, View, type AccessibilityActionEvent, type GestureResponderEvent, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { isForwardedNote, isReachNote, relayedNoteText, riskNoteText, saysAnyCode, shownReachText, splitSummaryNote } from '@webui/utils/riskNote.core';
import { cmdReading, decodedPowerShell } from '@webui/components/shownText';
import { bracketParts, isolate, pluralKey, stripIsolates, type MessageKey, type Say } from '@webui/i18n/registry';
import type { GaiaNotification } from '@webui/types/agent';
import {
    addedByGaia,
    alwaysBrowserSite,
    alwaysScopeRef,
    alwaysScopeWith,
    APPROVAL_ARM_MS,
    alwaysSentence,
    argLines,
    argRows,
    type ArgRow,
    argsText,
    chatOnlyScope,
    isChatOnlyGrant,
    CODE_TOOLS,
    callCode,
    callCommand,
    COMMAND_SUMMARY_TOOLS,
    cutNoteKey,
    cutNoteText,
    cutShort,
    EXACT_SUMMARY_TOOLS,
    exactCommandRef,
    formatCountdown,
    imageNoteText,
    imageReader,
    mcpAlwaysLabel,
    mcpSummaryArgs,
    summaryIsArgs,
    nameLikeArg,
    recipientArgs,
    MAIL_ADDRESS_FIELDS,
    MAIL_FIELDS,
    mailBccOnly,
    mailFieldEmpty,
    type MailHeader,
    mcpCall,
    offeredScope,
    outsideFolderPath,
    allowButtonKey,
    isShortRun,
    permissionPromptText,
    PATH_ACCESS_TOOL,
    PROMPT_CODE_PREVIEW_LINES,
    requiresFreshConsent,
    RUN_ARGS,
    runsByName,
    SCRIPT_UNREADABLE,
    shortCommand,
    shortScope,
    shownField,
    shownScript,
    showsWholeScript,
    uncheckedNoteKey,
    SKILL_REVIEW_TOOL,
    splitCommandSummary,
    splitMailHeader,
    summarizeField,
    takesAnyArgs,
    unlistedToolName,
    unshownArgs,
} from '@webui/utils/permissionPrompts.core';
import {
    calendarFacts,
    CALENDAR_WRITE_TOOLS,
    unseen,
    unseenCommand,
    unseenSourceCode,
    unseenStrict,
    unseenWith,
    visibleCommand,
    visibleSourceCode,
    visibleStrict,
    visibleBlankRuns,
    visibleText,
    visibleWith,
} from '@webui/utils/calendarApproval.core';
import { changeArgs, fileChange, fileText, fileUnseen } from '@webui/utils/permissionChange.core';

import { automationArgsPhrase } from '@webui/utils/automationSchedule.core';
import { askedFiles, askedFilesText, askedFilesUnseen, askedPaths, type AskedFile, type AskedFiles } from '@webui/utils/permissionFiles.core';
import { PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { useDirection, useT } from '@/i18n/useT';
import { dirProp } from '@/platform/dirProp';
import { appTouched } from '@/platform/systemPanels';
import { useScreenReader } from '@/platform/useScreenReader';
import { Button, ClearOfControls, Disclosure, FileName, FirstLine, HeaderTag, HScroll, Icon, Notice, Presence, Pressable, PRESSABLE_MIN_SIZE, Row, ScrollBox, SCROLL_FADE_WIDTH, Sheet, SheetScope, Stack, Surface, Swap, Text, useHeaderTag, useTheme, VScrollFade, WindowPane, breakPath, type ButtonProps } from '@/ui';
import { EasedFade } from '@/ui/layout/VScrollFade';
import { ExactText } from '@/ui/text/exactText';
import { ChevronDown, ChevronRight, Circle, CircleCheck, ShieldQuestion } from '@/ui/icons';
import { ForcedDirection } from '@/ui/text/ForcedDirection';
import { motion } from '@/ui/tokens/generated';
import { EnterView } from '@/ui/motion/EnterView';
import { ENTERING_ENABLED } from '@/ui/motion/layoutAnimations';

import { useKeyboardUp } from '../header/useKeyboardUp';
import { afterDrawn } from './afterDrawn';
import { countBlanks, hasText } from './blankRuns';
import { markJoiners } from './joiners';
import { heldLtr, heldWords, LtrText, ProseText } from './ltrText';
import { Content, ContentContext, Placed } from './Measured';
import { BoxPartContext, boxPartStore, Lead, LeadBox, LeadText, LeftOut, PreviewBox, scrollToShow, SeenNotes, usePreviewSizes, type BoxPart, type BoxPartStore, type LeadView, type NotesView, type Toward } from './PreviewBox';
import { useApprovalArm } from './useApprovalArm';
import { useCovered } from './useCovered';
import { useCountdown } from './useCountdown';
import { useEntered } from './useEntered';

export type PermissionChoice = 'once' | 'always' | 'always_changes' | 'deny';

/**
 * Where maxHeight comes from: `measured` with this card in place, a first `guess` before that, or `short` when the
 * footer overflowed with the card as it is (the cap is then the first guess again).
 */
export type ApprovalFit = 'measured' | 'guess' | 'short';

export interface PermissionPromptProps {
    prompt: GaiaNotification;
    /** What the PC asked with: another object is the same request asked again, read and waited for from the start. */
    request?: object;
    /** Whether the request still waits isn't known: no allow counts meanwhile, a deny does. */
    unconfirmed?: boolean;
    /** Earlier allows of this same call; above zero, Always becomes the suggested answer. */
    repeats?: number;
    busy?: boolean;
    error?: string | null;
    errorDetail?: string | null;
    /** The PC refused an allow kept for every chat from this device; shown as the PC-only notice. */
    errorPcOnly?: boolean;
    /** Whether Always allow keeps the grant for every chat. */
    everywhere?: boolean;
    /** Offers "Keep for every chat" beside Always allow; unset, the choice isn't shown. */
    onEverywhere?(on: boolean): void;
    /** False only when the PC is known not to run Windows; otherwise a command's cmd `^` escapes are read out. */
    windowsPc?: boolean;
    /** The mode just chosen starts from the next step: the question already waiting still needs an answer. */
    fullAccessPending?: boolean;
    autoPending?: boolean;
    onAnswer(choice: PermissionChoice): void;
    onExpired?(): void;
    /** Set to the card's restart of its arm wait, for a parent whose layout can move the card (the chat's footer). */
    rearmRef?: { current: (() => void) | null };
    /** Set to what an allow given another way (spoken) would allow now, its id and content: null until all of it is drawn, in view and has had its wait. */
    allowableRef?: { current: (() => string | null) | null };
    /** The card's tallest size, for the chat footer: the heading and answers stay fixed and only the details scroll. Unset, the card sizes itself. */
    maxHeight?: number;
    /** Points of maxHeight the card leaves free when its details still get MIN_BODY_HEIGHT without them (the transcript's waiting row). */
    keepClear?: number;
    /** How maxHeight was found; only a measured or short one can open the full-screen page. Unset, it counts as measured. */
    fit?: ApprovalFit;
}

// TalkBack's double tap arrives as this action (ACTION_CLICK), not as a press, so it is never held back by the arm wait.
const TALKBACK_ACTIVATE = [{ name: 'activate' }] as const;

// Width where the buttons may sit side by side.
const SIDE_BY_SIDE_MIN_WIDTH = 600;

// A card with no maxHeight scrolls what it says inside this share of the window, so Allow, Deny and the composer stay on screen.
const BODY_HEIGHT_SHARE = 0.35;
/** The most of the window the preview of what runs takes; the rest of a longer text scrolls inside it. */
const PREVIEW_HEIGHT_SHARE = 0.4;
/** The Show details row, until it is measured. */
const DETAILS_ROW_HEIGHT = 48;
/** How long a scroll goes untold before it counts as stopped. */
const SCROLL_SETTLE_MS = 120;
/** The longest quiet a move still on its way is given. */
const SCROLL_STALL_MS = 1000;
/** How long "Read it first" stays readable after the first early tap, even once taps count. */
const EARLY_LINE_MS = 1500;
/** With less time than this the countdown matters more than the line. */
const EARLY_LINE_URGENT_S = 15;
/** Its countdown is a digit wider than all that come after it. */
const LONG_TIME_S = 600;
/** About three lines of code: with less room the details move to a sheet. */
export const MIN_BODY_HEIGHT = 96;

// At accessibility text sizes the heading and buttons stop growing here, and the warnings and code at NOTE_MAX_SCALE,
// so the card fits above the composer more often.
const CARD_MAX_SCALE = 1.5;
const NOTE_MAX_SCALE = 2;
/** Lines the card's heading keeps past CARD_MAX_SCALE; the full-screen page shows it whole. */
const CARD_TITLE_LINES = 2;
/** How long the card must stay too tall before it opens full screen, so a relayout in passing (the keyboard going) opens nothing. */
export const FULL_SCREEN_SETTLE_MS = 300;
/** Until then the page doesn't scroll to what takes focus by itself. */
const PAGE_OPENED_MS = 1000;

/** Auto's fixed reasons, shown in the user's language; the model's own is shown as written. */
const AUTO_REASONS: Record<string, MessageKey> = {
    always_asked: 'prompt.autoWhy.alwaysAsked',
    too_long: 'prompt.autoWhy.tooLong',
    no_model: 'prompt.autoWhy.noModel',
    check_failed: 'prompt.autoWhy.checkFailed',
    flagged_blank: 'prompt.autoWhy.flagged',
};

const ANSWER_IDS: Record<PermissionChoice, string> = { once: 'perm-allow', always: 'perm-always', always_changes: 'perm-always-changes', deny: 'perm-deny' };

/** Characters a button's line holds on a small phone at the card's largest text. */
const LONG_NAME = 18;
/** A capped name as one run that won't wrap at a hyphen or space. */
const unbroken = (text: string): string => text.replace(/-/g, '\u2011').replace(/ /g, '\u00A0');
/** Lets a tool's long name wrap after its slashes and underscores, on a button too narrow for it. */
const breakName = (name: string): string => (name.length > LONG_NAME ? name.replace(/([/_.])(?=[^/_.\s])/g, '$1\u200B') : name);
const mark = (text: string): string => isolate(heldWords(text), 'ltr');
/** The PC's own words in a sentence, kept in the order they are written. */
const asWritten = (text: string): string => (heldWords(text) === text ? text : mark(text));
// Code first, then isolate: the isolate's own marks would otherwise show as codes.
const markName = (text: string): string => mark(countBlanks(visibleStrict(text)));
const shownPath = (path: string): string => countBlanks(visibleStrict(path));
/** A shown path with its names' spaces unbreakable, so it wraps only between folders. */
const keepNames = (path: string): string => path.replace(/ /g, '\u00A0');
const shownCommand = (text: string): string => countBlanks(visibleCommand(text));
// Only Python keeps an emoji's joining marks; anything else may reach a shell, which reads them.
const shownCode = (tool: string, text: string): string => (CODE_TOOLS.has(tool) ? countBlanks(visibleSourceCode(text)) : shownCommand(text));
// A note keeps its line breaks; everything else in it follows the rule for names.
const noteLines = (note: string): string[] => note.replace(/\r\n/g, '\n').split('\n');
const shownNote = (note: string): string => countBlanks(noteLines(note).map(visibleStrict).join('\n'));
const shownProse = (text: string, multiline = true): string => countBlanks(visibleText(text, multiline));
/** What text that isn't prose keeps as written: a direction mark in it would draw what follows out of order. */
const EXACT_KEPT: ReadonlySet<string> = new Set(['\t', '\n', '\u200C', '\u200D']);
const markExact = (text: string, multiline = true): string => visibleWith(EXACT_KEPT, markJoiners(text), multiline);
const shownExact = (text: string, multiline = true): string => countBlanks(markExact(text, multiline));
/** Whether any text in `value`, its keys too, has a character `shownExact` shows as a code. */
function unseenExact(value: unknown): boolean {
    if (typeof value === 'string') return unseenWith(EXACT_KEPT, markJoiners(value)) || markJoiners(value) !== value;
    if (typeof value !== 'object' || value === null) return false;
    return Object.entries(value).some(([key, item]) => unseenExact(key) || unseenExact(item));
}

type CodeTone = 'primary' | 'secondary' | 'success' | 'danger';

interface CodeLine {
    text: string;
    tone?: CodeTone;
    /** Sentences rather than code, so a phrase reads as one. */
    prose?: boolean;
}

// The gutter's mark is not part of the text: it is never copied or read out.
const UNSELECTABLE = (Platform.OS === 'web' ? { userSelect: 'none' } : null) as object | null;

/** Code and paths run left to right in any UI language. Android ignores a text's own writing direction and takes its view's, so the block sets it. */
function LeftToRight({ children, testID }: { children: ReactNode; testID?: string }) {
    return (
        <View style={{ direction: 'ltr' }} {...dirProp('ltr')} testID={testID}>
            <ForcedDirection.Provider value="ltr">{children}</ForcedDirection.Provider>
        </View>
    );
}

/** One line of shown text, inside a LeftToRight block. `gutter` marks its start in a column of its own, so where it wraps can't pass for a line of its own. `onHeight` is told how tall it is, with its `index`. */
const ShownLine = memo(function ShownLine({ text, tone, prose, gutter, index, onHeight }: CodeLine & { gutter: boolean; index: number; onHeight?(index: number, height: number): void }) {
    const { space } = useTheme();
    const line = <LtrText text={text} prose={prose} role="caption" mono unjoined align="ltr" selectable tone={tone} maxScale={NOTE_MAX_SCALE} />;
    const onLayout = onHeight && ((e: LayoutChangeEvent) => onHeight(index, e.nativeEvent.layout.height));
    if (!gutter) return onLayout ? <View onLayout={onLayout}>{line}</View> : line;
    return (
        <View onLayout={onLayout} style={{ flexDirection: 'row', gap: space.xs }} testID="perm-code-line">
            <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={UNSELECTABLE} testID="perm-line-mark">
                {/* Mirrored in right-to-left text, it would point away from the line it starts. */}
                <Text role="caption" mono unjoined dir="ltr" tone="muted" maxScale={NOTE_MAX_SCALE}>
                    {mark('\u203A')}
                </Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>{line}</View>
        </View>
    );
});

/** The most lines drawn in one go; a longer text is drawn in parts, each after the last is laid out, so Deny stays usable. */
const PART_LINES = 80;

/** Where each part of a text of `count` lines ends. */
function partEnds(count: number): number[] {
    const ends: number[] = [];
    for (let end = 0; end < count; ) ends.push((end = Math.min(count, end + PART_LINES)));
    return ends;
}

/** A text still being drawn: all its `lines`, drawn or not, and whether the last part is still to be laid out. */
interface Undrawn {
    lines: number;
    pending: boolean;
}
const NOTHING_UNDRAWN: Undrawn = { lines: 0, pending: false };

/** Collects what the texts of a card's preview still have to draw; unset in the details sheet, which no answer waits for. */
const DrawingContext = createContext<((id: string, left: Undrawn | null) => void) | null>(null);

function useDrawing() {
    const parts = useRef(new Map<string, Undrawn>());
    const [undrawn, setUndrawn] = useState(NOTHING_UNDRAWN);
    const report = useCallback((id: string, left: Undrawn | null) => {
        if (left?.pending) parts.current.set(id, left);
        else if (!parts.current.delete(id)) return;
        const all = [...parts.current.values()];
        setUndrawn(all.length ? { lines: all.reduce((n, part) => n + part.lines, 0), pending: true } : NOTHING_UNDRAWN);
    }, []);
    return { undrawn, report };
}

/** `onHeights` is told how tall each of the part's lines is, once all of them are known and at each change. */
const CodePart = memo(function CodePart({ lines, from, to, gutter, index, onLaidOut, onHeights }: { lines: CodeLine[]; from: number; to: number; gutter: boolean; index: number; onLaidOut(index: number): void; onHeights?(index: number, heights: readonly number[]): void }) {
    const known = useRef(new Map<number, number>());
    const count = to - from;
    const onHeight = useCallback(
        (line: number, height: number) => {
            known.current.set(line, height);
            if (known.current.size >= count) onHeights?.(index, Array.from({ length: count }, (_, i) => known.current.get(i) ?? 0));
        },
        [count, index, onHeights],
    );
    return (
        <View onLayout={() => onLaidOut(index)} testID="perm-code-chunk">
            {lines.slice(from, to).map((line, i) => (
                <ShownLine key={i} text={line.text} tone={line.tone} prose={line.prose} gutter={gutter} index={i} onHeight={onHeights && onHeight} />
            ))}
        </View>
    );
});

/** Text that wraps, left to right in any UI language, with every line of it in view. `ends`: its last line is waited for too. */
function WrappedCode({ lines, gutter = false, ends: toEnd = false, testID }: { lines: CodeLine[]; gutter?: boolean; ends?: boolean; testID?: string }) {
    const count = lines.length;
    const lastText = useMemo(() => (toEnd ? [...lines].reverse().findIndex(({ text }) => hasText(text)) + 1 : 0), [lines, toEnd]);
    const ends = useMemo(() => partEnds(count), [count]);
    const [drawn, setDrawn] = useState({ count, parts: 0 });
    // A text that got longer lays out its new parts from the first again.
    if (drawn.count !== count) setDrawn({ count, parts: Math.min(drawn.parts, 1) });
    const onLaidOut = useCallback((index: number) => setDrawn((d) => (d.parts > index ? d : { ...d, parts: index + 1 })), []);
    const shown = Math.min(drawn.parts + 1, ends.length);
    const pending = ends.length > 1 && drawn.parts < ends.length;
    const report = useContext(DrawingContext);
    const id = useId();
    useLayoutEffect(() => report?.(id, { lines: count, pending }), [report, id, count, pending]);
    useLayoutEffect(() => () => report?.(id, null), [report, id]);
    const counted = useContext(ContentContext) !== null;
    const [parts, setParts] = useState<Readonly<Record<number, readonly number[]>>>({});
    const onHeights = useCallback((index: number, heights: readonly number[]) => setParts((was) => ({ ...was, [index]: heights })), []);
    const heights = useMemo(() => {
        const all = ends.map((to, i) => (parts[i]?.length === to - (ends[i - 1] ?? 0) ? parts[i] : null));
        return all.every((part) => part !== null) ? all.flat() : undefined;
    }, [ends, parts]);
    return (
        <Content heights={heights} end={lastText || undefined}>
            <LeftToRight testID={testID}>
                {ends.slice(0, shown).map((to, i) => (
                    <CodePart key={i} lines={lines} from={ends[i - 1] ?? 0} to={to} gutter={gutter} index={i} onLaidOut={onLaidOut} onHeights={counted ? onHeights : undefined} />
                ))}
            </LeftToRight>
        </Content>
    );
}

/** Code or a diff: left to right and left-aligned in any UI language; a long line scrolls sideways inside the box, or wraps with `wrap`. */
function CodeBox({ lines, wrap, gutter, testID }: { lines: CodeLine[]; wrap?: boolean; gutter?: boolean; testID?: string }) {
    const { colors } = useTheme();
    return (
        <Surface tone="recessed" radius="sm" padding="sm" border>
            {wrap ? (
                <WrappedCode lines={lines} gutter={gutter} testID={testID} />
            ) : (
                <HScroll dir="ltr" hint hintBackground={colors.bgRecessed} testID={testID}>
                    <View style={{ minWidth: '100%', direction: 'ltr' }} {...dirProp('ltr')}>
                        <WrappedCode lines={lines} />
                    </View>
                </HScroll>
            )}
        </Surface>
    );
}

/** The box around the arguments: its padding above and below, and at the sides. */
const ARGS_BOX = { block: 8, inline: 12 };

/** A long Always label's English half starts its own line, so it never begins mid-line after the last Arabic word. */
export function glossOnOwnLine(label: string): string {
    const [own, gloss] = bracketParts(label);
    return gloss === undefined ? label : `${own}\n${gloss}`;
}

const linesOf = (text: string): string[] => text.replace(/^\n+|\n+$/g, '').split('\n');

/** A command, code, an email or raw arguments: approved as it reads, so whole and wrapped; a box of its own in the sheet, none in the preview. `code` marks where each line starts, blank ones too. `ends`: it runs and is short, so its last line is waited for. */
function Exact({ text, boxed, code, prose, ends, testID }: { text: string; boxed?: boolean; code?: boolean; prose?: boolean; ends?: boolean; testID?: string }) {
    const lines = useMemo(() => (code ? text.replace(/\n$/, '').split('\n') : linesOf(text)).map((line) => ({ text: line, prose })), [text, code, prose]);
    return boxed ? <CodeBox lines={lines} wrap gutter={code} testID={testID} /> : <WrappedCode lines={lines} gutter={code} ends={ends} testID={testID} />;
}

/** What a call runs, seen to its end where it is short. */
function Runs({ text, ...look }: { text: string; boxed?: boolean; testID?: string }) {
    return <Exact text={text} code ends={isShortRun(text)} {...look} />;
}

/** Listed arguments, each waited for on its own. As many as one part of a text holds are drawn in one go. */
function SeenRows({ rows }: { rows: ListedRow[] }) {
    const texts = useMemo(() => rows.map((row) => argLines([row])), [rows]);
    const { ends, lines } = useMemo(() => {
        const at: number[] = [];
        let all = 0;
        let part = 0;
        texts.forEach((text, i) => {
            const count = text.split('\n').length;
            if (part && part + count > PART_LINES) {
                at.push(i);
                part = 0;
            }
            part += count;
            all += count;
        });
        return { ends: [...at, texts.length], lines: all };
    }, [texts]);
    const [laidOut, setLaidOut] = useState(0);
    const { undrawn, report: reportRow } = useDrawing();
    const pending = undrawn.pending || (ends.length > 1 && laidOut < ends.length);
    const report = useContext(DrawingContext);
    const id = useId();
    useLayoutEffect(() => report?.(id, { lines, pending }), [report, id, lines, pending]);
    useLayoutEffect(() => () => report?.(id, null), [report, id]);
    return (
        <DrawingContext.Provider value={reportRow}>
            <LeadBox testID="perm-other-args">
                {rows.slice(0, ends[Math.min(laidOut, ends.length - 1)]).map((row, i) => (
                    <SeenRow key={row.key} text={texts[i]} whole={row.whole} ends={endsSeen(row)} />
                ))}
                {ends.length > 1 && laidOut < ends.length ? <View key={laidOut} onLayout={() => setLaidOut(laidOut + 1)} testID="perm-args-end" /> : null}
            </LeadBox>
        </DrawingContext.Provider>
    );
}

const SeenRow = memo(function SeenRow({ text, whole, ends }: { text: string; whole: boolean; ends: boolean }) {
    return (
        <Lead row whole={whole}>
            <Exact text={text} code ends={ends} />
        </Lead>
    );
});

/** What the call hands its tool, apart from the card's own rows. */
function ArgsBox({ sheet, children }: { sheet?: boolean; children: ReactNode }) {
    const t = useT();
    const { colors, radius, space } = useTheme();
    return (
        <LeadBox
            role="group"
            aria-label={t.bare('prompt.args.heading')}
            style={{ gap: space.xs, paddingVertical: ARGS_BOX.block, paddingHorizontal: ARGS_BOX.inline, borderWidth: 1, borderRadius: radius.md, borderColor: colors.borderRecessed }}
            testID={sheet ? 'perm-args-box-sheet' : 'perm-args-box'}
        >
            <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                {t('prompt.args.heading')}
            </Text>
            {children}
        </LeadBox>
    );
}

/** The raw arguments, collapsed past the web's line count. */
function Collapsible({ text }: { text: string }) {
    const t = useT();
    const [expanded, setExpanded] = useState(false);
    const lines = linesOf(text);
    const long = lines.length > PROMPT_CODE_PREVIEW_LINES;
    return (
        <Stack gap="xs">
            <Exact text={(long && !expanded ? lines.slice(0, PROMPT_CODE_PREVIEW_LINES) : lines).join('\n')} boxed code />
            {long ? (
                <Pressable
                    onPress={() => setExpanded((v) => !v)}
                    aria-expanded={expanded}
                    accessibilityLabel={expanded ? t('prompt.showLess') : t('prompt.showAllLines', { n: lines.length })}
                >
                    <Text role="label" tone="accent" weight="medium" maxScale={CARD_MAX_SCALE}>
                        {expanded ? t('prompt.showLess') : t('prompt.showAllLines', { n: lines.length })}
                    </Text>
                </Pressable>
            ) : null}
        </Stack>
    );
}

/** Lines of saved text the preview keeps at each end. */
const EXCERPT_HEAD = 6;
const EXCERPT_TAIL = 4;

/** Text being saved: both its ends in the preview, with the count left out and all of it a tap away; whole in the sheet. */
function Written({ lines, whole, testID }: { lines: CodeLine[]; whole?: boolean; testID?: string }) {
    const t = useT();
    const [all, setAll] = useState(false);
    if (whole) return <CodeBox lines={lines} testID={testID} />;
    // One line more is no longer than saying it is missing.
    const left = lines.length - EXCERPT_HEAD - EXCERPT_TAIL;
    if (left <= 1) return <WrappedCode lines={lines} testID={testID} />;
    const toggle = (
        <Button variant="secondary" size="sm" maxScale={CARD_MAX_SCALE} label={all ? t('prompt.showLess') : t('prompt.showAllLines', { n: lines.length })} onPress={() => setAll((v) => !v)} testID="perm-show-all-lines" />
    );
    return (
        <Placed>
            <Stack gap="xs">
                <WrappedCode lines={all ? lines : lines.slice(0, EXCERPT_HEAD)} testID={testID} />
                {all ? null : (
                    <LeftOut left={left}>
                        <Text role="caption" tone="warning" maxScale={NOTE_MAX_SCALE}>
                            {t('mobileApp.approval.linesLeftOut', { n: left })}
                        </Text>
                    </LeftOut>
                )}
                {all ? null : <WrappedCode lines={lines.slice(-EXCERPT_TAIL)} />}
                {toggle}
            </Stack>
        </Placed>
    );
}

const writtenLines = (text: string): CodeLine[] => linesOf(countBlanks(fileText(text, true))).map((line) => ({ text: line }));

/** The lines an edit changes, or the text a write saves, as they will land. */
function ChangePreview({ tool, args, whole }: { tool: string; args: Record<string, unknown>; whole?: boolean }) {
    const t = useT();
    const change = fileChange(tool, args);
    if (!change) return null;
    return (
        <Stack gap="xs" testID="perm-change">
            <Text role="label" weight="medium" maxScale={NOTE_MAX_SCALE}>
                {t(change.kind === 'edit' ? 'prompt.willChange' : change.kind === 'append' ? 'prompt.willAppend' : 'prompt.willWrite')}
            </Text>
            <LeadText code>
                {change.kind === 'edit' ? (
                    <Written
                        testID="perm-change-scroll"
                        whole={whole}
                        lines={change.lines.map((line) => ({
                            text: countBlanks(fileText(line, true), true),
                            tone: line.startsWith('+') ? 'success' : line.startsWith('-') ? 'danger' : 'secondary',
                        }))}
                    />
                ) : change.text ? (
                    <Written lines={writtenLines(change.text)} whole={whole} />
                ) : (
                    <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                        {t('prompt.emptyFile')}
                    </Text>
                )}
            </LeadText>
        </Stack>
    );
}

const CALENDAR_CHANGES = ['permission.calendar.newTitle', 'permission.calendar.newTime', 'permission.calendar.newLocation', 'permission.calendar.newDescription'] as const satisfies readonly MessageKey[];

/** Title, time, account and people of a calendar change, as the web card lists them. */
function CalendarDetails({ tool, args }: { tool: string; args: Record<string, unknown> }) {
    const t = useT();
    const { rows, peopleLabel, people } = calendarFacts(tool, args, t);
    const when = (v: (typeof rows)[number]['value']) =>
        v.kind === 'text' ? countBlanks(v.text) : v.when.raw ?? (v.when.allDay ? `${v.when.text} (${t.bare('permission.calendar.allDay')})` : v.when.text);
    // Whoever is told about it, being emailed, and everything that changes, under the event it is about.
    const news = new Set(CALENDAR_CHANGES.map((key) => t(key)));
    const changed = tool === 'calendar/update_calendar_event' ? rows.filter((r) => news.has(r.label)) : [];
    const leadRows = changed.length ? changed : rows.slice(0, 1);
    const row = ({ label, value }: (typeof rows)[number]) => (
        <Placed key={label}>
            <Stack gap="xs">
                <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                    {label}
                </Text>
                <LeadText>
                    <Content role="label">
                        {value.kind === 'text' && value.dir === 'ltr' ? (
                            <LtrText text={shownPath(value.text)} role="label" maxScale={NOTE_MAX_SCALE} />
                        ) : (
                            <ProseText text={when(value)} role="label" maxScale={NOTE_MAX_SCALE} />
                        )}
                    </Content>
                </LeadText>
            </Stack>
        </Placed>
    );
    const told = (
        <Stack gap="xs">
            <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                {peopleLabel}
            </Text>
            {people.map((person) => (
                <Content key={person} role="label">
                    <LtrText text={shownPath(person)} role="label" maxScale={NOTE_MAX_SCALE} />
                </Content>
            ))}
        </Stack>
    );
    return (
        <Stack gap="xs" testID="perm-calendar">
            {rows.map((r) => (leadRows.includes(r) ? <Lead key={r.label} row>{row(r)}</Lead> : row(r)))}
            {people.length ? <Lead row whole>{told}</Lead> : told}
        </Stack>
    );
}

/** What an event says in sentences; a direction mark there is part of the writing. */
const CALENDAR_PROSE = new Set(['title', 'location', 'description', 'expected_title', 'new_title', 'new_location', 'new_description']);

const AUTOMATION_WRITE_TOOLS = new Set(['create_automation', 'edit_automation']);
const AUTOMATION_FACT_KEYS = ['ref', 'name', 'every', 'at', 'days', 'quiet', 'check', 'say', 'prompt'] as const;

const argText = (args: Record<string, unknown>, key: string): string => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');

/** The settings an edit clears when it sends them empty; the PC ignores or refuses any other empty field. */
const CLEARABLE = { days: 'permission.automation.days', quiet: 'permission.automation.quiet', say: 'permission.automation.say', prompt: 'permission.automation.prompt' } as const satisfies Record<string, MessageKey>;
const clearedFields = (tool: string, args: Record<string, unknown>) =>
    tool === 'edit_automation' ? (Object.keys(CLEARABLE) as (keyof typeof CLEARABLE)[]).filter((key) => typeof args[key] === 'string' && !argText(args, key)) : [];

function hasAutomationFacts(tool: string, args: Record<string, unknown>): boolean {
    return args.alert === true || clearedFields(tool, args).length > 0 || AUTOMATION_FACT_KEYS.some((key) => argText(args, key) !== '');
}

/** The name, schedule and action of an automation change, so the card says what will run before it is approved. */
function AutomationFacts({ tool, args }: { tool: string; args: Record<string, unknown> }) {
    const t = useT();
    const rows: { label: string; text: string; dir: 'auto' | 'ltr'; command?: boolean; key?: MessageKey }[] = [];
    const push = (labelKey: MessageKey, text: string, dir: 'auto' | 'ltr' = 'auto', multiline = false) => {
        if (text) rows.push({ label: t(labelKey), text: dir === 'ltr' ? countBlanks(visibleStrict(text)) : shownExact(text, multiline), dir, key: labelKey });
    };
    if (tool === 'edit_automation') {
        push('permission.automation.target', argText(args, 'ref'));
        push('permission.automation.newName', argText(args, 'name'));
    } else {
        push('permission.automation.name', argText(args, 'name'));
    }
    // One phrase for the schedule; a part it can't read stays as sent, so the card never says less.
    const schedule = automationArgsPhrase({ every: argText(args, 'every'), at: argText(args, 'at'), days: argText(args, 'days') }, t);
    if (schedule) {
        rows.push({ label: t('permission.automation.when'), text: schedule, dir: 'auto' });
    } else {
        push('permission.automation.every', argText(args, 'every'), 'ltr');
        push('permission.automation.when', argText(args, 'at'));
        push('permission.automation.days', argText(args, 'days'));
    }
    push('permission.automation.quiet', argText(args, 'quiet'), 'ltr');
    if (args.alert === true) rows.push({ label: t('permission.automation.mode'), text: t('permission.automation.alertOnly'), dir: 'auto' });
    const check = argText(args, 'check');
    if (check) rows.push({ label: t('permission.automation.check'), text: shownCommand(check), dir: 'ltr', command: true, key: 'permission.automation.check' });
    push('permission.automation.say', argText(args, 'say'), 'auto', true);
    push('permission.automation.prompt', argText(args, 'prompt'), 'auto', true);
    for (const key of clearedFields(tool, args)) rows.push({ label: t(CLEARABLE[key]), text: t('mobileApp.approval.cleared'), dir: 'auto' });
    if (!rows.length) return null;
    // What it will do each time, under its name and schedule.
    const runs: readonly (MessageKey | undefined)[] = ['permission.automation.check', 'permission.automation.prompt', 'permission.automation.say'];
    // An edit leads with everything it changes, under the automation's name.
    const changed = tool === 'edit_automation' ? rows.filter((r) => r.key !== 'permission.automation.target') : rows.filter((r) => runs.includes(r.key));
    const leadRows = changed.length ? changed : rows.slice(0, 1);
    const row = ({ label, text, dir, command }: (typeof rows)[number]) => (
        <Placed key={label}>
            <Stack gap="xs">
                <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                    {label}
                </Text>
                <LeadText code={command}>
                    {command ? (
                        <Runs text={text} />
                    ) : (
                        <Content role="label">
                            {dir === 'ltr' ? <LtrText text={text} role="label" align="ltr" maxScale={NOTE_MAX_SCALE} /> : <ProseText text={text} role="label" maxScale={NOTE_MAX_SCALE} />}
                        </Content>
                    )}
                </LeadText>
            </Stack>
        </Placed>
    );
    return (
        <Stack gap="xs" testID="perm-automation">
            {rows.map((r) => (leadRows.includes(r) ? <Lead key={r.label} row>{row(r)}</Lead> : row(r)))}
        </Stack>
    );
}

/** Everyone an email goes to and every file that goes with it: each is read to its end. */
const SENT_FIELDS: ReadonlySet<string> = new Set(['To', 'Cc', 'Bcc', 'Attachments']);

/** A label and its value, read out as one. */
function LabelledRow({ spoken, testID, children }: { spoken: string; testID?: string; children: ReactNode }) {
    return (
        <Placed accessible accessibilityRole="text" accessibilityLabel={spoken} testID={testID}>
            {children}
        </Placed>
    );
}

interface ToolNames {
    tool: string;
    from?: string;
}

/** The connector's tool and who runs it, or the name of a tool with no title of its own. Null for every other tool, whose title says it. */
function toolNames(prompt: GaiaNotification): ToolNames | null {
    const call = mcpCall(prompt);
    if (call) return { tool: call.tool, from: call.server };
    const name = unlistedToolName(prompt);
    return name ? { tool: name } : null;
}

/** Each name beside its label, so the call under them stays in view; at large text a name that doesn't fit there goes under it, not split. */
function ToolRows({ names }: { names: ToolNames }) {
    const t = useT();
    const { space } = useTheme();
    const large = useWindowDimensions().fontScale > CARD_MAX_SCALE;
    const row = (key: 'prompt.row.tool' | 'prompt.row.from', name: string, testID: string) => (
        <LabelledRow spoken={`${t.bare(key)}: ${shownPath(name)}`} testID={testID}>
            <View style={{ flexDirection: 'row', flexWrap: large ? 'wrap' : 'nowrap', columnGap: space.sm }}>
                <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                    {t.bare(key)}
                </Text>
                <Content style={large ? { flexGrow: 1, flexShrink: 1, minWidth: 0 } : { flex: 1, minWidth: 0 }}>
                    <LtrText text={shownPath(name)} prose={key === 'prompt.row.from'} mono={key === 'prompt.row.tool'} unjoined={key === 'prompt.row.tool'} role="caption" maxScale={NOTE_MAX_SCALE} />
                </Content>
            </View>
        </LabelledRow>
    );
    return (
        <Placed>
            <Stack gap="xs" testID="perm-tool-rows">
                {names.tool ? row('prompt.row.tool', names.tool, 'perm-row-tool') : null}
                {names.from ? row('prompt.row.from', names.from, 'perm-row-from') : null}
            </Stack>
        </Placed>
    );
}

/** An email's header lines under translated labels; every value reads as it will be sent, with what doesn't show marked. */
function MailFacts({ header }: { header: MailHeader }) {
    const t = useT();
    const labels = new Map(MAIL_FIELDS);
    const bccOnly = mailBccOnly(header);
    return (
        <Stack gap="xs" testID="perm-mail-header">
            {header.fields.map(([label, value], i) => {
                const key = labels.get(label);
                const none = mailFieldEmpty(label, value);
                const alone = bccOnly && label === 'Bcc';
                const address = MAIL_ADDRESS_FIELDS.has(label);
                const text = none ? t('prompt.email.none') : address ? countBlanks(visibleStrict(value)) : shownProse(value, false);
                const field = (
                    <LabelledRow key={i} spoken={`${key ? t.bare(key) : label}: ${none ? t.bare('prompt.email.none') : text}`} testID={`perm-mail-${label.toLowerCase()}`}>
                        <Stack gap="xs">
                            {key ? (
                                <Text role="caption" tone={alone ? 'warning' : 'muted'} maxScale={NOTE_MAX_SCALE}>
                                    {t(key)}
                                </Text>
                            ) : null}
                            {none ? (
                                <Text role="label" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                                    {text}
                                </Text>
                            ) : (
                                <Content role="label">
                                    {address ? <LtrText text={text} role="label" tone={alone ? 'warning' : undefined} maxScale={NOTE_MAX_SCALE} /> : <ProseText text={text} role="label" maxScale={NOTE_MAX_SCALE} />}
                                </Content>
                            )}
                        </Stack>
                    </LabelledRow>
                );
                // Everyone it goes to, whatever comes before; the PC writes an empty To when there is only a Cc or Bcc.
                return SENT_FIELDS.has(label) && !none && value !== '' ? <Lead key={i} row whole>{field}</Lead> : field;
            })}
        </Stack>
    );
}

/** One file of a list: its whole path, with its content behind it. Its two parts are rows of the list itself, which is what the path's place is measured in. */
function FileRow({ file, whole }: { file: AskedFile; whole?: boolean }) {
    const t = useT();
    const { space } = useTheme();
    const [open, setOpen] = useState(false);
    const path = shownPath(file.path);
    const nameAt = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
    return (
        <>
            <Lead row whole>
                <Pressable onPress={() => setOpen((v) => !v)} accessibilityLabel={path} aria-expanded={open} testID="perm-file">
                    <Row gap="sm" align="start">
                        <FirstLine role="caption" maxScale={NOTE_MAX_SCALE}>
                            <Icon icon={open ? ChevronDown : ChevronRight} size="sm" tone="secondary" />
                        </FirstLine>
                        <Content style={{ flex: 1, minWidth: 0 }}>
                            <LeftToRight>
                                <Text role="caption" mono unjoined dir="ltr" align="ltr" maxScale={NOTE_MAX_SCALE}>
                                    {nameAt > 0 ? (
                                        <Text mono unjoined tone="muted" maxScale={NOTE_MAX_SCALE}>
                                            {`${heldLtr(breakPath(keepNames(path.slice(0, nameAt))))}\u200B`}
                                        </Text>
                                    ) : null}
                                    {heldLtr(keepNames(path.slice(nameAt)))}
                                </Text>
                            </LeftToRight>
                        </Content>
                    </Row>
                </Pressable>
            </Lead>
            {open ? (
                <Placed style={{ paddingStart: space.xl }}>
                    {file.append ? (
                        <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                            {t('prompt.files.added')}
                        </Text>
                    ) : null}
                    {file.content ? (
                        <Written lines={writtenLines(file.content)} whole={whole} />
                    ) : (
                        <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                            {t('prompt.emptyFile')}
                        </Text>
                    )}
                </Placed>
            ) : null}
        </>
    );
}

/** Where the files go and what they hold. */
function FilesDetails({ asked, whole }: { asked: AskedFiles; whole?: boolean }) {
    const t = useT();
    const many = asked.files.length > 1;
    const [only] = asked.files;
    // The card's heading names one file, but at large text may cut its end off.
    const headingCuts = useWindowDimensions().fontScale > CARD_MAX_SCALE;
    const name = many || !headingCuts || whole ? '' : shownPath(asked.files[0].path).replace(/^.*[\\/](?=.)/s, '');
    return (
        <Stack gap="sm" testID="perm-files">
            {name ? (
                <Lead row whole name="file-name">
                    <Content>
                        <LeftToRight>
                            <LtrText text={name} role="caption" mono unjoined align="ltr" maxScale={NOTE_MAX_SCALE} testID="perm-file-name" />
                        </LeftToRight>
                    </Content>
                </Lead>
            ) : null}
            <Lead row whole name="folder">
                <Content>
                    <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE} path>
                        {t(asked.outside ? 'prompt.files.inOutside' : 'prompt.files.in', { folder: markName(asked.folder) })}
                    </Text>
                </Content>
            </Lead>
            {asked.exists ? (
                <Text role="caption" tone="warning" testID="perm-files-exists" maxScale={NOTE_MAX_SCALE}>
                    {t(asked.files[0].append ? 'prompt.files.existsAdd' : 'prompt.files.exists')}
                </Text>
            ) : null}
            {many ? (
                // Every file named is a change of its own.
                asked.files.map((file, i) => <FileRow key={i} file={file} whole={whole} />)
            ) : (
                <Lead row>
                    <ChangePreview tool="write_file" args={{ file_path: only.path, content: only.content, append: only.append }} whole={whole} />
                </Lead>
            )}
        </Stack>
    );
}

/** Exactly what saving the files covers. */
function FilesCover({ asked, newIn }: { asked: AskedFiles; newIn?: string }) {
    const t = useT();
    return (
        <Text role="caption" tone="secondary" testID="perm-files-covers" maxScale={NOTE_MAX_SCALE}>
            {t.plural('prompt.files.covers', asked.files.length)}
            {asked.outside && !asked.exists ? ` ${t('prompt.files.readBack')}` : ''}
            {newIn ? ` ${t('prompt.files.folderCovers', { folder: markName(newIn) })}` : ''}
        </Text>
    );
}

/** The whole path of the folder a lasting answer covers, or null when it covers something else. */
function grantFolder(prompt: GaiaNotification, scope: string | undefined): string | null {
    const folder = scope && (alwaysScopeRef({ ...prompt, alwaysScope: scope })?.params as { folder?: unknown } | undefined)?.folder;
    return typeof folder === 'string' && folder ? folder : null;
}

type CallWarning = { key: string; testID?: string; text: string; pc?: boolean; path?: boolean; info?: boolean };

/** The lasting answer the card offers. A forwarded address asks every time, as on the PC, and a re-run of a declined call is allowed once or not at all. */
const lastingScope = (prompt: GaiaNotification, forwarded: boolean): string | undefined =>
    forwarded || prompt.tool === SKILL_REVIEW_TOOL || prompt.rerunQuestion?.trim() ? undefined : offeredScope(prompt);

/** What runs is listed before the rest, as on the PC. */
const runOrder = (key: string): number => (RUN_ARGS.includes(key) ? RUN_ARGS.indexOf(key) : RUN_ARGS.length);
/** Whether a listed argument runs and is short, so its last line is waited for. Its own lines count, not its name's. */
const endsSeen = ({ key, text }: ArgRow): boolean => runsByName(key) && isShortRun(text);

/** Text to run or save is waited for by its first lines, wherever it points. */
const TEXT_ARGS = [...RUN_ARGS, 'content', 'old_content', 'new_content'];
/** A web address, a path, an email address with or without a name, a phone number, or a host. */
const PLACE = /^(?:[a-z][a-z\d+.-]*:\/\/|mailto:|www\.|~?[\\/]|\.{1,2}[\\/]|[a-z]:[\\/])\S|^(?:[^\n]*<)?[^\s@<>]+@[^\s@<>]+>?$|^\+?[\d\s().-]{7,}$|^(?:(?:[^\s./:?#@]+\.)+[^\s\d./:?#@][^\s./:?#@]*\.?|(?:\d+\.){3}\d+|\[[\da-f:.]+\]|localhost)(?:[:/?#]\S*)?$/i;
const isPlace = (text: string): boolean => PLACE.test(text.trim()) || (/[\n,;]/.test(text) && text.split(/[\n,;]/).filter((it) => it.trim()).every((it) => PLACE.test(it.trim())));

/** Whether an argument says who or where the call reaches, by its name or its value at any depth, so it is read to its end. */
function saysWhere(name: string, given: unknown): boolean {
    if (TEXT_ARGS.includes(name)) return false;
    const left: [string, unknown][] = [[name, given]];
    while (left.length) {
        const [key, value] = left.pop()!;
        if (value === null || value === undefined || value === '') continue;
        if (nameLikeArg(key) || recipientArgs({ [key]: value }).length) return true;
        if (typeof value === 'string' && isPlace(value)) return true;
        if (Array.isArray(value)) for (const item of value) left.push([key, item]);
        else if (typeof value === 'object') for (const entry of Object.entries(value)) left.push(entry);
    }
    return false;
}

/** A name that may take the room of its value's first lines. */
const LONG_ARG_NAME = 24;

/** A listed argument. `whole`: read to its end, not only its first lines. */
interface ListedRow extends ArgRow {
    whole: boolean;
}

/** One line of a list that runs, without the list's own indent and comma; those of a list inside it stay. */
const listItem = (line: string): string => (/^ {2}(?! )/.test(line) ? line.slice(2).replace(/,$/, '') : line.slice(2));

/** The listed arguments, what runs first. A list that runs shows an item to a line, without its brackets. */
function listedRows(others: Record<string, unknown>, unknownTool: boolean): ListedRow[] {
    const given = Object.entries(others);
    return argRows(others)
        .map((row, i) => {
            const [key, value] = given[i];
            const text = RUN_ARGS.includes(key) && Array.isArray(value) ? row.text.split('\n').slice(1, -1).map(listItem).join('\n') || row.text : row.text;
            const where = saysWhere(key, value);
            // Where something goes follows the rule for names, line by line.
            const shown = where ? text.split('\n').map(visibleStrict).join('\n') : key === 'code' ? visibleCommand(text) : markJoiners(text);
            return { ...row, text: countBlanks(shown), coded: row.coded || shown !== text, whole: where || (unknownTool && row.key.length > LONG_ARG_NAME) };
        })
        .sort((a, b) => runOrder(a.key) - runOrder(b.key));
}

/** Whether a listed argument may be what runs or is saved, so it is seen before Allow though the tool shouldn't take it. */
function mayAct(key: string, args: Record<string, unknown>): boolean {
    const text = (name: string) => typeof args[name] === 'string';
    if (key === 'old_content' || key === 'new_content') return text('old_content') && text('new_content');
    return RUN_ARGS.includes(key) || (key === 'content' && text(key) && (text('file_path') || text('path')));
}

/** What a call is, worked out once: the body shows it and the card pins its warnings above the buttons. */
function describeCall(prompt: GaiaNotification, t: ReturnType<typeof useT>, windowsPc: boolean) {
    const tool = prompt.tool ?? '';
    const args = prompt.toolArgs ?? {};
    const asked = askedFiles(prompt);
    const paths = tool === PATH_ACCESS_TOOL ? askedPaths(args) : [];
    const chatOnly = chatOnlyScope(offeredScope(prompt));
    // Also a connector's tool: its lasting answer is this chat's only.
    const chatOnlyAnswer = isChatOnlyGrant(prompt);
    const automationFacts = AUTOMATION_WRITE_TOOLS.has(tool) && hasAutomationFacts(tool, args);
    const names = toolNames(prompt);
    const skillReview = tool === SKILL_REVIEW_TOOL;
    const exactText = skillReview
        ? (prompt.summary ?? '')
        : typeof args._exact_text === 'string'
          ? args._exact_text
          : EXACT_SUMMARY_TOOLS.has(tool)
            ? (prompt.summary ?? '')
            : '';
    // Only a tool GAIA knows has a main argument; any other's are all listed by name.
    const allListed = takesAnyArgs(prompt) && !exactText;
    // A request that isn't all here can only be denied.
    const cut = cutShort(prompt);
    const field = AUTOMATION_WRITE_TOOLS.has(tool) || asked || allListed ? { key: '', text: '' } : summarizeField(prompt);
    const detail = field.text;
    // A file list says where the files go itself, so the outside-the-folders note doesn't repeat it.
    const riskNote = typeof args._risk_note === 'string' && !asked ? args._risk_note : '';
    // Fast and light words an unchecked command's note in English; the common ones read in the UI language.
    // A forwarding note's two addresses stay LTR, with their hidden characters shown as codes.
    const forwarded = isForwardedNote(riskNote);
    const markedNote = shownNote(riskNote);
    const heldNote = heldWords(markedNote);
    const riskShown = !riskNote ? '' : forwarded ? riskNoteText(riskNote, t, markName) : (showsWholeScript(shownScript(tool, args)) && shownReachText(riskNote, t)) || riskNoteText(heldNote, t, undefined, cut);
    const outsidePath = outsideFolderPath(riskNote);
    const imageNote = imageNoteText(imageReader(prompt), t, markName);
    // A web read runs in no folder, so its card names none. A tool GAIA doesn't know has its folder listed with what it is sent.
    const folder = tool !== 'fetch_page' && !(allListed && !asked) && typeof args.working_directory === 'string' ? args.working_directory : '';
    // A file is approved on its content too: the path alone does not say what runs.
    const script = shownScript(tool, args);
    const code = callCode(prompt) || (script?.text?.trim() ? script.text : '');
    // GAIA screens a script's text but can't see what it does when it runs.
    const uncheckedNote = uncheckedNoteKey(prompt);
    const oneNote = cut || !!uncheckedNote;
    const codeNote = !oneNote && (code || CODE_TOOLS.has(tool)) && !riskNote ? t('prompt.codeRisk') : '';
    // The script is on the card already; the raw arguments don't repeat it.
    const detailArgs = script ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== '_script')) : args;
    const hasArgs = Object.keys(args).length > 0;
    const calendar = CALENDAR_WRITE_TOOLS.has(tool);
    const relayed = !hasArgs && COMMAND_SUMMARY_TOOLS.has(tool) ? splitCommandSummary(prompt.summary ?? '') : null;
    // Characters that don't show are shown as [U+XXXX]: the card is approved as it reads.
    const { shown, coded: detailCoded } = field.key === 'query' ? { shown: markExact(detail), coded: unseenExact(detail) } : shownField(field.key, detail);
    const shownDetail = countBlanks(shown);
    const detailIsPath = field.key === 'file_path' || field.key === 'path';
    const detailWhole = detailIsPath || saysWhere(field.key, detail);
    const command = callCommand(prompt) || (relayed?.command ?? '');
    // What the command runs when its own text hides it: base64 PowerShell, cmd's ^ escapes.
    const runs = command || (automationFacts ? argText(args, 'check') : '');
    const decoded = runs ? decodedPowerShell(runs) : '';
    const cmdRuns = windowsPc && runs.includes('^') ? cmdReading(runs) : '';
    const reading = cmdRuns === runs ? '' : cmdRuns;
    const change = fileChange(tool, args);
    const cutNote = cutNoteKey(prompt);
    const lasting = cut ? undefined : lastingScope(prompt, forwarded);
    const grants = [...new Set([lasting, lasting && prompt.changesScope].map((scope) => grantFolder(prompt, scope)))].filter((place): place is string => !!place && place !== asked?.folder);
    const added = addedByGaia(prompt);
    const { realPath } = added;
    const site = field.key === '_site' ? '' : added.site;
    const known = new Set([
        field.key,
        ...added.keys,
        '_risk_note',
        ...(typeof args._exact_text === 'string' ? ['_exact_text'] : []),
        ...(script ? ['_script'] : []),
        ...(callCode(prompt) && !allListed ? ['code'] : []),
        ...(folder || tool === 'fetch_page' ? ['working_directory'] : []),
        ...(change ? changeArgs(change, args) : []),
        ...(automationFacts ? [...AUTOMATION_FACT_KEYS, 'alert'] : []),
        ...(tool === PATH_ACCESS_TOOL ? ['kind', 'removed', ...(paths.length ? ['paths'] : [])] : []),
    ]);
    const others = asked || exactText || calendar ? null : unshownArgs(prompt, known);
    const otherRows = others ? listedRows(others, takesAnyArgs(prompt)) : [];
    // What GAIA asks about an image goes with it, so it reads as the words it is, not as raw arguments. With anything beside it, all of it is listed.
    const imageQuestion = imageReader(prompt) && otherRows.length === 1 && typeof others?.question === 'string' && others.question.trim() ? others.question : '';
    // Blanks were counted before the lines are barred: a bar would hide a blank line from the count.
    const othersText = imageQuestion ? shownExact(imageQuestion) : argLines(otherRows);
    const mail = exactText && !skillReview ? splitMailHeader(exactText) : null;
    // The summary, when it is all there is to show.
    const summaryAlone = !(hasArgs && takesAnyArgs(prompt)) && !detail && !asked && !paths.length && !code && !exactText && !relayed && !calendar && !automationFacts ? mcpSummaryArgs(prompt) : '';
    // A connector's relayed summary is its arguments in one line.
    const summaryListed = !!summaryAlone && summaryIsArgs(prompt);
    const automationHidden =
        automationFacts &&
        ([args.name, args.ref, args.say, args.prompt, args.days, args.at].some(unseenExact) ||
            [args.every, args.quiet].some(unseenStrict) ||
            unseenCommand(args.check));
    const calendarUnseen = calendar && hasArgs ? calendarFacts(tool, args, t).unseenNote : '';
    // The event's guests, account and other names; a note that explains the codes already covers them.
    const calendarHidden = calendar && !calendarUnseen && !riskNote.includes('[U+XXXX]') && (Object.entries(args).some(([key, value]) => !CALENDAR_PROSE.has(key) && unseenExact(value)) || [args.calendar_account, args.notify_attendees].flat().some(unseenStrict));
    const hidden =
        detailCoded ||
        automationHidden ||
        calendarHidden ||
        [mail ? exactText : '', calendar && !hasArgs ? prompt.summary : ''].some(unseen) ||
        [relayed?.extras, mail ? '' : exactText, prompt.rerunQuestion, prompt.autoReason, prompt.autoReasonDetail, summaryAlone].some(unseenExact) ||
        (summaryListed && visibleBlankRuns(summaryAlone) !== summaryAlone) ||
        (imageQuestion ? unseenExact(imageQuestion) : otherRows.some(({ coded }) => coded)) ||
        mail?.fields.some(([label, value]) => MAIL_ADDRESS_FIELDS.has(label) && unseenStrict(value)) ||
        (CODE_TOOLS.has(tool) ? unseenSourceCode(code) : unseenCommand(code)) ||
        [command, decoded].some(unseenCommand) ||
        [...noteLines(riskNote), ...noteLines(relayed?.note ?? ''), args.path, folder, realPath, site, relayed?.folder, names?.tool, names?.from, asked?.folder, ...(asked?.files.map((f) => f.path) ?? []), ...paths, ...grants].some(unseenStrict);
    const changeUnseen = change
        ? change.kind === 'edit'
            ? fileUnseen(args.old_content) || fileUnseen(args.new_content)
            : fileUnseen(change.text)
        : false;
    // Notes the person must read before approving, in the order the body showed them.
    const warnings: CallWarning[] = [];
    if (cutNote) warnings.push({ key: 'cut', testID: 'perm-cut-short', text: cutNoteText(prompt, t, markName) ?? '' });
    if (riskNote && !(oneNote && saysAnyCode(riskNote))) {
        warnings.push(imageNote ? { key: 'risk', testID: 'perm-risk-note', text: imageNote } : outsidePath ? { key: 'risk', text: t('prompt.outsideFolders', { path: markName(outsidePath) }), path: true } : { key: 'risk', testID: 'perm-risk-note', info: !!uncheckedNote && isReachNote(riskNote), ...(riskShown === heldNote ? { text: markedNote, pc: true } : { text: riskShown }) });
    }
    if (script?.hiddenLines) {
        warnings.push({
            key: 'script-more',
            testID: 'perm-script-more',
            text: t.plural('prompt.scriptMoreLines', script.hiddenLines, { n: script.hiddenLines }),
        });
    }
    // An unsure script's reason is the deny-only note itself; one copy is enough.
    if (script?.unreadable && !script.variable && SCRIPT_UNREADABLE[script.unreadable] !== cutNote) {
        warnings.push({ key: 'script-unreadable', testID: 'perm-script-unreadable', text: t(SCRIPT_UNREADABLE[script.unreadable]) });
    }
    if (uncheckedNote) warnings.push({ key: 'script-unchecked', testID: 'perm-script-unchecked', text: t(uncheckedNote) });
    if (codeNote) warnings.push({ key: 'code-risk', testID: 'perm-code-risk', text: codeNote });
    if (hidden) warnings.push({ key: 'hidden', testID: 'perm-hidden-note', text: t('prompt.hiddenChars') });
    if (relayed?.note && !(oneNote && saysAnyCode(relayed.note))) {
        const written = shownNote(relayed.note);
        const said = relayedNoteText(written, t);
        warnings.push(said === written ? { key: 'relayed', text: written, pc: true } : { key: 'relayed', text: said });
    }
    if (calendarUnseen) warnings.push({ key: 'calendar-unseen', testID: 'perm-calendar-unseen', text: calendarUnseen });
    if (changeUnseen || (asked && asked.files.length > 1 && askedFilesUnseen(asked))) {
        warnings.push({ key: 'change-unseen', testID: 'perm-change-unseen', text: t('prompt.unseenChars') });
    }

    return {
        tool, args, asked, paths, chatOnly, chatOnlyAnswer, skillReview, detail, realPath, site, riskNote, forwarded, automationFacts, folder, script, code: allListed ? '' : code, detailArgs, exactText, hasArgs, calendar, relayed, grants, othersText, otherRows, imageQuestion,
        shownDetail, detailIsPath, detailWhole, command, decoded, reading, mail, names, warnings, cut, summary: prompt.summary, summaryAlone, summaryListed, allListed, rerunQuestion: prompt.rerunQuestion,
    };
}

type CallFacts = ReturnType<typeof describeCall>;

/** The most a card draws of what runs or is sent: its lines, and the rows they wrap to on a phone. A longer request can't be read, or drawn in time, so it can only be denied. */
const MAX_LINES = 500;
const MAX_ROWS = 1000;
/** A row of code on a phone at the usual text size. Fixed, so the same request gets the same answers on any screen. */
const ROW_COLUMNS = 40;
/** What a request over that limit still shows of each text or list. */
const BEGINNING = { lines: 12, characters: 480, items: 12 };

/** Each value of a request whose card gives every one its own row, with the line breaks it is drawn with. */
const valuesIn = (value: unknown): string[] =>
    typeof value === 'string' ? [shownProse(value)] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(valuesIn) : [];

/** The texts the card draws whole, as it draws them. Saved text shows both its ends instead. */
function drawnWhole(facts: CallFacts): string[] {
    const { tool, args, asked, automationFacts, calendar, code, command, decoded, detailIsPath, exactText, grants, hasArgs, names, othersText, paths, reading, realPath, relayed, rerunQuestion, shownDetail, site, summary, warnings } = facts;
    return [
        shownExact(rerunQuestion ?? ''),
        shownPath(names?.tool ?? ''),
        shownPath(names?.from ?? ''),
        detailIsPath ? '' : shownDetail,
        code && shownCode(tool, code),
        shownExact(exactText),
        relayed ? shownCommand(relayed.command) : '',
        shownExact(relayed?.extras ?? ''),
        shownCommand(decoded),
        shownCommand(reading),
        ...((calendar && hasArgs) || automationFacts ? valuesIn(args) : []),
        exactText || relayed ? '' : shownExact(summary ?? ''),
        paths.join('\n'),
        realPath,
        site,
        asked && asked.files.length > 1 ? asked.files.map((file) => shownPath(file.path)).join('\n') : '',
        grants.join('\n'),
        othersText,
        ...warnings.map(({ text }) => text),
    ].filter(Boolean);
}

function drawsTooMuch(texts: string[]): boolean {
    let lines = 0;
    let rows = 0;
    for (const text of texts) {
        for (const line of text.split('\n')) {
            lines += 1;
            rows += Math.max(1, Math.ceil(line.length / ROW_COLUMNS));
            if (lines > MAX_LINES || rows > MAX_ROWS) return true;
        }
    }
    return false;
}

function beginningOf(value: unknown): unknown {
    if (typeof value === 'string') {
        const start = value.split('\n', BEGINNING.lines).join('\n').slice(0, BEGINNING.characters);
        // Never half of a character.
        return start.length < value.length ? `${start.replace(/[\uD800-\uDBFF]$/, '')}\u2026` : value;
    }
    if (Array.isArray(value)) return value.slice(0, BEGINNING.items).map(beginningOf);
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).slice(0, BEGINNING.items).map(([key, item]) => [key, beginningOf(item)]));
    return value;
}

/** The request as the card can show it: one too long to draw is its beginning only, marked cut, which nothing can allow. */
export function drawablePrompt(prompt: GaiaNotification, t: ReturnType<typeof useT>, windowsPc: boolean): GaiaNotification {
    if (!drawsTooMuch(drawnWhole(describeCall(prompt, t, windowsPc)))) return prompt;
    const names = toolNames(prompt);
    const [tool, from] = [names?.tool, names?.from].map(beginningOf) as (string | undefined)[];
    return {
        ...prompt,
        ...(from === undefined ? { toolLabel: tool ?? prompt.toolLabel } : { mcpServerLabel: from, mcpTool: tool }),
        toolArgs: beginningOf(prompt.toolArgs) as GaiaNotification['toolArgs'],
        summary: beginningOf(prompt.summary) as string | undefined,
        rerunQuestion: beginningOf(prompt.rerunQuestion) as string | undefined,
        alwaysScope: undefined,
        changesScope: undefined,
        argsTruncated: true,
    };
}

/** The warnings, pinned just above the buttons so a long card can't scroll them out of view. */
function CallWarnings({ warnings, sheet, maxScale = NOTE_MAX_SCALE }: { warnings: CallWarning[]; sheet?: boolean; maxScale?: number }) {
    if (!warnings.length) return null;
    return (
        <Stack gap="xs" testID={sheet ? 'perm-sheet-warnings' : 'perm-warnings'}>
            {warnings.map(({ key, testID, text, pc, path, info }) => {
                const look = { role: 'caption', tone: info ? 'secondary' : 'warning', testID: testID && sheet ? `${testID}-sheet` : testID, accessibilityRole: key === 'risk' ? 'text' : undefined, maxScale } as const;
                return pc ? (
                    <LeftToRight key={key}>
                        <LtrText {...look} text={text} align="ltr" />
                    </LeftToRight>
                ) : (
                    <Text key={key} {...look} path={path}>
                        {text}
                    </Text>
                );
            })}
        </Stack>
    );
}

/** Whether the call holds a run of blanks the card counts instead of drawing. `coded`: a run of odd spaces shows as its code. */
function countsBlanks(value: unknown, coded: boolean): boolean {
    if (typeof value === 'string') {
        const text = value.replace(/\r\n/g, '\n');
        const drawn = coded ? visibleBlankRuns(text) : text;
        return countBlanks(drawn) !== drawn;
    }
    return typeof value === 'object' && value !== null && Object.values(value).some((item) => countsBlanks(item, coded));
}

/** The last part of a request's path, where that is all it names and shows as it is; else empty. */
function plainFileName({ detailIsPath, detail, realPath, otherRows }: CallFacts, windowsPc: boolean): string {
    const name = detailIsPath && !realPath && !otherRows.length ? (detail.split(windowsPc ? /[\\/]/ : '/').pop() ?? '') : '';
    return shownPath(name) === name && name.trim() === name ? name : '';
}

/** Whether the call has anything `CallMain` would show. */
const hasMain = (facts: CallFacts): boolean => facts.hasArgs || !!(facts.names || facts.summary || facts.rerunQuestion?.trim() || facts.grants.length);

type LeadPart = 'code' | 'mail' | 'exact' | 'relayed' | 'calendar' | 'automation' | 'change' | 'detail' | 'others' | 'paths' | 'summary' | 'names';

/** Which part of `CallMain` is what runs, or is sent or saved: nothing allows the call until its first lines have been in view. */
function leadPart(facts: CallFacts): LeadPart {
    const { tool, args, asked, automationFacts, calendar, code, command, exactText, mail, names, othersText, paths, relayed, shownDetail, skillReview, summaryAlone } = facts;
    if (skillReview && exactText) return 'exact';
    // Which argument is the code is the tool's to say, so one GAIA doesn't know leads with all of them.
    if (code && !(othersText && takesAnyArgs({ tool }))) return 'code';
    if (exactText) return mail ? 'mail' : 'exact';
    if (relayed) return 'relayed';
    if (calendar) return 'calendar';
    if (automationFacts) return 'automation';
    if (asked || fileChange(tool, args)) return 'change';
    if (command && shownDetail) return 'detail';
    if (othersText) return 'others';
    if (paths.length) return 'paths';
    if (shownDetail) return 'detail';
    return names && !summaryAlone ? 'names' : 'summary';
}

/** What the call does: whole and wrapped where it runs or is sent, both ends of what it saves. `sheet` boxes each part and shows every line. */
const CallMain = memo(function CallMain({ facts, sheet }: { facts: CallFacts; sheet?: boolean }) {
    const t = useT();
    const { tool, args, asked, paths, detail, realPath, site, automationFacts, folder, script, code, exactText, hasArgs, calendar, relayed, shownDetail, detailIsPath, detailWhole, command, decoded, reading, mail, names, summary, summaryAlone, grants, othersText, otherRows } = facts;
    const caption = (text: string, testID?: string) => (
        <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE} testID={testID}>
            {text}
        </Text>
    );
    // What the PC says of the call may quote it, so it keeps the order it is written in.
    const exactCaption = (text: string) => (
        <Content>
            <LeftToRight>
                <LtrText text={text} role="caption" tone="secondary" align="ltr" maxScale={NOTE_MAX_SCALE} />
            </LeftToRight>
        </Content>
    );
    const pathLine = (path: string, testID?: string) => (
        <Content key={path}>
            <LeftToRight>
                <LtrText text={keepNames(shownPath(path))} role="caption" mono unjoined align="ltr" maxScale={NOTE_MAX_SCALE} path testID={testID} accessibilityLabel={shownPath(path)} />
            </LeftToRight>
        </Content>
    );
    const inFolder = (path: string) => (
        <Content>
            <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE} accessibilityLabel={`${t.bare('prompt.in')} ${visibleStrict(path)}`}>
                {t.bare('prompt.in')} <Text mono unjoined maxScale={NOTE_MAX_SCALE}>{mark(breakPath(keepNames(shownPath(path))))}</Text>
            </Text>
        </Content>
    );
    // A re-run of a call the person declined: the PC's own question, said first, its blank lines kept to set the call apart.
    const rerunQuestion = (facts.rerunQuestion ?? '').trim();
    const lead = leadPart(facts);
    // What the counts stand for follows what runs, so it never takes the room of its first lines.
    const blanksNote = countsBlanks(args, facts.allListed) || countsBlanks([summary, rerunQuestion, names], facts.summaryListed) ? caption(t('mobileApp.approval.blanksCounted'), sheet ? undefined : 'perm-blanks-note') : null;
    const part = (name: LeadPart, node: ReactNode) =>
        name === lead ? (
            <>
                {node ? <Lead>{node}</Lead> : null}
                {blanksNote}
            </>
        ) : (
            node
        );
    const detailText = !shownDetail ? null : detailIsPath ? pathLine(detail) : command ? <Runs text={shownDetail} boxed={sheet} /> : <Exact text={shownDetail} boxed={sheet} />;
    const detailPart =
        detailText && lead !== 'detail' && (command || detailWhole || lead === 'others') ? (
            <Lead own whole={detailWhole} name="detail">
                {detailText}
            </Lead>
        ) : (
            part('detail', detailText && detailWhole ? <Lead row whole name="detail">{detailText}</Lead> : detailText)
        );
    const codeText = !code ? null : sheet ? <CodeBox lines={linesOf(shownCode(tool, code)).map((text) => ({ text }))} /> : <Runs text={shownCode(tool, code)} />;
    const listed = (rows: ArgRow[], testID?: string, ends = false) => <Exact text={argLines(rows)} code ends={ends} testID={testID} />;
    // Beside what the tool is known to do, only what may act or says where it goes is waited for; with nothing known, the first lines of every argument.
    const eachSeen = lead === 'others' && !facts.imageQuestion && !sheet;
    const beside = lead === 'others' || sheet ? [] : otherRows.filter(({ key, whole }) => whole || mayAct(key, args));
    const rest = otherRows.filter((row) => !beside.includes(row));
    const othersNode = !othersText ? null : facts.imageQuestion ? (
        <Lead row whole>
            <Exact text={othersText} boxed={sheet} prose testID="perm-other-args" />
        </Lead>
    ) : (
        <ArgsBox sheet={sheet}>
            {beside.map((row) => <Lead key={row.key} own whole={row.whole} name="arg">{listed([row], 'perm-seen-arg', endsSeen(row))}</Lead>)}
            {eachSeen ? <SeenRows rows={rest} /> : rest.length ? listed(rest, 'perm-other-args') : null}
        </ArgsBox>
    );
    const summaryParts = facts.summaryListed ? { text: visibleBlankRuns(summaryAlone), note: '' } : splitSummaryNote(summaryAlone, t, facts.cut);
    const summaryLine = !summaryAlone ? null : exactCaption(shownExact(summaryParts.text));
    const summaryText = !summaryParts.note ? summaryLine : (
        <Stack gap="xs">
            {summaryLine}
            <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE} testID="perm-summary-note">
                {summaryParts.note}
            </Text>
        </Stack>
    );
    const exactLines = exactText ? <Exact text={shownExact(exactText)} boxed={sheet} testID="perm-exact-text" /> : null;
    const summaryLead = summaryText && names ? <Lead row whole>{summaryText}</Lead> : summaryText;
    return (
        <Placed>
            <Stack gap="sm">
                {rerunQuestion ? (
                    <LeftToRight>
                        <LtrText text={shownExact(rerunQuestion)} role="label" align="ltr" testID="perm-rerun-question" maxScale={NOTE_MAX_SCALE} />
                    </LeftToRight>
                ) : null}
                {part(
                    'names',
                    !names ? null : lead === 'names' ? (
                        <Lead row whole>
                            <ToolRows names={names} />
                        </Lead>
                    ) : (
                        <ToolRows names={names} />
                    ),
                )}
                {command ? null : detailPart}
                {realPath ? (
                    <Lead own whole name="real-path">
                        <Stack gap="xs">
                            <Text role="caption" tone="warning" maxScale={NOTE_MAX_SCALE}>
                                {t('mobileApp.approval.realPath')}
                            </Text>
                            {pathLine(realPath, 'perm-real-path')}
                        </Stack>
                    </Lead>
                ) : null}
                {site ? <Lead own whole name="site">{inFolder(site)}</Lead> : null}
                {folder ? <Lead own whole name="folder">{inFolder(folder)}</Lead> : null}
                {relayed?.folder ? <Lead own whole name="folder">{inFolder(relayed.folder)}</Lead> : null}
                {grants.map((place) => (
                    <Lead key={place} own whole name="grant">
                        <Stack gap="xs">
                            {caption(t('mobileApp.approval.grantFolder'))}
                            {pathLine(place, 'perm-grant-folder')}
                        </Stack>
                    </Lead>
                ))}
                {/* Above the command, which may be long: the box holds everything that must be seen. */}
                {decoded ? caption(t('prompt.decodedCommand')) : null}
                {decoded ? <Lead own name="decoded"><Runs text={shownCommand(decoded)} boxed={sheet} testID="perm-decoded" /></Lead> : null}
                {reading ? caption(t('prompt.cmdReading')) : null}
                {reading ? <Lead own name="reading"><Runs text={shownCommand(reading)} boxed={sheet} testID="perm-cmd-reading" /></Lead> : null}
                {command ? detailPart : null}
                {lead !== 'code' && codeText ? <Lead own>{codeText}</Lead> : part('code', codeText)}
                {script?.text != null && !script.text.trim() ? caption(t('prompt.scriptEmpty'), 'perm-script-empty') : null}
                {mail?.before ? <Exact prose text={shownProse(mail.before)} boxed={sheet} /> : null}
                {part('mail', mail ? <MailFacts header={mail} /> : null)}
                {mail ? (
                    <Lead own name="body">
                        <Exact prose text={shownProse(mail.body)} boxed={sheet} testID="perm-exact-text" />
                    </Lead>
                ) : (
                    part('exact', facts.skillReview && exactLines ? <Lead row whole name="review">{exactLines}</Lead> : exactLines)
                )}
                {part('relayed', relayed ? <Runs text={shownCommand(relayed.command)} boxed={sheet} /> : null)}
                {relayed?.extras ? exactCaption(shownExact(relayed.extras, false)) : null}
                {part('calendar', !calendar ? null : hasArgs ? <CalendarDetails tool={tool} args={args} /> : summary ? <Exact prose text={shownProse(summary)} boxed={sheet} /> : null)}
                {part('automation', automationFacts ? <AutomationFacts tool={tool} args={args} /> : null)}
                {part('summary', summaryLead && facts.summaryListed ? <ArgsBox sheet={sheet}>{summaryLead}</ArgsBox> : summaryLead)}
                {part(
                    'paths',
                    paths.length ? (
                        <Lead row whole>
                            <Stack gap="xs" testID="perm-paths">
                                {paths.map((path) => pathLine(path))}
                            </Stack>
                        </Lead>
                    ) : null,
                )}
                {part('change', asked ? <FilesDetails asked={asked} whole={sheet} /> : fileChange(tool, args) ? <Lead row><ChangePreview tool={tool} args={args} whole={sheet} /></Lead> : null)}
                {facts.imageQuestion ? caption(t('prompt.image.asks')) : null}
                {part('others', othersNode)}
            </Stack>
        </Placed>
    );
});

/** Whether `CallNotes` shows anything. */
const hasNotes = (facts: CallFacts, question: string, autoReason?: string): boolean =>
    !!autoReason || (requiresFreshConsent(facts.tool) && !!question) || facts.chatOnly?.kind === 'reading' || !!facts.asked || (facts.hasArgs && !facts.exactText);

/** What there is to know about the call beyond what it does: why it asks, what an answer covers, the raw arguments. */
function CallNotes({ facts, question, autoReason, inCard }: { facts: CallFacts; question: string; autoReason?: string; inCard?: boolean }) {
    const t = useT();
    const { tool, args, asked, chatOnly, detailArgs, exactText, hasArgs } = facts;
    const [showArgs, setShowArgs] = useState(false);
    return (
        <Stack gap="sm">
            {autoReason ? (
                <Text role="caption" tone="secondary" testID="perm-auto-reason" accessibilityRole="text" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.autoReason')} <Text dir="auto">{autoReason}</Text>
                </Text>
            ) : null}
            {requiresFreshConsent(tool) && question ? (
                <Text role="label" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {question}
                </Text>
            ) : null}
            {chatOnly?.kind === 'reading' ? (
                <Text role="caption" tone="secondary" testID="perm-files-covers" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.files.readingCovers', { folder: markName(shortScope(` ${chatOnly.folder}`).trim()) })}
                </Text>
            ) : null}
            {asked ? <FilesCover asked={asked} newIn={chatOnly ? shortScope(` ${chatOnly.folder}`).trim() : undefined} /> : null}
            {hasArgs && !exactText && inCard ? (
                // The card's one look for "there is more", whether it opens here or in a sheet.
                <Stack gap="sm" testID="perm-details">
                    <Button
                        label={t(fileChange(tool, args) || asked ? 'prompt.technicalDetails' : 'mobileApp.permission.showDetails')}
                        iconEnd={showArgs ? ChevronDown : ChevronRight}
                        expanded={showArgs}
                        full
                        maxScale={CARD_MAX_SCALE}
                        onPress={() => setShowArgs((v) => !v)}
                        testID="perm-details-toggle"
                    />
                    {showArgs ? <Collapsible text={shownExact(argsText(detailArgs))} /> : null}
                </Stack>
            ) : hasArgs && !exactText ? (
                <Disclosure
                    title={t(fileChange(tool, args) || asked ? 'prompt.technicalDetails' : 'prompt.details')}
                    open={showArgs}
                    maxScale={CARD_MAX_SCALE}
                    onToggle={() => setShowArgs((v) => !v)}
                    testID="perm-details"
                >
                    <Collapsible text={shownExact(argsText(detailArgs))} />
                </Disclosure>
            ) : null}
        </Stack>
    );
}

/** Allow, in points from the top of the page's answers. */
interface AllowSpan {
    top: number;
    end: number;
}

/** The full-screen approval's frame: one scrolling page in reading order, whose `pinned` part stays at the top once reached, and a bar fixed below it. */
function ApprovalPage({
    head,
    pinned,
    least,
    answersHeight,
    allow,
    children,
    answers,
    bar,
    one,
    onFits,
    whole,
    onRelayout,
    onPreviewShows,
    onAllowShows,
    onScrolls,
    onMore,
    onEscape,
    failed,
    failedHeight,
    onShownFailure,
    onSelfScrolled,
    notesPart,
    reduced,
}: {
    head: ReactNode;
    /** Given the most height it can take and still leave an answer in view under it, and what it can take with all the rest on the screen, null when that is too little. */
    pinned: ((room: number, beside: number | null) => ReactNode) | null;
    /** The least height `pinned` takes when it has more to show. */
    least: number;
    /** What `answers` takes, all of it. */
    answersHeight: number;
    /** Null without an Allow. */
    allow: AllowSpan | null;
    children: ReactNode;
    answers: ReactNode;
    bar: ReactNode;
    /** What `answers` takes with Deny and the deadline under Allow, and the height of the bar's countdown; null while unmeasured. */
    one: { answers: number; line: number; isOne: boolean } | null;
    /** Told whether the whole request fits without scrolling, with both answers on the page. */
    onFits(fits: boolean): void;
    /** How tall `pinned` is with nothing left to scroll inside it. */
    whole: number;
    onRelayout(): void;
    /** Told whether the whole preview is in the part of the page that shows. */
    onPreviewShows(shows: boolean): void;
    /** Told whether all of Allow is in view. */
    onAllowShows(allow: boolean): void;
    /** Told whether the page is too tall for the screen even with the box at its least; null until it is laid out. */
    onScrolls(scrolls: boolean | null): void;
    /** Told whether anything on the page is out of view below. */
    onMore(more: boolean): void;
    onEscape(): void;
    /** A new failed answer, at the end of the page, and its height; empty while there is none. */
    failed: string;
    failedHeight: number;
    /** The page is about to move to the failure, or has stopped. */
    onShownFailure(): void;
    /** Whether what is on screen got there by the page's own scroll, not the person's. */
    onSelfScrolled(on: boolean): void;
    /** Told which part of `children` shows. */
    notesPart: BoxPartStore;
    reduced: boolean;
}) {
    const insets = useSafeAreaInsets();
    const { colors, space } = useTheme();
    const { fontScale } = useWindowDimensions();
    const [region, setRegion] = useState(Infinity);
    const [height, setHeight] = useState(0);
    const [below, setBelow] = useState(false);
    // Once a finger has moved the page, nothing on it moves to where Deny was.
    const touched = useRef(false);
    const [childrenHeight, setChildrenHeight] = useState(0);
    const [headHeight, setHeadHeight] = useState(0);
    const [boxPart] = useState(boxPartStore);
    const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
    const held = useRef({ finger: false, drag: false });
    // The page scrolled itself: what that brought into view hasn't been seen by anyone.
    const selfScrolled = useRef(false);
    // Where that scroll was sent: a late event from it reports the same place.
    const selfTo = useRef(0);
    const seen = useRef({ shows: false, from: 0, to: 0 });
    const seenNotes = useRef<BoxPart>({ from: 0, to: 0 });
    const due = useRef(false);
    const moving = useRef(false);
    const showTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const at = useRef<{ scrolled: number; region?: number; head?: number; pinned?: number; notes?: number; content?: number }>({ scrolled: 0 });
    const [pinnedHeight, setPinnedHeight] = useState(0);
    // All that is under the pinned box fits below it, so the box never covers a button.
    const under = childrenHeight + answersHeight + space.lg;
    const room = region - under - 2 * space.md;
    // With all the rest on the screen too, the box takes what is left, and only it scrolls.
    const beside = room - space.lg - headHeight;
    // The bar's line for hints comes with this and makes the region smaller, so its own height must not count here: the two would take turns.
    const scrolls = headHeight > 0 && childrenHeight > 0 && beside < (pinned ? Math.min(least, whole || Infinity) : 0);
    const laid = headHeight > 0 && childrenHeight > 0 && region < Infinity;
    useLayoutEffect(() => onScrolls(laid ? scrolls : null), [onScrolls, laid, scrolls]);
    // A box that can't leave that much scrolls by with the page instead. One that can shrink to it stays pinned while it does.
    const pins = room >= least || pinnedHeight + under <= region + 1;
    const covers = pins && !!pinned;
    const hasPinned = !!pinned;
    const { answers: oneAnswers, line: oneLine, isOne } = one ?? {};
    const ownScroll = useCallback(
        (on: boolean) => {
            selfScrolled.current = on;
            onSelfScrolled(on);
        },
        [onSelfScrolled],
    );
    const place = useCallback(() => {
        const { scrolled, region: shown, head: headHeight, pinned: tall, notes, content } = at.current;
        // With the whole page on screen, nothing is left that only the page's own scroll brought there.
        if (selfScrolled.current && !moving.current && shown !== undefined && content !== undefined && content <= shown + 1) ownScroll(false);
        const more = shown !== undefined && content !== undefined && content - space.lg > scrolled + shown + 1;
        if (shown !== undefined && content !== undefined) onMore(more);
        setBelow(more);
        // What Allow waits to see doesn't count while under the bottom fade.
        const clear = shown === undefined ? undefined : shown - (more ? Math.min(SCROLL_FADE_WIDTH * Math.max(1, fontScale), shown / 4) : 0);
        // Added up from the heights above it: a browser reports a view's new height, never its new place.
        const answersAt = headHeight === undefined || tall === undefined || notes === undefined ? undefined : space.lg + headHeight + tall + notes;
        const from = scrolled + (covers ? (tall ?? 0) : 0) - 1;
        const shows = (top: number, end: number) => shown !== undefined && answersAt !== undefined && answersAt + top >= from && answersAt + end <= scrolled + shown + 1;
        onAllowShows(!!allow && allow.end > allow.top && shows(allow.top, allow.end));
        if (shown === undefined || clear === undefined || headHeight === undefined || tall === undefined) return;
        if (oneAnswers !== undefined && oneLine !== undefined && notes !== undefined && height > 0) {
            const need = space.lg + headHeight + Math.max(tall, hasPinned ? whole + 2 * space.md : 0) + notes + oneAnswers + space.lg;
            const bar = space.xs + oneLine + insets.bottom + space.md;
            // Room to spare before it takes this layout, none needed to keep it, so it can't flip back and forth.
            const fits = need + (isOne ? 0 : space.lg) <= height - insets.top - bar;
            // A screen reader or a keyboard scrolls without a finger.
            onFits(fits && (isOne || (!touched.current && scrolled <= 1)));
        } else onFits(false);
        const start = space.lg + headHeight;
        const top = pins ? Math.max(start, scrolled) : start;
        // The gap under the box may be cut.
        const inView = top >= scrolled - 1 && top + tall - space.md <= scrolled + clear + 1;
        const box = top + space.md;
        const within = (y: number) => Math.min(tall, Math.max(0, y - box));
        const self = selfScrolled.current;
        // What the page's own scroll brought into view doesn't count.
        const counted = (was: BoxPart, from: number, to: number): BoxPart => {
            const first = self ? Math.max(was.from, from) : from;
            return { from: first, to: Math.max(first, self ? Math.min(was.to, to) : to) };
        };
        const ofBox = counted(seen.current, within(scrolled), within(scrolled + clear));
        seen.current = { shows: inView && (!self || seen.current.shows), ...ofBox };
        onPreviewShows(seen.current.shows);
        boxPart.set(ofBox);
        const under = start + tall;
        seenNotes.current = counted(seenNotes.current, scrolled + (covers ? tall : 0) - under, scrolled + clear - under);
        notesPart.set(seenNotes.current);
    }, [pins, covers, allow, oneAnswers, oneLine, isOne, whole, hasPinned, height, fontScale, insets.top, insets.bottom, space.xs, space.lg, space.md, onFits, onPreviewShows, onAllowShows, onMore, boxPart, notesPart, ownScroll]);
    useLayoutEffect(place, [place]);
    const laidOut = (now: Partial<typeof at.current>) => {
        Object.assign(at.current, now);
        place();
    };
    const onScrolled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
        const y = contentOffset.y;
        // A page that got shorter pulls its scroll back to the new end: nobody moved it.
        if (selfScrolled.current && !moving.current && y < selfTo.current && y >= contentSize?.height - layoutMeasurement?.height - 1) selfTo.current = y;
        if (moving.current) settle(Math.abs(y - selfTo.current) <= 1);
        // A mouse wheel, a keyboard or a screen reader scrolls with no drag.
        else if (selfScrolled.current && Math.abs(y - selfTo.current) > 1) ownScroll(false);
        laidOut({ scrolled: y });
    };
    // The move ends once no scroll has been told for a moment.
    // Short of where it was sent, a quiet spell may only be a busy phone.
    const settle = (there: boolean) => {
        clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(
            () => {
                moving.current = false;
                onShownFailure();
            },
            there ? SCROLL_SETTLE_MS : SCROLL_STALL_MS,
        );
    };
    const showFailure = () => {
        const { scrolled, region: shown, pinned: tall, content } = at.current;
        // Never under a finger: its lifting asks again.
        if (!due.current || held.current.finger || held.current.drag || shown === undefined || content === undefined || failedHeight <= 0) return;
        due.current = false;
        const cover = covers ? (tall ?? 0) : 0;
        const first = content - space.lg - failedHeight;
        if (first >= scrolled + cover - 1 && first + failedHeight <= scrolled + shown + 1) return;
        const end = Math.max(0, content - shown);
        // Whole when it fits, else from its first line.
        const y = Math.min(end, Math.max(0, failedHeight + space.lg <= shown - cover ? end : first - cover));
        ownScroll(true);
        selfTo.current = y;
        moving.current = true;
        onShownFailure();
        scroller.current?.scrollTo({ y, animated: !reduced });
        // An instant move tells at once, or not at all where the page was already there.
        settle(reduced);
    };
    /** Scrolls these points of the page clear of `cover` at its top, for a tap that asked for them. */
    const bring = (from: number, to: number, cover: number) => {
        const { scrolled, region: shown, content } = at.current;
        if (shown === undefined || content === undefined) return;
        // The person has the page now, as with a drag.
        touched.current = true;
        due.current = false;
        moving.current = false;
        ownScroll(false);
        place();
        const fade = Math.min(SCROLL_FADE_WIDTH * Math.max(1, fontScale), shown / 4);
        // Already at the top, give or take a pixel, it stays there: a second press never goes back.
        const top = cover + (from < scrolled + cover - 1 ? space.md : 0);
        scroller.current?.scrollTo({ y: scrollToShow({ from, to }, { at: scrolled, view: shown, content, top, bottom: fade }), animated: !reduced });
    };
    useLayoutEffect(() => {
        const under = () => space.lg + (at.current.head ?? 0);
        const tall = () => at.current.pinned ?? 0;
        boxPart.onReveal((from, to) => bring(under() + space.md + from, under() + space.md + to, 0));
        notesPart.onReveal((from, to) => bring(under() + tall() + from, under() + tall() + to, covers ? tall() : 0));
    });
    const show = useRef(showFailure);
    useLayoutEffect(() => {
        show.current = showFailure;
    });
    // The failure grows into place, so the page is moved once its height has stopped changing.
    const showSoon = useCallback(() => {
        clearTimeout(showTimer.current);
        showTimer.current = setTimeout(() => show.current(), motion.duration.standard + SCROLL_SETTLE_MS);
    }, []);
    useEffect(() => {
        due.current = !!failed;
    }, [failed]);
    useEffect(() => {
        if (due.current) showSoon();
    }, [failed, failedHeight, showSoon]);
    useEffect(
        () => () => {
            clearTimeout(showTimer.current);
            clearTimeout(settleTimer.current);
        },
        [],
    );
    // Android focuses the first text a person can select as the page opens, and would scroll the question away to reach it.
    const [opened, setOpened] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => setOpened(true), PAGE_OPENED_MS);
        return () => clearTimeout(timer);
    }, []);
    const sides = space.gutter + Math.max(insets.left, insets.right);
    return (
        <View
            style={{ flex: 1, backgroundColor: colors.bgPrimary }}
            accessibilityViewIsModal
            aria-modal
            importantForAccessibility="yes"
            onAccessibilityEscape={onEscape}
            onLayout={(e) => {
                setHeight(e.nativeEvent.layout.height);
                onRelayout();
            }}
            onTouchStart={appTouched}
            testID="perm-modal"
        >
            {/* Inset the scroll itself, so text scrolls behind the page's background, not under the clock. */}
            <View style={{ flex: 1, marginTop: insets.top }}>
            <ScrollView
                ref={scroller}
                style={{ flex: 1 }}
                onTouchStart={() => {
                    held.current.finger = true;
                }}
                onTouchEnd={() => {
                    held.current.finger = false;
                    if (due.current) showSoon();
                }}
                onTouchCancel={() => {
                    held.current.finger = false;
                }}
                onScrollBeginDrag={() => {
                    touched.current = true;
                    held.current.drag = true;
                    // The person has the page now.
                    due.current = false;
                    moving.current = false;
                    ownScroll(false);
                    place();
                }}
                contentContainerStyle={{ paddingTop: space.lg, paddingBottom: space.lg, paddingHorizontal: sides }}
                scrollsChildToFocus={opened}
                stickyHeaderIndices={pinned && pins ? [1] : undefined}
                onContentSizeChange={(_, height) => {
                    laidOut({ content: height });
                    if (due.current) showSoon();
                }}
                onLayout={(e) => {
                    setRegion(Math.round(e.nativeEvent.layout.height));
                    laidOut({ region: e.nativeEvent.layout.height });
                }}
                scrollEventThrottle={16}
                onScroll={onScrolled}
                onScrollEndDrag={(e) => {
                    held.current.drag = false;
                    onScrolled(e);
                }}
                onMomentumScrollEnd={onScrolled}
                testID="perm-modal-scroll"
            >
                <View
                    onLayout={(e) => {
                        setHeadHeight(e.nativeEvent.layout.height);
                        laidOut({ head: e.nativeEvent.layout.height });
                        onRelayout();
                    }}
                >
                    <WindowPane>{head}</WindowPane>
                </View>
                {/* Pinned, it stays in view and the answers scroll under it; where the warnings and answers leave it no room, it scrolls by with the page. */}
                <View
                    // Sticking wraps it anew on a phone, which starts its preview over; the same everywhere.
                    key={pins ? 'pinned' : 'plain'}
                    onLayout={(e) => {
                        setPinnedHeight(e.nativeEvent.layout.height);
                        laidOut({ pinned: e.nativeEvent.layout.height });
                        onRelayout();
                    }}
                    style={{ paddingVertical: pinned ? space.md : space.sm, backgroundColor: colors.bgPrimary }}
                    testID="perm-modal-pinned"
                >
                    <BoxPartContext.Provider value={boxPart}>{pinned?.(room, beside >= least ? beside : null)}</BoxPartContext.Provider>
                </View>
                <View
                    onLayout={(e) => {
                        setChildrenHeight(e.nativeEvent.layout.height);
                        laidOut({ notes: e.nativeEvent.layout.height });
                        onRelayout();
                    }}
                    style={{ paddingBottom: space.xs }}
                    testID="perm-page-notes"
                >
                    {children}
                </View>
                <View onLayout={onRelayout} testID="perm-page-answers">
                    {answers}
                </View>
            </ScrollView>
            <EasedFade show={below} side="bottom" color={colors.bgPrimary} testID="perm-modal-fade" />
            </View>
            <View
                onLayout={onRelayout}
                style={{ paddingTop: space.xs, paddingBottom: insets.bottom + space.md, paddingHorizontal: sides }}
                testID="perm-modal-bar"
            >
                {bar}
            </View>
        </View>
    );
}

/** Opens the details sheet. */
function DetailsButton(look: Pick<ButtonProps, 'onPress' | 'onAccessibilityTap' | 'accessibilityActions' | 'onAccessibilityAction'>) {
    const t = useT();
    return <Button label={t('mobileApp.permission.showDetails')} iconEnd={ChevronRight} full maxScale={CARD_MAX_SCALE} {...look} testID="perm-show-details" />;
}

/**
 * GAIA's permission question, inline above the composer. It is not dismissible and the
 * back gesture never answers it: only a button here does, and `busy` disables all of them.
 * A tap counts only once the card has sat still for APPROVAL_ARM_MS; a screen reader's Deny counts at once.
 * When its heading, a few lines of what will run, the warnings and the answers can't all fit above the composer, it opens as a full-screen page instead,
 * which closes only by an answer or the timeout.
 * The caller keys it by `prompt.id`, because the deadline and the arm wait are fixed when it mounts.
 * Everything in it is drawn as it is, with no characters of ours added.
 */
export function PermissionPrompt(props: PermissionPromptProps) {
    return (
        <ExactText.Provider value>
            <ApprovalCard {...props} />
        </ExactText.Provider>
    );
}

function ApprovalCard({
    prompt,
    request,
    unconfirmed = false,
    repeats = 0,
    busy = false,
    error = null,
    errorDetail = null,
    errorPcOnly = false,
    everywhere = false,
    onEverywhere,
    windowsPc = true,
    fullAccessPending = false,
    autoPending = false,
    onAnswer,
    onExpired,
    rearmRef,
    allowableRef,
    maxHeight,
    keepClear = 0,
    fit = 'measured',
}: PermissionPromptProps) {
    const t = useT();
    const { width, height, fontScale } = useWindowDimensions();
    const { space, colors } = useTheme();
    const tag = useHeaderTag();
    // `answers` is the full-size answers' height, kept while they're compact.
    const [fixedH, setFixedH] = useState({ head: 0, answers: 0, compact: 0, error: 0, row: 0 });
    const [answersWidth, setAnswersWidth] = useState(0);
    const [natural, setNatural] = useState<Partial<Record<PermissionChoice, number>>>({});
    // Each answer's height on the full-screen page.
    const [pageAnswers, setPageAnswers] = useState<Partial<Record<PermissionChoice, number>>>({});
    // How tall what the call does is, unscrolled.
    const [previewH, setPreviewH] = useState(0);
    const previewSizes = usePreviewSizes(NOTE_MAX_SCALE);
    // While the person types a queued message, the answers go compact and the details behind their button.
    const typing = useKeyboardUp();
    const [sheetOpen, setSheetOpen] = useState(false);
    const [sheetFooterH, setSheetFooterH] = useState(0);
    // Once open, the full-screen page stays until the prompt is answered or times out, so it can't flicker back.
    const [fullScreen, setFullScreen] = useState(false);
    const [showMore, setShowMore] = useState(false);
    const denyRef = useRef<ComponentRef<typeof View>>(null);
    const headingRef = useRef<ComponentRef<typeof View>>(null);
    const reduced = useReducedMotion();
    const left = useCountdown(prompt.expiresAt, prompt.timeoutSeconds);
    const expired = left !== null && left <= 0;
    const { undrawn, report: reportDrawing } = useDrawing();
    const loading = undrawn.pending;
    const facts = useMemo(() => describeCall(prompt, t, windowsPc), [prompt, t, windowsPc]);
    const showMain = hasMain(facts);
    // Whether the first lines of what runs are in view; the preview says, and until it does they aren't.
    const [leadView, setLeadView] = useState<LeadView | null>(null);
    const [toward, setToward] = useState<Toward | null>(null);
    const onLeadView = useCallback((view: LeadView | null, to: Toward | null) => {
        setLeadView(view);
        setToward(to);
    }, []);
    const lead = leadView ?? (showMain ? 'measuring' : 'seen');
    // A screen reader reads the box without scrolling it.
    const screenReader = useScreenReader(false);
    const mustScroll = (lead === 'scroll' || lead === 'end') && !screenReader;
    // With no box to have been seen, a page that moved itself may have passed warnings nobody reached.
    const [selfScrolled, setSelfScrolled] = useState(false);
    // The page's warnings have to be in view too, as the lines of what runs do; the card always shows its own.
    const [notesPart] = useState(boxPartStore);
    const [notesView, setNotesView] = useState<NotesView | null>(null);
    const pageWarnings = facts.warnings.filter((w) => w.key !== 'cut');
    const notes: NotesView = fullScreen && !expired && pageWarnings.length > 0 && !screenReader ? (notesView ?? 'measuring') : 'seen';
    const unreached = (selfScrolled && fullScreen && !showMain && !screenReader) || notes === 'up' || notes === 'down';
    const revealBox = useRef<(() => void) | null>(null);
    const revealNotes = useRef<(() => void) | null>(null);
    // What can't be seen is neither read nor answered: Allow's wait starts over once nothing is over the card.
    const cardId = useId();
    const pageScope = useId();
    const { covered, panel, times: timesCovered } = useCovered(cardId, fullScreen && !expired ? pageScope : null);
    const [asks, setAsks] = useState({ request, times: 0 });
    if (asks.request !== request) setAsks({ request, times: asks.times + 1 });
    // Both only grow, so any change of either is a new number.
    const times = timesCovered + asks.times;
    const entered = useEntered();
    const arm = useApprovalArm({ keyboard: true, hold: covered || unconfirmed || loading || lead === 'measuring' || notes === 'measuring' || mustScroll || unreached, arriving: !entered });
    // One that came and went at once restarts the wait too.
    const timesSeen = useRef(times);
    useLayoutEffect(() => {
        if (timesSeen.current === times) return;
        timesSeen.current = times;
        arm.rearm();
    }, [times, arm]);
    // The loading line stays through the wait after it, so a dimmed Allow never goes without its reason.
    const [wasLoading, setWasLoading] = useState(loading);
    if (loading ? !wasLoading : wasLoading && (arm.ready || mustScroll || unreached)) setWasLoading(loading);
    const cardButtonsRef = useRef<ComponentRef<typeof View>>(null);
    const pageOnceRef = useRef<ComponentRef<typeof View>>(null);
    const pageLastingRef = useRef<ComponentRef<typeof View>>(null);
    const pageBarRef = useRef<ComponentRef<typeof View>>(null);
    useEffect(() => {
        if (!rearmRef) return undefined;
        rearmRef.current = arm.rearm;
        return () => {
            if (rearmRef.current === arm.rearm) rearmRef.current = null;
        };
    }, [rearmRef, arm.rearm]);

    // The PC may send new content under the same id: it is read, and waited for, from the start.
    const content = useMemo(() => JSON.stringify([prompt.tool, toolNames(prompt), prompt.toolArgs, prompt.summary, prompt.rerunQuestion, prompt.alwaysScope, prompt.changesScope, prompt.argsTruncated]), [prompt]);
    const waitedFor = useRef(content);
    useLayoutEffect(() => {
        if (waitedFor.current === content) return;
        waitedFor.current = content;
        arm.rearmContent();
    }, [content, arm]);
    // The height that holds everything Allow waits for; kept while the page draws its box anew.
    const [needs, setNeeds] = useState({ content, height: 0 });
    const onNeeds = useCallback((h: number) => setNeeds((was) => (was.content === content && was.height === h ? was : { content, height: h })), [content]);
    const needed = needs.content === content ? needs.height : 0;
    const allowable = !facts.cut && !expired && !busy;
    // Early taps: a line says why until the tapped button counts, and "Read it first" long enough to be read. The taps are never kept.
    const asking = `${prompt.id}\n${content}`;
    const [tapped, setEarly] = useState<{ deny: boolean; taps: number; hold: 'none' | 'running' | 'over'; asking: string } | null>(null);
    const counts = !!tapped && ((tapped.deny && arm.denyReady) || (arm.ready && !facts.cut));
    const held = tapped?.hold === 'running' && !(left !== null && left < EARLY_LINE_URGENT_S);
    const early = !tapped || tapped.asking !== asking || busy || expired || (counts && !held) ? null : tapped;
    if (tapped && !early) setEarly(null);
    const holding = early?.hold === 'running';
    useEffect(() => {
        if (!holding) return undefined;
        // The line's own fade in comes on top.
        const timer = setTimeout(() => setEarly((was) => was && { ...was, hold: 'over' }), EARLY_LINE_MS + motion.duration.standard);
        return () => clearTimeout(timer);
    }, [holding]);
    const expiredFired = useRef(false);
    useEffect(() => {
        if (!expired || expiredFired.current) return;
        expiredFired.current = true;
        onExpired?.();
    }, [expired, onExpired]);

    useEffect(() => {
        Keyboard.dismiss();
    }, [prompt.id]);

    const { heading, question } = permissionPromptText(prompt, t, markName);
    const autoKey = prompt.autoReasonCode ? AUTO_REASONS[prompt.autoReasonCode] : undefined;
    // Coded before it goes into the sentence, whose own direction marks would otherwise show as codes.
    const autoReason = autoKey ? t(autoKey, { detail: asWritten(shownExact(prompt.autoReasonDetail ?? '', false)) }) : prompt.autoReason && asWritten(shownExact(prompt.autoReason, false));

    const scope = facts.cut ? undefined : lastingScope(prompt, facts.forwarded);
    const { asked, chatOnly, chatOnlyAnswer } = facts;
    // Saved as on or not, a grant that ends with the chat never says every chat.
    const keeps = everywhere && !chatOnlyAnswer;
    // A second standing answer, for the changes a step makes: offered behind More choices.
    const changes = scope && prompt.changesScope ? { ...prompt, alwaysScope: prompt.changesScope } : null;
    // A coded copy for the wording only; the answer and repeat count keep the raw scope.
    const shownScope = { ...prompt, alwaysScope: prompt.alwaysScope && visibleStrict(prompt.alwaysScope) };
    // Isolate the file or folder name so an LTR name can't reorder the Arabic around it.
    const shellScope = /^bash_execute:(?:exact|cmd):/.test(prompt.alwaysScope ?? '');
    const shortName = (name: string) => mark(shortScope(` ${countBlanks(name)}`).trim());
    const wholeName = (name: string) => mark(countBlanks(name));
    const shortCmd = (cmd: string) => mark(shortCommand(countBlanks(cmd)));
    // The button is one line, so a shell command's line breaks read as a return arrow there; the card shows them whole.
    const buttonScope = shellScope ? { ...prompt, alwaysScope: visibleStrict(prompt.alwaysScope!.replace(/\r?\n/g, ' \u21B5 ')) } : shownScope;
    const scopeIn = (say: Say, button = false, whole = false, short = (text: string) => text) =>
        alwaysScopeWith(
            button ? buttonScope : shownScope,
            say,
            shellScope
                ? (cmd) => mark(button ? shortCommand(countBlanks(cmd)) : countBlanks(cmd))
                : (name) => `\u2068${heldWords(whole ? countBlanks(name) : shortScope(` ${countBlanks(name)}`).trim())}\u2069`,
        ) ?? asWritten(short(visibleStrict(prompt.alwaysLabel ?? scope ?? '')));
    // A multi-line command grant that is the card's own command reads "running this exact command".
    const thisCommand = exactCommandRef(prompt);
    const suggestAlways = !!scope && repeats > 0;
    const site = alwaysBrowserSite(prompt);
    const allowLabel = asked ? askedFilesText(asked, t, markName).save : t(allowButtonKey(prompt.tool));
    const wide = width >= SIDE_BY_SIDE_MIN_WIDTH;

    // A tap that lands before the card settles was aimed at whatever was there before; the buttons show disabled until then.
    // An activation is aimed by focus, so Deny takes one at once: VoiceOver (and Full Keyboard Access, which sighted people use)
    // through onAccessibilityTap, TalkBack through the standard activate action, which adds no custom action. Allow waits as for a tap.
    const loadingText = t(facts.command || facts.code ? 'mobileApp.approval.loadingCommand' : 'mobileApp.approval.loadingRequest');
    const hintTo = mustScroll || !unreached ? toward : selfScrolled || notes === 'up' ? 'up' : 'down';
    const scrollHint = t(hintTo === 'up' ? 'mobileApp.approval.scrollUp' : hintTo === 'down' ? 'mobileApp.approval.scrollDown' : 'mobileApp.approval.scrollBox');
    const pressBegan = useRef<Partial<Record<PermissionChoice, number>>>({});
    const guarded = (answer: () => void, choice?: PermissionChoice) => {
        const allows = !!choice && choice !== 'deny';
        const press = (began?: number) => {
            if (allows ? arm.armed() && (began === undefined || began === arm.turn()) : arm.denyArmed()) {
                setEarly(null);
                answer();
                return;
            }
            // Only a tap the card answers with "Read it first" holds that line.
            const read = !allows || (!loading && !mustScroll && !unreached && !(wasLoading && !facts.cut));
            setEarly((was) => ({ deny: !allows, taps: (was?.taps ?? 0) + 1, hold: was && was.hold !== 'none' ? was.hold : read ? 'running' : 'none', asking }));
            if (allows && loading) {
                AccessibilityInfo.announceForAccessibility(loadingText);
                return;
            }
            if (allows && (mustScroll || unreached)) {
                AccessibilityInfo.announceForAccessibility(scrollHint);
                if (mustScroll) revealBox.current?.();
                else if (revealNotes.current) revealNotes.current();
                else notesPart.reveal(0, 0);
                return;
            }
            AccessibilityInfo.announceForAccessibility(t('prompt.armingWaitSpoken'));
        };
        const act = allows ? () => press() : answer;
        return {
            // By the touch's own time: a finger already down while Allow waits must lift and press again, however late the app hears of it.
            ...(allows ? { onPressIn: (e: GestureResponderEvent) => { pressBegan.current[choice] = arm.pressIn(e, pressBegan.current[choice]); } } : {}),
            onPress: () => {
                const began = choice && pressBegan.current[choice];
                if (choice) delete pressBegan.current[choice];
                press(began);
            },
            ...(Platform.OS === 'ios'
                ? {
                      onAccessibilityTap: () => {
                          // It comes with no touch, so it says itself that nothing left behind is over the card. Allow still waits.
                          appTouched();
                          act();
                      },
                  }
                : {}),
            ...(Platform.OS === 'android'
                ? {
                      accessibilityActions: TALKBACK_ACTIVATE,
                      onAccessibilityAction: (e: AccessibilityActionEvent) => {
                          if (e.nativeEvent.actionName === 'activate') act();
                      },
                  }
                : {}),
        };
    };
    const inWords = (text: string) => stripIsolates(bracketParts(text)[0]).trim();
    // What Allow waits for, said after its name.
    const allowWaits = facts.cut ? undefined : wasLoading ? inWords(loadingText) : mustScroll || unreached ? inWords(scrollHint) : undefined;
    const answerBy = (choice: PermissionChoice) => ({
        disabled: busy,
        accessibilityHint: choice === 'deny' ? undefined : allowWaits,
        // Until a tap counts it doesn't look taken. Deny is ready so soon that dimming it too would flash on every card.
        ...(choice === 'deny' ? { quiet: !arm.denyReady } : { held: !arm.ready, quiet: !arm.ready }),
        ...guarded(() => {
            if (!busy) onAnswer(choice);
        }, choice),
    });

    // Allow once, Always allow, Deny: the desktop's order.
    const canAllow = !facts.cut;
    const choices: PermissionChoice[] = facts.cut ? ['deny'] : scope ? ['once', 'always', 'deny'] : ['once', 'deny'];
    // A button names a folder by its last part; `whole` words the same answer with the full path, for a screen reader.
    const lastingLabel = (whole: boolean, kept = keeps): string => {
        if (!scope) return '';
        if (chatOnly) {
            const folder = visibleStrict(chatOnly.folder);
            return t(chatOnly.kind === 'new' ? 'prompt.files.allowFolder' : 'prompt.files.allowReading', { folder: whole ? wholeName(folder) : shortName(folder) });
        }
        return t.compose((say) => {
            // Its "from" in the language of the half it goes into.
            const connector = mcpAlwaysLabel(prompt, whole ? Infinity : undefined, { bare: say } as typeof t, (name) => mark(whole ? shownPath(name) : breakName(shownPath(name))));
            return (
                alwaysSentence(buttonScope, kept, thisCommand, shellScope ? shortCmd : whole ? wholeName : shortName, say, !whole, unbroken) ??
                say(kept ? 'prompt.alwaysAllowEverywhere' : 'prompt.alwaysAllow', { scope: shellScope ? scopeIn(say, true) : connector ?? (whole ? scopeIn(say, false, true) : scopeIn(say, false, false, (text) => breakName(shortScope(text)))) })
            );
        });
    };
    const changesLabel = (whole: boolean): string =>
        changes
            ? t.compose(
                  (say) =>
                      alwaysSentence({ ...changes, alwaysScope: visibleStrict(changes.alwaysScope) }, everywhere, null, whole ? wholeName : shortName, say, !whole, unbroken) ??
                      say(everywhere ? 'prompt.alwaysAllowEverywhere' : 'prompt.alwaysAllow', { scope: asWritten(visibleStrict(changes.alwaysScope)) }),
              )
            : '';
    const labels: Record<PermissionChoice, string> = {
        once: allowLabel,
        always: chatOnly ? lastingLabel(false) : glossOnOwnLine(lastingLabel(false)),
        always_changes: glossOnOwnLine(changesLabel(false)),
        deny: t('prompt.deny'),
    };
    // A long name is cut on the button; a screen reader gets it whole, without the English gloss.
    const spoken = (full: string, shown: string): string | undefined => (full && full !== shown ? inWords(full) : undefined);
    const spokenLabels: Partial<Record<PermissionChoice, string>> = {
        always: spoken(lastingLabel(true), labels.always),
        always_changes: spoken(changesLabel(true), labels.always_changes),
    };
    const answerButton = (choice: PermissionChoice, look: Pick<ButtonProps, 'size' | 'full' | 'wrap' | 'shrink' | 'ref' | 'minHeight'>) => (
        <Button
            key={choice}
            label={labels[choice]}
            accessibilityLabel={spokenLabels[choice]}
            // A lasting grant stays outlined even when suggested, as on the desktop: only the hint suggests it.
            variant={choice === 'once' ? 'primary' : 'secondary'}
            maxScale={CARD_MAX_SCALE}
            {...look}
            {...answerBy(choice)}
            testID={ANSWER_IDS[choice]}
        />
    );

    const showKeep = choices.includes('always') && !chatOnlyAnswer && !!onEverywhere && !expired;
    // Always allow is as tall as its longer wording, the label centered, so ticking Keep moves nothing.
    const reserved = (choice: PermissionChoice, button: (minHeight?: number) => ReactNode) =>
        choice === 'always' && showKeep ? (
            <View key={choice}>
                <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ opacity: 0, position: 'absolute', top: 0, start: 0, end: 0, flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden' }} testID="perm-always-room">
                    {[false, true].map((kept) => (
                        <View key={String(kept)} onLayout={(e) => wordingHeight(kept, e.nativeEvent.layout.height)} style={{ width: '100%', flexShrink: 0, minHeight: 48, paddingHorizontal: 16, borderWidth: 1, borderColor: 'transparent', justifyContent: 'center' }}>
                            <View style={{ paddingVertical: 10 }}>
                                <Text role="ui" weight="medium" align="center" glossInline maxScale={CARD_MAX_SCALE}>
                                    {glossOnOwnLine(lastingLabel(false, kept))}
                                </Text>
                            </View>
                        </View>
                    ))}
                </View>
                {button(Math.max(alwaysH.this, alwaysH.every))}
            </View>
        ) : (
            button()
        );
    // In the footer the heading and answers are fixed; what the call does and its details share the rest of maxHeight.
    const showDetailsBody = fullAccessPending || (autoPending && !autoReason) || hasNotes(facts, question, autoReason) || (suggestAlways && !chatOnlyAnswer);
    const errorRoom = error || errorPcOnly ? fixedH.error + space.md : 0;
    const roomBeside = (answersH: number) =>
        maxHeight === undefined ? Infinity : maxHeight - 2 * space.lg - 2 - (showMain ? 3 : 2) * space.md - fixedH.head - answersH - errorRoom;
    const room = roomBeside(typing ? fixedH.compact : fixedH.answers);
    // With no details there is no row, nor the gap above it.
    const rowH = showDetailsBody ? fixedH.row || DETAILS_ROW_HEIGHT : -space.md;
    const previewCap = Math.max(Math.round(height * PREVIEW_HEIGHT_SHARE), needed);
    const previewWant = showMain ? Math.min(previewCap, previewH) : 0;
    // A few lines that still scroll are the least worth showing beside an answer.
    const previewMin = Math.min(previewWant, typing ? previewSizes.min : Math.max(previewSizes.min, needed));
    // The details show in the card when they get MIN_BODY_HEIGHT under a whole preview, else behind Show details.
    const inSheet = typing || room - previewWant < MIN_BODY_HEIGHT;
    const detailsMax = Math.max(MIN_BODY_HEIGHT, room - previewWant - keepClear);
    // Above the keyboard the preview takes the Show details row's room before it gives up its last lines.
    const rowFits = !typing || room - rowH >= previewMin;
    const roomForPreview = inSheet && rowFits ? room - rowH : room + (inSheet ? space.md : 0);
    const bodyMax = Math.max(MIN_BODY_HEIGHT, Math.round(height * BODY_HEIGHT_SHARE));
    const previewMax =
        maxHeight === undefined
            ? Math.max(previewSizes.min, bodyMax - MIN_BODY_HEIGHT)
            : Math.max(previewSizes.min, Math.min(previewCap, inSheet ? roomForPreview : previewCap));
    const looseBodyMax = Math.max(MIN_BODY_HEIGHT, bodyMax - Math.min(previewMax, previewH));
    // No answer shows without what it answers: with no room for both above the keyboard, a button puts the keyboard away instead.
    const answersHidden = typing && showMain && !expired && fixedH.compact > 0 && roomForPreview < previewMin;
    // The file's own name goes with that button, where the card has a line to spare. Not where the name isn't the whole story: a link to another file, or characters that don't show.
    const [hideH, setHideH] = useState(0);
    const fileName = answersHidden ? plainFileName(facts, windowsPc) : '';
    const nameFits = hideH > 0 && (maxHeight === undefined || maxHeight - 2 * space.lg - 2 - space.md - fixedH.head - hideH - errorRoom >= previewSizes.line + space.sm);
    // With the keyboard away the card can't hold its heading, a few lines of the preview, the details' button and the
    // answers, or the footer still overflows with the details behind that button. A cap that holds only mid-relayout opens nothing.
    const measured = fixedH.head > 0 && fixedH.answers > 0;
    const overflows = measured && !typing && (fit === 'measured' ? inSheet && room - rowH < previewMin : fit === 'short' && inSheet);
    useEffect(() => {
        // iOS opens no window while a panel of its own is up. Under open details it would draw them anew, from their top.
        if (!overflows || panel || sheetOpen) return undefined;
        const timer = setTimeout(() => setFullScreen(true), FULL_SCREEN_SETTLE_MS);
        return () => clearTimeout(timer);
    }, [overflows, panel, sheetOpen]);
    const page = fullScreen && !expired;
    const [pageMore, setPageMore] = useState(false);
    const [allowShows, setAllowShows] = useState(false);
    // Only a page that scrolls has a line for hints beside Deny.
    const [pageScrolls, setPageScrolls] = useState<boolean | null>(null);
    const [boxShows, setBoxShows] = useState(false);
    // The request fits one screen, so both answers are on the page.
    const [fits, setFits] = useState(false);
    const [pageWhole, setPageWhole] = useState(0);
    const [noteH, setNoteH] = useState(0);
    const [keepH, setKeepH] = useState(0);
    // Both wordings of Always allow, as drawn.
    const [alwaysH, setAlwaysH] = useState({ this: 0, every: 0 });
    const wordingHeight = (kept: boolean, height: number) => {
        const key = kept ? 'every' : 'this';
        setAlwaysH((was) => (was[key] === Math.ceil(height) ? was : { ...was, [key]: Math.ceil(height) }));
    };
    const denyFocused = useRef(false);
    const [lineH, setLineH] = useState(0);
    // The time and the sentence together.
    const [besideH, setBesideH] = useState(0);
    const onceH = pageAnswers.once ?? 0;
    const allowSpan = useMemo(() => (canAllow ? { top: space.sm, end: space.sm + onceH } : null), [canAllow, onceH, space.sm]);
    const denyH = pageAnswers.deny ?? 0;
    // With a screen reader Deny stays in the bar, one element that keeps its focus.
    const onePage = page && canAllow && fits && !screenReader;
    const pageSlot = page && !!pageScrolls && !onePage;
    // The sentence about the deadline is beside the time, under Deny. On a page that scrolls it goes with the page, for a shorter bar.
    // Together they take no more room than apart, so a page that fits with them apart fits with them together.
    const answersLaid = page && left !== null && denyH > 0 && (!canAllow || onceH > 0);
    const pageStill = onePage || !pageScrolls;
    // Chosen once, as the page opens: nothing that comes later moves it. Another window, text size or request opens it anew.
    const openedAs = `${width} ${height} ${fontScale} ${content}`;
    const [choseNote, setChoseNote] = useState<{ as: string; beside: boolean } | null>(null);
    const chosen = choseNote?.as === openedAs ? choseNote.beside : null;
    const pageLaid = answersLaid && pageScrolls !== null && (!showMain || pageWhole > 0);
    useEffect(() => {
        if (!pageLaid || chosen !== null) return undefined;
        return afterDrawn(APPROVAL_ARM_MS, () => setChoseNote({ as: openedAs, beside: pageStill }), () => setChoseNote(null));
    }, [pageLaid, chosen, openedAs, pageStill]);
    const noteBeside = answersLaid && (chosen ?? pageStill);
    const noteInPage = answersLaid && !noteBeside;
    // Hints take the place of the box's count of lines, where it has one, else of the countdown, so none has room of its own.
    const [boxOverflows, setBoxOverflows] = useState(false);
    const boxCounts = showMain && boxOverflows;
    const detailsUp = sheetOpen && (page || inSheet);
    // Whether the page has shown the preview for as long as an answer waits.
    const previewShows = useRef(false);
    const previewRead = useRef(false);
    const stopReading = useRef<() => void>(() => {});
    const waitToRead = useCallback(() => {
        stopReading.current();
        previewRead.current = false;
        if (previewShows.current) stopReading.current = afterDrawn(APPROVAL_ARM_MS, () => void (previewRead.current = true), () => void (previewRead.current = false));
    }, []);
    const onPreviewShows = useCallback(
        (shows: boolean) => {
            if (previewShows.current === shows) return;
            previewShows.current = shows;
            setBoxShows(shows);
            waitToRead();
        },
        [waitToRead],
    );
    useLayoutEffect(() => {
        waitToRead();
        return () => stopReading.current();
    }, [waitToRead, content, times]);
    useLayoutEffect(() => {
        if (!allowableRef) return undefined;
        // Any allow on the page waits for the warnings. A tap reaches Allow only past the preview; a spoken yes needs it in view, through one and the same wait.
        allowableRef.current = () => (allowable && !detailsUp && notes === 'seen' && !unreached && arm.armed() && (!page || previewRead.current) ? `${prompt.id}\u0000${content}\u0000${arm.turn()}` : null);
        return () => {
            allowableRef.current = null;
        };
    }, [allowableRef, allowable, detailsUp, notes, unreached, arm, page, prompt.id, content]);

    // Announced once, as the card or the page it turns out to be: the page's heading takes VoiceOver's focus as it opens.
    const announced = useRef(false);
    const settled = maxHeight === undefined || (measured && fit !== 'guess') || typing || expired;
    useEffect(() => {
        if (announced.current || !settled || page || overflows) return;
        announced.current = true;
        AccessibilityInfo.announceForAccessibility(heading);
    }, [settled, page, overflows, heading]);
    const onPageShow = () => {
        arm.rearm();
        if (Platform.OS !== 'web') startOnHeading();
        if (announced.current) return;
        announced.current = true;
        if (Platform.OS === 'android') AccessibilityInfo.announceForAccessibility(heading);
    };
    // The page starts on its heading: VoiceOver and TalkBack once the modal shows, the browser's focus on the web.
    const startOnHeading = () => {
        const node = headingRef.current;
        if (!node) return;
        if (Platform.OS === 'web') (node as unknown as HTMLElement).focus?.();
        else {
            const tag = findNodeHandle(node);
            if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
        }
    };
    useEffect(() => {
        if (page && Platform.OS === 'web') startOnHeading();
    }, [page]);
    const focusDeny = () => {
        // react-native-web has no sendAccessibilityEvent; the node's own focus() covers the browser.
        if (Platform.OS !== 'web' && denyRef.current) AccessibilityInfo.sendAccessibilityEvent(denyRef.current, 'focus');
    };

    // Above the keyboard the buttons share one row when their own widths fit the card, measured, never guessed from the labels.
    const rowNeeds = choices.every((c) => natural[c] !== undefined)
        ? choices.reduce((sum, c) => sum + (natural[c] ?? 0), 0) + space.sm * (choices.length - 1)
        : null;
    const oneRow = rowNeeds === null || answersWidth === 0 || rowNeeds <= answersWidth;
    const compactButtons = oneRow ? (
        <View style={{ flexDirection: 'row', gap: space.sm, overflow: 'hidden' }} testID="perm-answers-row">
            {choices.map((choice) => (
                <View
                    key={choice}
                    testID={`perm-fit-${choice}`}
                    onLayout={(e) => {
                        const w = Math.ceil(e.nativeEvent.layout.width);
                        setNatural((n) => (n[choice] === w ? n : { ...n, [choice]: w }));
                    }}
                >
                    {answerButton(choice, { shrink: false })}
                </View>
            ))}
        </View>
    ) : (
        <View style={{ gap: space.xs }} testID="perm-answers-stack">
            {choices.map((choice) => answerButton(choice, { full: true, wrap: true }))}
        </View>
    );

    const preview = (cap: number, onContent?: (h: number) => void) =>
        showMain ? (
            // New content under the same id starts at its top.
            <PreviewBox key={content} maxHeight={cap} line={previewSizes.line} maxScale={NOTE_MAX_SCALE} drawing={undrawn.lines} caption={boxCaption} cut={facts.cut} paused={covered || unconfirmed || detailsUp} since={times} onContent={onContent} onNeeds={onNeeds} onOverflows={setBoxOverflows} onLeadView={onLeadView} revealRef={revealBox}>
                <DrawingContext.Provider value={reportDrawing}>
                    <CallMain facts={facts} />
                </DrawingContext.Provider>
            </PreviewBox>
        ) : null;
    const details = (whole?: boolean) => (
        // The sheet's footer overlaps the end of its body, so the body ends that far above it.
        <View testID={whole ? 'perm-details-sheet' : 'perm-details-body'} style={whole ? { paddingBottom: sheetFooterH + space.lg } : undefined}>
            <Stack gap="md">
                <Presence show={fullAccessPending} kind="height">
                    <Notice tone="info" message={t('perm.fullPendingNote')} testID={whole ? undefined : 'perm-full-pending'} />
                </Presence>
                <Presence show={autoPending && !autoReason} kind="height">
                    <Notice tone="info" message={t('perm.autoPendingNote')} testID={whole ? undefined : 'perm-auto-pending'} />
                </Presence>
                {whole ? <CallWarnings warnings={facts.warnings} sheet /> : null}
                {whole ? <CallMain key={content} facts={facts} sheet /> : null}
                <CallNotes facts={facts} question={question} autoReason={autoReason} inCard={!whole} />
                <Presence show={suggestAlways && !chatOnlyAnswer && !expired} kind="height">
                    <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                        {t.compose(
                            (say) =>
                                `${say(pluralKey('prompt.repeated', repeats), { n: repeats })} ${
                                    site
                                        ? say(everywhere ? 'prompt.alwaysHintSentenceEvery.browser' : 'prompt.alwaysHintSentence.browser', { site: markName(site) })
                                        : say(everywhere ? 'prompt.alwaysHintEverywhere' : 'prompt.alwaysHint', { scope: scopeIn(say) })
                                }`,
                        )}
                    </Text>
                </Presence>
            </Stack>
        </View>
    );
    // One line at a time: a Deny tapped too soon only waits for the card, whatever Allow waits for.
    const waits = early?.deny ? 'read' : wasLoading && !facts.cut ? 'loading' : (mustScroll || unreached) && !facts.cut ? 'scroll' : early ? 'read' : page && pageMore && !allowShows ? 'more' : null;
    const hintAt = pageSlot && !(waits === 'read' && boxCounts && boxShows) ? 'bar' : boxCounts ? 'box' : 'time';
    const captions = [
        // Announced in full on the early tap, so the short line isn't read out as well.
        { key: 'read', id: 'perm-arming-wait', text: t('prompt.armingWait'), show: waits === 'read', silent: true },
        { key: 'loading', id: 'perm-loading', text: loadingText, show: waits === 'loading', silent: false },
        // One line for both, so it doesn't fade when only its reason changes.
        { key: 'scroll', id: waits === 'more' ? 'perm-scroll-more' : 'perm-scroll-first', text: waits === 'more' ? t('mobileApp.approval.scrollDown') : scrollHint, show: waits === 'scroll' || waits === 'more', silent: false },
    ];
    // Every way the hint can point, so the page's line is as tall as the longest.
    const pageTexts = [...captions.map(({ text }) => text), t('mobileApp.approval.scrollBox'), t('mobileApp.approval.scrollUp'), t('mobileApp.approval.scrollDown')];
    const [captionH, setCaptionH] = useState(0);
    const captionTone = early || (waits === 'scroll' && lead === 'end') ? 'warning' : 'secondary';
    const captionLines = (on: boolean, inset = 0) =>
        captions.map(({ key, id, text, show, silent }) => (
            <View key={key} pointerEvents="none" style={{ position: 'absolute', top: 0, start: inset, end: inset }}>
                <Presence show={show && on} kind="fade">
                    {/* Each early tap fades it in again, in the warning tone; so does a change of tone alone. */}
                    <Swap keyed={`${early?.taps ?? 0} ${captionTone} ${text}`}>
                        <View
                            aria-hidden={silent}
                            accessibilityElementsHidden={silent}
                            importantForAccessibility={silent ? 'no-hide-descendants' : 'auto'}
                            onLayout={(e) => setCaptionH(e.nativeEvent.layout.height)}
                        >
                            <Text role="caption" tone={captionTone} maxScale={CARD_MAX_SCALE} testID={id}>
                                {text}
                            </Text>
                        </View>
                    </Swap>
                </Presence>
            </View>
        ));
    const boxCaption = { shown: hintAt === 'box' && !!waits, height: captionH, node: captionLines(hintAt === 'box', space.sm) };
    // A slot as tall as the tallest of `texts`, there from the start, so a line fades in and out without moving the buttons.
    // `under` is what the line shows while it has no hint.
    const hintLine = (testID: string, on: boolean, texts: string[], under?: { line: ReactNode; text: string; maxScale?: number } | null) => (
        <View testID={testID}>
            <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: 0, flexDirection: 'row', overflow: 'hidden' }} testID={`${testID}-spacer`}>
                {/* Side by side, each at the full width: the row is as tall as the one that wraps most. */}
                {[...new Set(texts)].map((text) => (
                    <View key={text} style={{ width: '100%', flexShrink: 0 }}>
                        <Text role="caption" maxScale={CARD_MAX_SCALE}>
                            {text}
                        </Text>
                    </View>
                ))}
                {under ? (
                    <View style={{ width: '100%', flexShrink: 0 }}>
                        <Text role="caption" tabular maxScale={under.maxScale}>
                            {under.text}
                        </Text>
                    </View>
                ) : null}
            </View>
            {under ? (
                <View style={{ position: 'absolute', top: 0, start: 0, end: 0 }}>
                    <Presence show={!on || !waits} kind="fade">
                        {under.line}
                    </Presence>
                </View>
            ) : null}
            {captionLines(on)}
        </View>
    );
    const [startedAt] = useState(left);
    // Ten minutes start at "9:59": "10:00" is wider, and a line it alone wraps would move the buttons a second later.
    const shownLeft = left !== null && startedAt === LONG_TIME_S ? Math.min(left, LONG_TIME_S - 1) : left;
    const timeText = shownLeft === null ? '' : t('countdown.left', { time: mark(formatCountdown(shownLeft)) });
    // A longer time passes it on the way: where that would change the line, the sentence has a line of its own.
    const timerWith = (time: string, split: boolean) => `${time}${split ? '\n' : ' \u00b7 '}${t('prompt.timer')}`;
    const [timerH, setTimerH] = useState({ long: 0, short: 0 });
    const startsLong = startedAt !== null && startedAt > LONG_TIME_S;
    const timerText = timerWith(timeText, startsLong && timerH.long > timerH.short + 1);
    const timerSizes = startsLong ? (
        <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ position: 'absolute', top: 0, start: 0, end: 0, opacity: 0, flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden' }} testID="perm-timer-sizes">
            {([['long', LONG_TIME_S], ['short', LONG_TIME_S - 1]] as const).map(([which, seconds]) => (
                <View key={which} onLayout={(e) => { const h = e.nativeEvent.layout.height; setTimerH((was) => (was[which] === h ? was : { ...was, [which]: h })); }} style={{ width: '100%', flexShrink: 0 }}>
                    <Text role="caption" tabular>
                        {timerWith(t('countdown.left', { time: mark(formatCountdown(seconds)) }), false)}
                    </Text>
                </View>
            ))}
        </View>
    ) : null;
    const timer = (maxScale?: number, timeOnly?: boolean) =>
        left === null ? null : timeOnly ? (
            <Text role="caption" tone="muted" tabular maxScale={maxScale} numberOfLines={1} largeLines={1} testID="perm-timer">
                {timeText}
            </Text>
        ) : (
            <Text role="caption" tone="muted" tabular maxScale={maxScale} testID="perm-timer">
                {timerText}
            </Text>
        );
    // Where a lasting answer reaches, as the desktop's checkbox. An answer for this chat only has none; the one for changes to files, behind More choices, still does.
    // `tight`: its touch target fills the room between the buttons around it, so the text has the usual gap on both sides. The page sets that margin itself.
    const everywhereBox = (show: boolean, tight?: 'card' | 'page') => (
        <Presence show={show && !!onEverywhere && !expired} kind="height" style={tight === 'card' ? { marginVertical: -space.sm } : undefined}>
            <Pressable
                // It changes what an allow does, so it waits as Deny does and an early tap gets Deny's answer.
                {...guarded(() => onEverywhere?.(!everywhere))}
                disabled={busy}
                accessibilityRole="checkbox"
                aria-checked={everywhere}
                accessibilityLabel={t('prompt.everywhere')}
                testID="perm-everywhere"
            >
                <View style={tight ? { minHeight: PRESSABLE_MIN_SIZE, paddingVertical: space.sm, justifyContent: 'center' } : undefined}>
                <Row align="start" gap="sm">
                    <FirstLine role="caption" maxScale={CARD_MAX_SCALE}>
                        <Icon icon={everywhere ? CircleCheck : Circle} size="sm" tone={everywhere ? 'accent' : 'muted'} />
                    </FirstLine>
                    <Stack flex={1}>
                        <Text role="caption" tone="secondary" maxScale={CARD_MAX_SCALE}>
                            {t('prompt.everywhere')}
                        </Text>
                    </Stack>
                </Row>
                </View>
            </Pressable>
        </Presence>
    );
    const failureNode = errorPcOnly ? (
        <PcOnlyNotice testID="perm-pc-only" />
    ) : error ? (
        <Notice tone="danger" message={error} detail={errorDetail ?? undefined} />
    ) : null;
    const failure = (measure?: boolean) => (
        <Presence show={failureNode !== null} kind="height">
            {measure ? <View onLayout={(e) => setFixedH((f) => ({ ...f, error: Math.round(e.nativeEvent.layout.height) }))}>{failureNode}</View> : failureNode}
        </Presence>
    );

    // What a failed answer says, empty while there is none: a retry clears it before the next one.
    const failed = errorPcOnly ? t('mobileApp.settings.pcOnly') : [error, errorDetail].filter(Boolean).join(' ');
    useEffect(() => {
        // Android and the browser read the notice's live region.
        if (failed && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(failed);
    }, [failed]);

    // The warnings, then the buttons, then the timer: always at the card's foot, never inside what scrolls.
    const answers = (
        <Swap keyed={expired}>
            {expired ? (
                <Text role="label" tone="secondary" testID="perm-expired">
                    {t('prompt.expired')}
                </Text>
            ) : (
                <Stack gap="sm">
                    <CallWarnings warnings={facts.warnings} />
                    <View ref={cardButtonsRef} onLayout={() => arm.buttonsLaidOut('card', cardButtonsRef)} testID="perm-answer-buttons">
                        {typing ? (
                            compactButtons
                        ) : wide && !showKeep ? (
                            <Row gap="sm" wrap>
                                {choices.map((choice) => answerButton(choice, { wrap: true }))}
                            </Row>
                        ) : (
                            // Keep sits directly under Always allow, which it changes.
                            <Stack gap="sm">
                                {choices.map((choice) => (
                                    <Fragment key={choice}>
                                        {reserved(choice, (minHeight) => answerButton(choice, { full: true, wrap: true, minHeight }))}
                                        {choice === 'always' ? everywhereBox(!!scope && !chatOnlyAnswer, 'card') : null}
                                    </Fragment>
                                ))}
                            </Stack>
                        )}
                    </View>
                    {/* Kept with no deadline too: were it there only without a count, its own height could switch the count on and off. */}
                    <View>
                        {typing ? null : timerSizes}
                        {hintLine('perm-arming-slot', hintAt === 'time', [t('prompt.armingWait')], left === null ? null : typing ? { line: timer(CARD_MAX_SCALE, true), text: timeText, maxScale: CARD_MAX_SCALE } : { line: timer(), text: timerText })}
                    </View>
                    {changes && !typing ? (
                        <Disclosure title={t('prompt.files.more')} open={showMore} maxScale={CARD_MAX_SCALE} onToggle={() => setShowMore((v) => !v)} testID="perm-more">
                            <Stack gap="sm">
                                {everywhereBox(chatOnlyAnswer)}
                                {answerButton('always_changes', { full: true, wrap: true })}
                            </Stack>
                        </Disclosure>
                    ) : null}
                </Stack>
            )}
        </Swap>
    );

    // Buttons that move inside a card of the same size are a relayout too: their taps wait again.
    // Before paint, so the old wait never counts at a new place.
    const { rearm, rearmDeny } = arm;
    const denyPlace = `${page} ${onePage} ${noteInPage} ${pageSlot}`;
    const placed = useRef(denyPlace);
    useLayoutEffect(() => {
        const denyMoved = placed.current !== denyPlace;
        placed.current = denyPlace;
        if (denyMoved) rearmDeny();
        else rearm();
    }, [rearm, rearmDeny, typing, oneRow, inSheet, answersHidden, detailsUp, everywhere, denyPlace]);
    // Deny is drawn anew where it goes, so a keyboard's focus follows it.
    useEffect(() => {
        if (!denyFocused.current) return;
        const node = denyRef.current as unknown as { focus?(): void } | null;
        node?.focus?.();
        focusDeny();
    }, [onePage]);

    // The sheet needs the keyboard's room; a draft in the box stays there.
    const openDetails = () => {
        Keyboard.dismiss();
        setSheetOpen(true);
    };
    const detailsSheet = (
        <Sheet
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            owner={cardId}
            title={heading}
            maxScale={CARD_MAX_SCALE}
            scrollTestID="perm-details-sheet-scroll"
            footer={
                <View onLayout={(e) => setSheetFooterH(Math.round(e.nativeEvent.layout.height))} testID="perm-details-sheet-footer">
                    <Button label={t('sp.closeShort')} full maxScale={CARD_MAX_SCALE} onPress={() => setSheetOpen(false)} testID="perm-details-sheet-close" />
                </View>
            }
        >
            {details(true)}
        </Sheet>
    );
    const headingRow = (lines?: number, inPage?: boolean) => (
        <Row gap="sm" align="start">
            <FirstLine role="ui" maxScale={CARD_MAX_SCALE}>
                <Icon icon={ShieldQuestion} size="md" tone="accent" />
            </FirstLine>
            <Stack flex={1} gap="xs">
                <Text role="ui" weight="semibold" accessibilityRole={inPage ? undefined : 'header'} maxScale={CARD_MAX_SCALE} numberOfLines={lines} largeLines={lines}>
                    {heading}
                </Text>
            </Stack>
        </Row>
    );

    const measureAnswer = (choice: PermissionChoice) => (e: LayoutChangeEvent) => {
        const h = Math.ceil(e.nativeEvent.layout.height);
        setPageAnswers((was) => (was[choice] === h ? was : { ...was, [choice]: h }));
    };
    const pageAnswer = (choice: PermissionChoice, ref: Ref<ComponentRef<typeof View>>) => (
        <View ref={ref} onLayout={measureAnswer(choice)} testID={`perm-page-answer-${choice}`}>
            {reserved(choice, (minHeight) => answerButton(choice, { full: true, wrap: true, minHeight }))}
        </View>
    );
    const pageDeny = (
        <View ref={pageBarRef} onFocus={() => (denyFocused.current = true)} onBlur={() => (denyFocused.current = false)} onLayout={() => arm.buttonsLaidOut('bar', pageBarRef)}>
            <View onLayout={measureAnswer('deny')} testID="perm-page-answer-deny">
                {answerButton('deny', { full: true, wrap: true, ref: denyRef })}
            </View>
        </View>
    );
    const keepRoom = showKeep ? keepH - space.sm : 0;
    const beforeNote = choices.reduce((sum, c) => (c === 'deny' ? sum : sum + space.sm + (pageAnswers[c] ?? 0)), errorRoom + keepRoom);
    const noteRoom = noteInPage ? space.sm + noteH : 0;
    // With no deadline there is no sentence or countdown to measure.
    // Never unknown while the parts are known: a page that waited for it would leave this layout and come back, without end.
    const together = besideH || (noteH && lineH ? noteH + lineH : 0);
    const timeMeasured = left === null ? denyH > 0 && onceH > 0 : noteBeside ? together > 0 : noteInPage && noteH > 0 && lineH > 0;
    const besideRoom = noteBeside ? space.sm + together : 0;
    // Drawn anew as its words change, so its height is told again.
    const timeLine = (
        <View key={noteInPage ? 'time' : 'all'} onLayout={(e) => (noteInPage ? setLineH : setBesideH)(Math.ceil(e.nativeEvent.layout.height))}>
            {left === null ? (pageSlot ? null : hintLine('perm-time-slot', hintAt === 'time', [t('prompt.armingWait')])) : hintLine('perm-time-slot', hintAt === 'time', [t('prompt.armingWait')], { line: timer(NOTE_MAX_SCALE, noteInPage), text: noteInPage ? timeText : timerText, maxScale: NOTE_MAX_SCALE })}
        </View>
    );
    const measuredOne = canAllow && !loading && timeMeasured && (!showKeep || keepH > 0) && (!showMain || pageWhole > 0);
    // The page's box holds the first lines Allow waits for, so scrolling the page alone reaches them.
    const least = Math.max(previewSizes.min, needed);
    if (page) {
        // Deny and the deadline stay fixed below the page; Allow comes only after the warnings, so it is never reached past them.
        return (
            <Modal
                visible
                animationType={reduced ? 'none' : 'fade'}
                presentationStyle="fullScreen"
                // What shows as it leaves, its content already gone; React Native's own is white.
                backdropColor={colors.bgPrimary}
                statusBarTranslucent
                navigationBarTranslucent
                supportedOrientations={['portrait', 'landscape']}
                // Android back never closes it: an open details sheet closes, otherwise focus goes to Deny.
                onRequestClose={() => (sheetOpen ? setSheetOpen(false) : focusDeny())}
                onShow={onPageShow}
            >
                <GestureHandlerRootView style={{ flex: 1 }}>
                    <SafeAreaProvider>
                        {/* Its details sheet draws over the page, not behind the modal. */}
                        <SheetScope id={pageScope}>
                            <ApprovalPage
                                onRelayout={() => {
                                    arm.buttonsLaidOut('page', pageOnceRef);
                                    if (pageLastingRef.current) arm.buttonsLaidOut('lasting', pageLastingRef);
                                }}
                                onPreviewShows={onPreviewShows}
                                onEscape={focusDeny}
                                failed={failed}
                                failedHeight={fixedH.error}
                                onShownFailure={rearmDeny}
                                onSelfScrolled={setSelfScrolled}
                                notesPart={notesPart}
                                reduced={reduced}
                                bar={
                                    <Stack gap="xs">
                                        {onePage ? null : (
                                            <>
                                                {/* Why there is no Allow stays beside Deny, however far the page is scrolled. */}
                                                <CallWarnings warnings={facts.warnings.filter((w) => w.key === 'cut')} maxScale={CARD_MAX_SCALE} />
                                                {pageSlot ? hintLine('perm-arming-slot', hintAt === 'bar', pageTexts) : null}
                                                {pageDeny}
                                            </>
                                        )}
                                        {onePage && noteBeside ? null : timeLine}
                                    </Stack>
                                }
                                one={measuredOne ? { answers: beforeNote + space.sm + denyH + noteRoom + besideRoom, line: left === null ? Math.ceil(previewSizes.line) : noteBeside ? 0 : lineH, isOne: onePage } : null}
                                onFits={setFits}
                                whole={pageWhole}
                                least={least}
                                answersHeight={beforeNote + noteRoom + (onePage ? space.sm + denyH + besideRoom : 0)}
                                allow={allowSpan}
                                onAllowShows={setAllowShows}
                                onScrolls={setPageScrolls}
                                onMore={setPageMore}
                                answers={
                                    <>
                                        <View style={{ paddingTop: space.sm, gap: space.sm }}>
                                            {canAllow ? pageAnswer('once', pageOnceRef) : null}
                                            {choices.includes('always') ? pageAnswer('always', pageLastingRef) : null}
                                            {showKeep ? <View style={{ marginVertical: -space.sm }} onLayout={(e) => setKeepH(Math.ceil(e.nativeEvent.layout.height))}>{everywhereBox(!!scope && !chatOnlyAnswer, 'page')}</View> : null}
                                            {onePage ? pageDeny : null}
                                            {onePage && noteBeside ? timeLine : null}
                                            {noteInPage ? (
                                                <View onLayout={(e) => setNoteH(Math.ceil(e.nativeEvent.layout.height))}>
                                                    <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE} testID="perm-timer-note">
                                                        {t('prompt.timer')}
                                                    </Text>
                                                </View>
                                            ) : null}
                                        </View>
                                        {failureNode !== null ? <View style={{ height: space.md }} /> : null}
                                        {failure(true)}
                                    </>
                                }
                                pinned={showMain ? (room, beside) => preview(beside ?? Math.max(least, Math.min(previewCap, room)), setPageWhole) : null}
                                head={
                                    <Stack gap="md">
                                        {tag ? (
                                            <ClearOfControls below={space.lg} margin={space.gutter}>
                                                <HeaderTag />
                                            </ClearOfControls>
                                        ) : null}
                                        <View ref={headingRef} accessible accessibilityRole="header" tabIndex={-1} style={Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : undefined} testID="perm-page-heading">
                                            {/* First on the page unless the tag is above it. */}
                                            {tag ? (
                                                headingRow(undefined, true)
                                            ) : (
                                                <ClearOfControls below={space.lg} margin={space.gutter}>
                                                    {headingRow(undefined, true)}
                                                </ClearOfControls>
                                            )}
                                        </View>
                                    </Stack>
                                }
                            >
                                <Stack gap="md">
                                    <DetailsButton {...guarded(() => setSheetOpen(true))} />
                                    {pageWarnings.length ? (
                                        // New content or warnings under the same id are seen from the start.
                                        <SeenNotes key={JSON.stringify([content, ...pageWarnings.map(({ text }) => text)])} part={notesPart} paused={covered || unconfirmed || detailsUp} since={times} onView={setNotesView} revealRef={revealNotes}>
                                            <CallWarnings warnings={pageWarnings} />
                                        </SeenNotes>
                                    ) : null}
                                </Stack>
                            </ApprovalPage>
                            {detailsSheet}
                        </SheetScope>
                    </SafeAreaProvider>
                </GestureHandlerRootView>
            </Modal>
        );
    }

    // Fade only, so the buttons sit where they land from the first frame; on Android through EnterView, since a layout
    // `entering` can stick at opacity 0 there. The footer is pinned to the bottom, so the card changing size (an error
    // below the buttons, a rotation) moves them: that starts the wait again.
    const Card = ENTERING_ENABLED ? Animated.View : EnterView;
    const motionProps = ENTERING_ENABLED ? { entering: reduced ? undefined : FadeIn, exiting: FadeOut } : { kind: 'fade' as const };
    return (
        <Card {...motionProps}>
            <View onTouchStart={appTouched} testID="perm-card-touch">
                <Surface tone="card" radius="lg" padding="lg" border="accent" role="alertdialog" accessibilityLabel={heading} testID="perm-card">
                    <Stack gap="md">
                        <View onLayout={(e) => setFixedH((f) => ({ ...f, head: Math.round(e.nativeEvent.layout.height) }))} testID="perm-head">
                            {headingRow(fontScale > CARD_MAX_SCALE ? CARD_TITLE_LINES : undefined)}
                        </View>
                        <Swap keyed={answersHidden}>
                            {answersHidden ? (
                                <Stack gap="sm">
                                    {/* Cut to one line, which only a card with no Allow may do. */}
                                    {fileName && nameFits ? (
                                        <FileName role="caption" tone="secondary" maxScale={CARD_MAX_SCALE} testID="perm-short-file">
                                            {fileName}
                                        </FileName>
                                    ) : null}
                                    <View onLayout={(e) => setHideH(Math.ceil(e.nativeEvent.layout.height))}>
                                        <Button
                                            label={t('mobileApp.approval.hideKeyboard')}
                                            full
                                            wrap
                                            maxScale={CARD_MAX_SCALE}
                                            onPress={() => Keyboard.dismiss()}
                                            testID="perm-hide-keyboard"
                                        />
                                    </View>
                                </Stack>
                            ) : (
                                <Stack gap="md">
                                    {expired && typing ? null : preview(previewMax, setPreviewH)}
                                    {!showDetailsBody || (expired && typing) ? null : maxHeight === undefined && !typing ? (
                                        <ScrollBox maxHeight={looseBodyMax} hint testID="perm-details-scroll">
                                            {details()}
                                        </ScrollBox>
                                    ) : inSheet ? (
                                        rowFits ? (
                                            <View onLayout={(e) => setFixedH((f) => ({ ...f, row: Math.round(e.nativeEvent.layout.height) }))}><DetailsButton onPress={openDetails} /></View>
                                        ) : null
                                    ) : (
                                        <VScrollFade maxHeight={detailsMax} background={colors.bgCard} testID="perm-details-scroll">
                                            {details()}
                                        </VScrollFade>
                                    )}
                                    <View
                                        onLayout={(e) => {
                                            const { width: w, height: h } = e.nativeEvent.layout;
                                            const key = typing ? 'compact' : 'answers';
                                            setFixedH((f) => (f[key] === Math.round(h) ? f : { ...f, [key]: Math.round(h) }));
                                            setAnswersWidth(Math.floor(w));
                                        }}
                                        testID="perm-answers"
                                    >
                                        {answers}
                                    </View>
                                </Stack>
                            )}
                        </Swap>
                        {failure(true)}
                    </Stack>
                </Surface>
            </View>
            {inSheet ? detailsSheet : null}
        </Card>
    );
}
