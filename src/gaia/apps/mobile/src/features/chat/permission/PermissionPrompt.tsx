// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, Keyboard, Modal, Platform, ScrollView, useWindowDimensions, View, type AccessibilityActionEvent } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { isForwardedNote, riskNoteText } from '@webui/components/riskNote';
import { cmdReading, decodedPowerShell } from '@webui/components/shownText';
import { bracketParts, isolate, pluralKey, stripIsolates, type MessageKey, type Say } from '@webui/i18n/registry';
import type { GaiaNotification } from '@webui/types/agent';
import {
    alwaysScopeWith,
    alwaysSentence,
    argsText,
    chatOnlyScope,
    CODE_TOOLS,
    COMMAND_SUMMARY_TOOLS,
    EXACT_SUMMARY_TOOLS,
    exactCommandRef,
    formatCountdown,
    MAIL_ADDRESS_FIELDS,
    MAIL_FIELDS,
    type MailHeader,
    offeredScope,
    outsideFolderPath,
    allowButtonKey,
    permissionPromptText,
    PROMPT_CODE_PREVIEW_LINES,
    requiresFreshConsent,
    SCRIPT_UNREADABLE,
    shortCommand,
    shortScope,
    shownField,
    shownScript,
    splitCommandSummary,
    splitMailHeader,
    summarizeField,
} from '@webui/utils/permissionPrompts.core';
import {
    calendarFacts,
    CALENDAR_WRITE_TOOLS,
    unseen,
    unseenCommand,
    unseenStrict,
    visibleCommand,
    visibleStrict,
    visibleText,
} from '@webui/utils/calendarApproval.core';
import { CHANGE_PREVIEW_LINES, fileChange, fileText, fileUnseen } from '@webui/utils/permissionChange.core';

import { automationArgsPhrase } from '@webui/utils/automationSchedule.core';
import { askedFiles, askedFilesText, askedFilesUnseen, askedPaths, FILES_SHOWN, type AskedFile, type AskedFiles } from '@webui/utils/permissionFiles.core';
import { PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { useT } from '@/i18n/useT';
import { dirProp } from '@/platform/dirProp';
import { COMPACT_HEIGHT } from '@/platform/layout';
import { Button, Disclosure, FirstLine, HScroll, Icon, Notice, Presence, Pressable, Row, ScrollBox, Sheet, SheetScope, Stack, Surface, Swap, Text, useTheme, VScrollFade, breakPath, type ButtonProps } from '@/ui';
import { ChevronRight, Circle, CircleCheck, ShieldAlert, ShieldQuestion } from '@/ui/icons';
import { EnterView } from '@/ui/motion/EnterView';
import { ENTERING_ENABLED } from '@/ui/motion/layoutAnimations';

import { useKeyboardUp } from '../header/useKeyboardUp';
import { useApprovalArm } from './useApprovalArm';
import { useCountdown } from './useCountdown';

export type PermissionChoice = 'once' | 'always' | 'always_changes' | 'deny';

/**
 * Where maxHeight comes from: `measured` with this card in place, a first `guess` before that, or `short` when the
 * footer overflowed with the card as it is (the cap is then the first guess again).
 */
export type ApprovalFit = 'measured' | 'guess' | 'short';

export interface PermissionPromptProps {
    prompt: GaiaNotification;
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
    /** The PC runs Windows, so a command's cmd `^` escapes are read out; cmd isn't what runs it anywhere else. */
    windowsPc?: boolean;
    /** The mode just chosen starts from the next step: the question already waiting still needs an answer. */
    fullAccessPending?: boolean;
    autoPending?: boolean;
    onAnswer(choice: PermissionChoice): void;
    onExpired?(): void;
    /** Set to the card's restart of its arm wait, for a parent whose layout can move the card (the chat's footer). */
    rearmRef?: { current: (() => void) | null };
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

// The body scrolls inside this share of the window, so Allow, Deny and the composer stay on screen.
const BODY_HEIGHT_SHARE = 0.35;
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

/** Auto's fixed reasons, shown in the user's language; the model's own is shown as written. */
const AUTO_REASONS: Record<string, MessageKey> = {
    always_asked: 'prompt.autoWhy.alwaysAsked',
    too_long: 'prompt.autoWhy.tooLong',
    no_model: 'prompt.autoWhy.noModel',
    check_failed: 'prompt.autoWhy.checkFailed',
    flagged_blank: 'prompt.autoWhy.flagged',
};

const ANSWER_IDS: Record<PermissionChoice, string> = { once: 'perm-allow', always: 'perm-always', always_changes: 'perm-always-changes', deny: 'perm-deny' };

/** A capped name as one run that won't wrap at a hyphen or space. */
const unbroken = (text: string): string => text.replace(/-/g, '\u2011').replace(/ /g, '\u00A0');
const mark = (text: string): string => isolate(text, 'ltr');
// Code first, then isolate: the isolate's own marks would otherwise show as codes.
const markName = (text: string): string => mark(visibleStrict(text));

type CodeTone = 'primary' | 'secondary' | 'success' | 'danger';

/** Code, a path or a diff: left to right and left-aligned in any UI language; a long line scrolls sideways inside the box. */
function CodeBox({ lines, testID }: { lines: { text: string; tone?: CodeTone }[]; testID?: string }) {
    const { colors } = useTheme();
    return (
        <Surface tone="recessed" radius="sm" padding="sm" border>
            <HScroll dir="ltr" hint hintBackground={colors.bgRecessed} testID={testID}>
                <View style={{ minWidth: '100%', direction: 'ltr' }} {...dirProp('ltr')}>
                    {lines.map((line, i) => (
                        <Text key={i} role="caption" mono dir="ltr" align="ltr" selectable tone={line.tone} maxScale={NOTE_MAX_SCALE}>
                            {line.text}
                        </Text>
                    ))}
                </View>
            </HScroll>
        </Surface>
    );
}

/** Code or JSON, collapsed past the web's line count; `whole` shows every line, for text the person approves as it reads. */
/** A long Always label's English half starts its own line, so it never begins mid-line after the last Arabic word. */
export function glossOnOwnLine(label: string): string {
    const [own, gloss] = bracketParts(label);
    return gloss === undefined ? label : `${own}\n${gloss}`;
}

function Collapsible({ text, limit = PROMPT_CODE_PREVIEW_LINES, whole, testID }: { text: string; limit?: number; whole?: boolean; testID?: string }) {
    const t = useT();
    const [expanded, setExpanded] = useState(false);
    const lines = text.replace(/^\n+|\n+$/g, '').split('\n');
    const long = !whole && lines.length > limit;
    const shown = long && !expanded ? lines.slice(0, limit) : lines;
    return (
        <Stack gap="xs">
            <CodeBox lines={shown.map((text) => ({ text }))} testID={testID} />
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

/** The lines an edit changes, or the text a write saves, as they will land; `whole` shows every line. */
function ChangePreview({ args, whole }: { args: Record<string, unknown>; whole?: boolean }) {
    const t = useT();
    const [expanded, setExpanded] = useState(false);
    const change = fileChange(args);
    if (!change) return null;
    const long = !whole && change.kind === 'edit' && change.lines.length > CHANGE_PREVIEW_LINES;
    const lines = change.kind === 'edit' ? (long && !expanded ? change.lines.slice(0, CHANGE_PREVIEW_LINES) : change.lines) : [];
    const more = t('prompt.showAllLines', { n: change.kind === 'edit' ? change.lines.length : 0 });
    return (
        <Stack gap="xs" testID="perm-change">
            <Text role="label" weight="medium" maxScale={NOTE_MAX_SCALE}>
                {t(change.kind === 'edit' ? 'prompt.willChange' : change.kind === 'append' ? 'prompt.willAppend' : 'prompt.willWrite')}
            </Text>
            {change.kind === 'edit' ? (
                <Stack gap="xs">
                    <CodeBox
                        testID="perm-change-scroll"
                        lines={lines.map((line) => ({
                            text: fileText(line, true),
                            tone: line.startsWith('+') ? 'success' : line.startsWith('-') ? 'danger' : 'secondary',
                        }))}
                    />
                    {long ? (
                        <Button variant="secondary" size="sm" maxScale={CARD_MAX_SCALE} label={expanded ? t('prompt.showLess') : more} onPress={() => setExpanded((v) => !v)} />
                    ) : null}
                </Stack>
            ) : change.text ? (
                <Collapsible text={fileText(change.text, true)} limit={CHANGE_PREVIEW_LINES} whole={whole} />
            ) : (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.emptyFile')}
                </Text>
            )}
        </Stack>
    );
}

/** Title, time, account and people of a calendar change, as the web card lists them. */
function CalendarDetails({ tool, args }: { tool: string; args: Record<string, unknown> }) {
    const t = useT();
    const { rows, peopleLabel, people } = calendarFacts(tool, args, t);
    const when = (v: (typeof rows)[number]['value']) =>
        v.kind === 'text' ? v.text : v.when.raw ?? (v.when.allDay ? `${v.when.text} (${t.bare('permission.calendar.allDay')})` : v.when.text);
    return (
        <Stack gap="xs" testID="perm-calendar">
            {rows.map(({ label, value }) => (
                <Stack key={label} gap="xs">
                    <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                        {label}
                    </Text>
                    <Text role="label" dir="auto" maxScale={NOTE_MAX_SCALE}>
                        {when(value)}
                    </Text>
                </Stack>
            ))}
            <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                {peopleLabel}
            </Text>
            {people.map((person) => (
                <Text key={person} role="label" dir="auto" maxScale={NOTE_MAX_SCALE}>
                    {person}
                </Text>
            ))}
        </Stack>
    );
}

const AUTOMATION_WRITE_TOOLS = new Set(['create_automation', 'edit_automation']);
const AUTOMATION_FACT_KEYS = ['ref', 'name', 'every', 'at', 'days', 'quiet', 'check', 'say', 'prompt'] as const;

const argText = (args: Record<string, unknown>, key: string): string => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');

function hasAutomationFacts(args: Record<string, unknown>): boolean {
    return args.alert === true || AUTOMATION_FACT_KEYS.some((key) => argText(args, key) !== '');
}

/** The name, schedule and action of an automation change, so the card says what will run before it is approved. */
function AutomationFacts({ tool, args }: { tool: string; args: Record<string, unknown> }) {
    const t = useT();
    const rows: { label: string; text: string; dir: 'auto' | 'ltr'; mono?: boolean }[] = [];
    const push = (labelKey: MessageKey, text: string, dir: 'auto' | 'ltr' = 'auto', multiline = false) => {
        if (text) rows.push({ label: t(labelKey), text: dir === 'ltr' ? visibleStrict(text) : visibleText(text, multiline), dir });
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
    if (check) rows.push({ label: t('permission.automation.check'), text: visibleCommand(check), dir: 'ltr', mono: true });
    push('permission.automation.say', argText(args, 'say'), 'auto', true);
    push('permission.automation.prompt', argText(args, 'prompt'), 'auto', true);
    if (!rows.length) return null;
    return (
        <Stack gap="xs" testID="perm-automation">
            {rows.map(({ label, text, dir, mono }) => (
                <Stack key={label} gap="xs">
                    <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                        {label}
                    </Text>
                    <Text role="label" dir={dir} align={dir === 'ltr' ? 'ltr' : undefined} mono={mono} maxScale={NOTE_MAX_SCALE}>
                        {text}
                    </Text>
                </Stack>
            ))}
        </Stack>
    );
}

/** An email's header lines under translated labels; every value stays exactly as it will be sent. */
function MailFacts({ header }: { header: MailHeader }) {
    const t = useT();
    const labels = new Map(MAIL_FIELDS);
    return (
        <Stack gap="xs" testID="perm-mail-header">
            {header.fields.map(([label, value], i) => {
                const key = labels.get(label);
                return (
                    <Stack key={i} gap="xs">
                        {key ? (
                            <Text role="caption" tone="muted" maxScale={NOTE_MAX_SCALE}>
                                {t(key)}
                            </Text>
                        ) : null}
                        <Text role="label" dir={MAIL_ADDRESS_FIELDS.has(label) ? 'ltr' : 'auto'} maxScale={NOTE_MAX_SCALE}>
                            {value}
                        </Text>
                    </Stack>
                );
            })}
        </Stack>
    );
}

/** One file of a list, its content behind its name. */
function FileRow({ file, whole }: { file: AskedFile; whole?: boolean }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Disclosure title={mark(file.name)} open={open} maxScale={CARD_MAX_SCALE} onToggle={() => setOpen((v) => !v)} testID="perm-file">
            {file.append ? (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.files.added')}
                </Text>
            ) : null}
            {file.content ? (
                <Collapsible text={fileText(file.content, true)} limit={CHANGE_PREVIEW_LINES} whole={whole} />
            ) : (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.emptyFile')}
                </Text>
            )}
        </Disclosure>
    );
}

/** A list whose first few rows show, with the rest one tap away and counted. */
function FoldedList<T>({ items, row, testID }: { items: T[]; row: (item: T, i: number) => ReactNode; testID: string }) {
    const t = useT();
    const [all, setAll] = useState(false);
    const long = items.length > FILES_SHOWN;
    const label = all ? t('prompt.showLess') : t('prompt.files.showAll', { n: items.length });
    return (
        <Stack gap="xs" testID={testID}>
            {(long && !all ? items.slice(0, FILES_SHOWN) : items).map(row)}
            {long ? <Button variant="secondary" size="sm" label={label} onPress={() => setAll((v) => !v)} testID="perm-files-all" /> : null}
        </Stack>
    );
}

/** Where the files go, what they hold, and exactly what saving them covers. */
function FilesDetails({ asked, args, whole, newIn }: { asked: AskedFiles; args: Record<string, unknown>; whole?: boolean; newIn?: string }) {
    const t = useT();
    const many = asked.files.length > 1;
    return (
        <Stack gap="sm" testID="perm-files">
            <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE} path>
                {t(asked.outside ? 'prompt.files.inOutside' : 'prompt.files.in', { folder: mark(asked.folder) })}
            </Text>
            {asked.exists ? (
                <Text role="caption" tone="warning" testID="perm-files-exists" maxScale={NOTE_MAX_SCALE}>
                    {t(asked.files[0].append ? 'prompt.files.existsAdd' : 'prompt.files.exists')}
                </Text>
            ) : null}
            {many ? (
                <FoldedList items={asked.files} row={(file, i) => <FileRow key={i} file={file} whole={whole} />} testID="perm-file-list" />
            ) : (
                <ChangePreview args={args} whole={whole} />
            )}
            <Text role="caption" tone="secondary" testID="perm-files-covers" maxScale={NOTE_MAX_SCALE}>
                {t.plural('prompt.files.covers', asked.files.length)}
                {asked.outside && !asked.exists ? ` ${t('prompt.files.readBack')}` : ''}
                {newIn ? ` ${t('prompt.files.folderCovers', { folder: mark(newIn) })}` : ''}
            </Text>
        </Stack>
    );
}

type CallWarning = { key: string; testID?: string; text: string; pc?: boolean; path?: boolean };

/** What a call is, worked out once: the body shows it and the card pins its warnings above the buttons. */
function describeCall(prompt: GaiaNotification, t: ReturnType<typeof useT>, windowsPc: boolean) {
    const tool = prompt.tool ?? '';
    const args = prompt.toolArgs ?? {};
    const asked = askedFiles(prompt);
    const paths = askedPaths(args);
    const chatOnly = chatOnlyScope(offeredScope(prompt));
    const automationFacts = AUTOMATION_WRITE_TOOLS.has(tool) && hasAutomationFacts(args);
    const field = AUTOMATION_WRITE_TOOLS.has(tool) || asked ? { key: '', text: '' } : summarizeField(prompt);
    const detail = field.text;
    // A file list says where the files go itself, so the outside-the-folders note doesn't repeat it.
    const riskNote = typeof args._risk_note === 'string' && !asked ? args._risk_note : '';
    // Fast and light words an unchecked command's note in English; the common ones read in the UI language.
    // A forwarding note's two addresses stay LTR, with their hidden characters shown as codes.
    const forwarded = isForwardedNote(riskNote);
    const riskShown = !riskNote ? '' : forwarded ? riskNoteText(riskNote, t, markName) : riskNoteText(riskNote, t);
    const outsidePath = outsideFolderPath(riskNote);
    // A web read runs in no folder, so its card names none.
    const folder = riskNote && tool !== 'fetch_page' && typeof args.working_directory === 'string' ? args.working_directory : '';
    // A file is approved on its content too: the path alone does not say what runs.
    const script = shownScript(tool, args);
    const code = typeof args.code === 'string' && args.code.trim() ? args.code : script?.text?.trim() ? script.text : '';
    // GAIA screens a script's text but can't see what it does when it runs.
    const codeNote = (code || CODE_TOOLS.has(tool)) && !riskNote ? t('prompt.codeRisk') : '';
    // The script is on the card already; the raw arguments don't repeat it.
    const detailArgs = script ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== '_script')) : args;
    const exactText =
        typeof args._exact_text === 'string'
            ? args._exact_text
            : EXACT_SUMMARY_TOOLS.has(tool)
              ? (prompt.summary ?? '')
              : '';
    const hasArgs = Object.keys(args).length > 0;
    const calendar = CALENDAR_WRITE_TOOLS.has(tool);
    const relayed = !hasArgs && COMMAND_SUMMARY_TOOLS.has(tool) ? splitCommandSummary(prompt.summary ?? '') : null;
    // Characters that don't show are shown as [U+XXXX]: the card is approved as it reads.
    const { shown, coded: detailCoded } = shownField(field.key, detail);
    const shownDetail = shown;
    const detailIsPath = field.key === 'file_path' || field.key === 'path';
    const command = typeof args.command === 'string' ? args.command : relayed?.command ?? '';
    // What the command runs when its own text hides it: base64 PowerShell, cmd's ^ escapes.
    const decoded = command ? decodedPowerShell(command) : '';
    const reading = windowsPc && command.includes('^') ? cmdReading(command) : '';
    const automationHidden =
        automationFacts &&
        ([args.name, args.ref, args.say, args.prompt, args.days, args.at].some(unseen) ||
            [args.every, args.quiet].some(unseenStrict) ||
            unseenCommand(args.check));
    const hidden =
        detailCoded ||
        automationHidden ||
        [code, relayed?.extras].some(unseen) ||
        [command, decoded].some(unseenCommand) ||
        [args.path, folder, relayed?.folder].some(unseenStrict);
    const mail = exactText ? splitMailHeader(exactText) : null;
    const change = fileChange(args);
    const changeUnseen = change
        ? change.kind === 'edit'
            ? fileUnseen(args.old_content) || fileUnseen(args.new_content)
            : fileUnseen(change.text)
        : false;
    const calendarUnseen = calendar && hasArgs ? calendarFacts(tool, args, t).unseenNote : '';
    // Notes the person must read before approving, in the order the body showed them.
    const warnings: CallWarning[] = [];
    if (riskNote) {
        warnings.push(outsidePath ? { key: 'risk', text: t('prompt.outsideFolders', { path: markName(outsidePath) }), path: true } : { key: 'risk', testID: 'perm-risk-note', text: riskShown, pc: riskShown === riskNote });
    }
    if (script?.hiddenLines) {
        warnings.push({
            key: 'script-more',
            testID: 'perm-script-more',
            text: t.plural('prompt.scriptMoreLines', script.hiddenLines, { n: script.hiddenLines }),
        });
    }
    if (script?.unreadable) {
        warnings.push({ key: 'script-unreadable', testID: 'perm-script-unreadable', text: t(SCRIPT_UNREADABLE[script.unreadable]) });
    }
    if (codeNote) warnings.push({ key: 'code-risk', testID: 'perm-code-risk', text: codeNote });
    if (hidden) warnings.push({ key: 'hidden', testID: 'perm-hidden-note', text: t('prompt.hiddenChars') });
    if (relayed?.note) warnings.push({ key: 'relayed', text: relayed.note });
    if (calendarUnseen) warnings.push({ key: 'calendar-unseen', testID: 'perm-calendar-unseen', text: calendarUnseen });
    if (changeUnseen || (asked && asked.files.length > 1 && askedFilesUnseen(asked))) {
        warnings.push({ key: 'change-unseen', testID: 'perm-change-unseen', text: t('prompt.unseenChars') });
    }

    return {
        tool, args, asked, paths, chatOnly, detail, riskNote, forwarded, automationFacts, folder, script, code, detailArgs, exactText, hasArgs, calendar, relayed,
        shownDetail, detailIsPath, command, decoded, reading, mail, warnings, summary: prompt.summary, rerunQuestion: prompt.rerunQuestion,
    };
}

type CallFacts = ReturnType<typeof describeCall>;

/** The warnings, pinned just above the buttons so a long card can't scroll them out of view. */
function CallWarnings({ warnings, sheet }: { warnings: CallWarning[]; sheet?: boolean }) {
    if (!warnings.length) return null;
    return (
        <Stack gap="xs" testID={sheet ? 'perm-sheet-warnings' : 'perm-warnings'}>
            {warnings.map(({ key, testID, text, pc, path }) => (
                <Text
                    key={key}
                    role="caption"
                    tone="warning"
                    testID={testID && sheet ? `${testID}-sheet` : testID}
                    accessibilityRole={key === 'risk' ? 'text' : undefined}
                    path={path}
                    maxScale={NOTE_MAX_SCALE}
                    {...(pc ? { dir: 'ltr' as const, align: 'ltr' as const } : null)}
                >
                    {text}
                </Text>
            ))}
        </Stack>
    );
}

/** What the call does, in the order the web card shows it; `whole` shows every line of code and change, for the details sheet. */
function CallDetails({ facts, question, whole, autoReason }: { facts: CallFacts; question: string; whole?: boolean; autoReason?: string }) {
    const t = useT();
    const { tool, args, asked, paths, chatOnly, detail, riskNote, automationFacts, folder, script, code, detailArgs, exactText, hasArgs, calendar, relayed, shownDetail, detailIsPath, command, decoded, reading, mail, summary } = facts;
    const [showArgs, setShowArgs] = useState(false);
    const inFolder = (path: string) => (
        <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE} accessibilityLabel={`${t.bare('prompt.in')} ${visibleStrict(path)}`}>
            {t.bare('prompt.in')} <Text mono maxScale={NOTE_MAX_SCALE}>{breakPath(markName(path))}</Text>
        </Text>
    );

    // A re-run of a call the person declined: the PC's own question, said first, its blank lines kept to set the call apart.
    const rerunQuestion = (facts.rerunQuestion ?? '').trim();
    return (
        <Stack gap="sm">
            {rerunQuestion ? (
                <Text role="label" dir="auto" testID="perm-rerun-question" maxScale={NOTE_MAX_SCALE}>
                    {visibleText(rerunQuestion, true)}
                </Text>
            ) : null}
            {autoReason ? (
                <Text role="caption" tone="secondary" testID="perm-auto-reason" accessibilityRole="text" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.autoReason')} <Text dir="auto">{visibleText(autoReason, false)}</Text>
                </Text>
            ) : null}
            {shownDetail && riskNote ? <Collapsible text={shownDetail} whole /> : null}
            {shownDetail && !riskNote ? (
                <View style={{ direction: 'ltr' }} {...dirProp('ltr')}>
                    <Text role="label" tone="secondary" mono dir="ltr" align="ltr" maxScale={NOTE_MAX_SCALE} path={detailIsPath}>
                        {shownDetail}
                    </Text>
                </View>
            ) : null}
            {folder ? inFolder(folder) : null}
            {code ? <Collapsible text={visibleText(code, true)} whole={whole} /> : null}
            {script?.text != null && !script.text.trim() ? (
                <Text role="caption" tone="secondary" testID="perm-script-empty" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.scriptEmpty')}
                </Text>
            ) : null}
            {mail?.before ? <Collapsible text={mail.before} whole /> : null}
            {mail ? <MailFacts header={mail} /> : null}
            {exactText ? <Collapsible text={mail ? mail.body : exactText} whole testID="perm-exact-text" /> : null}
            {relayed ? <Collapsible text={visibleCommand(relayed.command)} whole /> : null}
            {decoded ? (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.decodedCommand')}
                </Text>
            ) : null}
            {decoded ? <Collapsible text={visibleCommand(decoded)} whole testID="perm-decoded" /> : null}
            {reading && reading !== command ? (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.cmdReading')}
                </Text>
            ) : null}
            {reading && reading !== command ? <Collapsible text={visibleCommand(reading)} whole testID="perm-cmd-reading" /> : null}
            {relayed?.folder ? inFolder(relayed.folder) : null}
            {relayed?.extras ? (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {visibleText(relayed.extras, false)}
                </Text>
            ) : null}
            {calendar && hasArgs ? <CalendarDetails tool={tool} args={args} /> : null}
            {calendar && !hasArgs && summary ? <Collapsible text={summary} whole /> : null}
            {automationFacts ? <AutomationFacts tool={tool} args={args} /> : null}
            {!detail && !asked && !paths.length && !code && !exactText && !relayed && !calendar && !automationFacts && summary ? (
                <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {visibleText(summary, true)}
                </Text>
            ) : null}
            {requiresFreshConsent(tool) && question ? (
                <Text role="label" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                    {question}
                </Text>
            ) : null}
            {paths.length ? (
                <FoldedList
                    items={paths}
                    row={(path) => (
                        <Text key={path} role="caption" mono dir="ltr" align="ltr" maxScale={NOTE_MAX_SCALE} path>
                            {visibleStrict(path)}
                        </Text>
                    )}
                    testID="perm-paths"
                />
            ) : null}
            {chatOnly?.kind === 'reading' ? (
                <Text role="caption" tone="secondary" testID="perm-files-covers" maxScale={NOTE_MAX_SCALE}>
                    {t('prompt.files.readingCovers', { folder: mark(shortScope(` ${chatOnly.folder}`).trim()) })}
                </Text>
            ) : null}
            {asked ? (
                <FilesDetails asked={asked} args={args} whole={whole} newIn={chatOnly ? shortScope(` ${chatOnly.folder}`).trim() : undefined} />
            ) : (
                <ChangePreview args={args} whole={whole} />
            )}
            {hasArgs && !exactText ? (
                <Disclosure
                    title={t(fileChange(args) || asked ? 'prompt.technicalDetails' : 'prompt.details')}
                    open={showArgs}
                    maxScale={CARD_MAX_SCALE}
                    onToggle={() => setShowArgs((v) => !v)}
                    testID="perm-details"
                >
                    <Collapsible text={visibleText(argsText(detailArgs), true)} />
                </Disclosure>
            ) : null}
        </Stack>
    );
}

/** The full-screen approval's frame: one scrolling page in reading order, and a bar fixed below it. */
function ApprovalPage({ children, bar, onRelayout, onEscape }: { children: ReactNode; bar: ReactNode; onRelayout(): void; onEscape(): void }) {
    const insets = useSafeAreaInsets();
    const { colors, space } = useTheme();
    const sides = space.gutter + Math.max(insets.left, insets.right);
    return (
        <View
            style={{ flex: 1, backgroundColor: colors.bgPrimary }}
            accessibilityViewIsModal
            aria-modal
            importantForAccessibility="yes"
            onAccessibilityEscape={onEscape}
            onLayout={onRelayout}
            testID="perm-modal"
        >
            <ScrollView
                // Inset the scroll itself, so text scrolls behind the page's background, not under the clock.
                style={{ flex: 1, marginTop: insets.top }}
                contentContainerStyle={{ paddingTop: space.lg, paddingBottom: space.lg, paddingHorizontal: sides }}
                testID="perm-modal-scroll"
            >
                <View onLayout={onRelayout}>{children}</View>
            </ScrollView>
            <View
                onLayout={onRelayout}
                style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: space.md, paddingBottom: insets.bottom + space.md, paddingHorizontal: sides }}
                testID="perm-modal-bar"
            >
                {bar}
            </View>
        </View>
    );
}

/**
 * GAIA's permission question, inline above the composer. It is not dismissible and the
 * back gesture never answers it: only a button here does, and `busy` disables all of them.
 * A tap counts only once the card has sat still for APPROVAL_ARM_MS; a screen reader's activation counts at once.
 * When its heading, warnings and answers can't all fit above the composer, it opens as a full-screen page instead,
 * which closes only by an answer or the timeout.
 * The caller keys it by `prompt.id`, because the deadline and the arm wait are fixed when it mounts.
 */
export function PermissionPrompt({
    prompt,
    repeats = 0,
    busy = false,
    error = null,
    errorDetail = null,
    errorPcOnly = false,
    everywhere = false,
    onEverywhere,
    windowsPc = false,
    fullAccessPending = false,
    autoPending = false,
    onAnswer,
    onExpired,
    rearmRef,
    maxHeight,
    keepClear = 0,
    fit = 'measured',
}: PermissionPromptProps) {
    const t = useT();
    const { width, height, fontScale } = useWindowDimensions();
    const { space, colors } = useTheme();
    // `answers` is the full-size answers' height, kept while they're compact.
    const [fixedH, setFixedH] = useState({ head: 0, answers: 0, error: 0, row: 0 });
    const [answersWidth, setAnswersWidth] = useState(0);
    const [natural, setNatural] = useState<Partial<Record<PermissionChoice, number>>>({});
    // While the person types a queued message, only the heading and its answers fit above the keyboard.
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
    const arm = useApprovalArm({ keyboard: true });
    // An early tap: that button looks pressed and the "read first" line shows until the card arms. The tap itself is never kept.
    const [early, setEarly] = useState<{ choice?: PermissionChoice } | null>(null);
    const cardButtonsRef = useRef<ComponentRef<typeof View>>(null);
    const pageButtonsRef = useRef<ComponentRef<typeof View>>(null);
    const pageBarRef = useRef<ComponentRef<typeof View>>(null);
    const waitAnnounced = useRef(false);
    if (arm.ready && early) setEarly(null);
    useEffect(() => {
        if (!rearmRef) return undefined;
        rearmRef.current = arm.rearm;
        return () => {
            if (rearmRef.current === arm.rearm) rearmRef.current = null;
        };
    }, [rearmRef, arm.rearm]);
    const expired = left !== null && left <= 0;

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
    const facts = describeCall(prompt, t, windowsPc);
    const autoKey = prompt.autoReasonCode ? AUTO_REASONS[prompt.autoReasonCode] : undefined;
    const autoReason = autoKey ? t(autoKey, { detail: prompt.autoReasonDetail ?? '' }) : prompt.autoReason;

    // A forwarded address asks every time, as on the PC, and a re-run of a declined call is allowed once or not at all.
    const scope = facts.forwarded || prompt.rerunQuestion?.trim() ? undefined : offeredScope(prompt);
    const { asked, chatOnly } = facts;
    // A second standing answer, for the changes a step makes: offered behind More choices.
    const changes = scope && prompt.changesScope ? { ...prompt, alwaysScope: prompt.changesScope } : null;
    // A coded copy for the wording only; the answer and repeat count keep the raw scope.
    const shownScope = { ...prompt, alwaysScope: prompt.alwaysScope && visibleStrict(prompt.alwaysScope) };
    // Isolate the file or folder name so an LTR name can't reorder the Arabic around it.
    const shellScope = /^bash_execute:(?:exact|cmd):/.test(prompt.alwaysScope ?? '');
    const shortName = (name: string) => mark(shortScope(` ${name}`).trim());
    const shortCmd = (cmd: string) => mark(shortCommand(cmd));
    // The button is one line, so a shell command's line breaks read as a return arrow there; the card shows them whole.
    const buttonScope = shellScope ? { ...prompt, alwaysScope: visibleStrict(prompt.alwaysScope!.replace(/\r?\n/g, ' \u21B5 ')) } : shownScope;
    const scopeIn = (say: Say, button = false) =>
        alwaysScopeWith(
            button ? buttonScope : shownScope,
            say,
            shellScope
                ? (cmd) => `\u2066${button ? shortCommand(cmd) : cmd}\u2069`
                : (name) => `\u2068${shortScope(` ${name}`).trim()}\u2069`,
        ) ?? visibleStrict(prompt.alwaysLabel ?? scope ?? '');
    // A multi-line command grant that is the card's own command reads "running this exact command".
    const thisCommand = exactCommandRef(prompt);
    const suggestAlways = !!scope && repeats > 0;
    const allowLabel = asked ? askedFilesText(asked, t, mark).save : t(allowButtonKey(prompt.tool));
    const wide = width >= SIDE_BY_SIDE_MIN_WIDTH;
    // Keeps the every-chat choice inside the details on an SE.
    const shortWindow = height < COMPACT_HEIGHT;
    const bodyMax = Math.max(MIN_BODY_HEIGHT, Math.round(height * BODY_HEIGHT_SHARE));

    // A tap that lands before the card settles was aimed at whatever was there before; the buttons show disabled until then.
    // A screen reader's activation is aimed by focus, so it acts at once: VoiceOver (and Full Keyboard Access)
    // through onAccessibilityTap, TalkBack through the standard activate action, which adds no custom action.
    const guarded = (act: () => void, choice?: PermissionChoice) => ({
        onPress: () => {
            if (arm.armed()) {
                act();
                return;
            }
            setEarly({ choice });
            if (waitAnnounced.current) return;
            waitAnnounced.current = true;
            AccessibilityInfo.announceForAccessibility(t('prompt.armingWait'));
        },
        ...(Platform.OS === 'ios' ? { onAccessibilityTap: act } : {}),
        ...(Platform.OS === 'android'
            ? {
                  accessibilityActions: TALKBACK_ACTIVATE,
                  onAccessibilityAction: (e: AccessibilityActionEvent) => {
                      if (e.nativeEvent.actionName === 'activate') act();
                  },
              }
            : {}),
    });
    const answerBy = (choice: PermissionChoice) => ({
        disabled: busy,
        held: !arm.ready,
        pressed: early?.choice === choice,
        ...guarded(() => {
            if (!busy) onAnswer(choice);
        }, choice),
    });

    // Allow once, Always allow, Deny: the desktop's order.
    const choices: PermissionChoice[] = scope ? ['once', 'always', 'deny'] : ['once', 'deny'];
    const labels: Record<PermissionChoice, string> = {
        once: allowLabel,
        always: !scope
            ? ''
            : chatOnly
              ? t(chatOnly.kind === 'new' ? 'prompt.files.allowFolder' : 'prompt.files.allowReading', { folder: mark(shortScope(` ${chatOnly.folder}`).trim()) })
              : glossOnOwnLine(
                    t.compose(
                        (say) =>
                            alwaysSentence(buttonScope, everywhere, thisCommand, shellScope ? shortCmd : shortName, say, true, unbroken) ??
                            say(everywhere ? 'prompt.alwaysAllowEverywhere' : 'prompt.alwaysAllow', { scope: shellScope ? scopeIn(say, true) : shortScope(scopeIn(say)) }),
                    ),
                ),
        always_changes: changes
            ? glossOnOwnLine(
                  t.compose(
                      (say) =>
                          alwaysSentence({ ...changes, alwaysScope: visibleStrict(changes.alwaysScope) }, everywhere, null, shortName, say, true, unbroken) ??
                          say(everywhere ? 'prompt.alwaysAllowEverywhere' : 'prompt.alwaysAllow', { scope: visibleStrict(changes.alwaysScope) }),
                  ),
              )
            : '',
        deny: t('prompt.deny'),
    };
    // A long name is cut on the button; a screen reader gets it whole.
    const alwaysFull =
        scope && !chatOnly
            ? t.compose((say) => alwaysSentence(buttonScope, everywhere, thisCommand, shellScope ? shortCmd : shortName, say, false) ?? '')
            : '';
    const alwaysAria = alwaysFull && alwaysFull !== labels.always ? stripIsolates(bracketParts(alwaysFull)[0]).trim() : undefined;
    const answerButton = (choice: PermissionChoice, look: Pick<ButtonProps, 'size' | 'full' | 'wrap' | 'shrink' | 'ref'>) => (
        <Button
            key={choice}
            label={labels[choice]}
            accessibilityLabel={choice === 'always' ? alwaysAria : undefined}
            // A lasting grant stays outlined even when suggested, as on the desktop: only the hint suggests it.
            variant={choice === 'once' ? 'primary' : 'secondary'}
            maxScale={CARD_MAX_SCALE}
            {...look}
            {...answerBy(choice)}
            testID={ANSWER_IDS[choice]}
        />
    );

    // In the footer only the details scroll, between the fixed heading and answers. They get what's left of maxHeight,
    // less keepClear when that still leaves MIN_BODY_HEIGHT; with less than that they move to a sheet. Sized by the
    // full-size answers, so the compact ones below can't flip the choice back.
    const errorRoom = error || errorPcOnly ? fixedH.error + space.md : 0;
    const room = maxHeight === undefined ? Infinity : maxHeight - 2 * space.lg - 2 - 2 * space.md - fixedH.head - fixedH.answers - errorRoom;
    const inSheet = room < MIN_BODY_HEIGHT;
    const detailsMax = Math.max(MIN_BODY_HEIGHT, room - keepClear);
    // Too short even for the Show details row: the buttons go compact too, so none is pushed off the screen.
    const squeezed = !typing && inSheet && room < fixedH.row;
    const compact = typing || squeezed;
    // The heading, warnings and answers alone, measured, don't fit (`room` counts a gap for the details they'd leave out),
    // or the footer still overflows with the details already behind Show details. Above the keyboard the compact answers
    // fit instead, and a cap that holds only mid-relayout opens nothing.
    const measured = fixedH.head > 0 && fixedH.answers > 0;
    const overflows = measured && !typing && (fit === 'measured' ? room + space.md < 0 : fit === 'short' && inSheet);
    useEffect(() => {
        if (!overflows) return undefined;
        const timer = setTimeout(() => setFullScreen(true), FULL_SCREEN_SETTLE_MS);
        return () => clearTimeout(timer);
    }, [overflows]);
    const page = fullScreen && !expired;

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
        if (denyRef.current) AccessibilityInfo.sendAccessibilityEvent(denyRef.current, 'focus');
    };

    // Above the keyboard the buttons share one row when their own widths fit the card, measured, never guessed from the labels.
    const needed = choices.every((c) => natural[c] !== undefined)
        ? choices.reduce((sum, c) => sum + (natural[c] ?? 0), 0) + space.sm * (choices.length - 1)
        : null;
    const oneRow = needed === null || answersWidth === 0 || needed <= answersWidth;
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
                <CallDetails facts={facts} question={question} whole={whole} autoReason={autoReason} />
                <Presence show={suggestAlways && !chatOnly && !expired} kind="height">
                    <Text role="caption" tone="secondary" maxScale={NOTE_MAX_SCALE}>
                        {t.compose(
                            (say) =>
                                `${say(pluralKey('prompt.repeated', repeats), { n: repeats })} ${say(everywhere ? 'prompt.alwaysHintEverywhere' : 'prompt.alwaysHint', { scope: scopeIn(say) })}`,
                        )}
                    </Text>
                </Presence>
                {shortWindow ? everywhereChoice : null}
            </Stack>
        </View>
    );
    // A slot as tall as the line, there from the start, so the line fades in and out without moving the buttons.
    const armingWait = (
        <View testID="perm-arming-slot">
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: 0 }} testID="perm-arming-spacer">
                <Text role="caption" maxScale={CARD_MAX_SCALE}>
                    {t('prompt.armingWait')}
                </Text>
            </View>
            <View pointerEvents="none" style={{ position: 'absolute', top: 0, start: 0, end: 0 }}>
                <Presence show={early !== null && !arm.ready} kind="fade">
                    <Text role="caption" tone="secondary" maxScale={CARD_MAX_SCALE} testID="perm-arming-wait">
                        {t('prompt.armingWait')}
                    </Text>
                </Presence>
            </View>
        </View>
    );
    const timer = (maxScale?: number) =>
        left !== null ? (
            <Text role="caption" tone="muted" maxScale={maxScale} testID="perm-timer">
                {t('countdown.left', { time: mark(formatCountdown(left)) })} {'·'} {t('prompt.timer')}
            </Text>
        ) : null;
    // Where Always allow reaches, as the desktop's checkbox; never for a call it can't always allow.
    const everywhereChoice = (
        <Presence show={!!scope && !!onEverywhere && !expired} kind="height">
            <Pressable
                onPress={() => onEverywhere?.(!everywhere)}
                disabled={busy}
                accessibilityRole="checkbox"
                aria-checked={everywhere}
                accessibilityLabel={t('prompt.everywhere')}
                testID="perm-everywhere"
            >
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
            </Pressable>
        </Presence>
    );
    // The checkbox is behind Show details on a short window, so a ticked Keep says so beside the answers.
    const keptCue = (
        <Presence show={shortWindow && everywhere && !!scope && !!onEverywhere && !expired} kind="height">
            <Row gap="sm" align="start" testID="perm-kept-cue">
                <FirstLine role="caption" maxScale={CARD_MAX_SCALE}>
                    <Icon icon={ShieldAlert} size="sm" tone="warning" />
                </FirstLine>
                <Stack flex={1}>
                    <Text role="caption" tone="warning" maxScale={CARD_MAX_SCALE}>
                        {t('mobileApp.approval.keptEverywhere')}
                    </Text>
                </Stack>
            </Row>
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
                    {compact || shortWindow ? null : everywhereChoice}
                    {compact ? null : keptCue}
                    <View ref={cardButtonsRef} onLayout={() => arm.buttonsLaidOut('card', cardButtonsRef)} testID="perm-answer-buttons">
                        {compact ? (
                            compactButtons
                        ) : wide ? (
                            <Row gap="sm" wrap>
                                {choices.map((choice) => answerButton(choice, { wrap: true }))}
                            </Row>
                        ) : (
                            <Stack gap="sm">{choices.map((choice) => answerButton(choice, { full: true, wrap: true }))}</Stack>
                        )}
                    </View>
                    {armingWait}
                    {changes && !typing ? (
                        <Disclosure title={t('prompt.files.more')} open={showMore} maxScale={CARD_MAX_SCALE} onToggle={() => setShowMore((v) => !v)} testID="perm-more">
                            {answerButton('always_changes', { full: true, wrap: true })}
                        </Disclosure>
                    ) : null}
                    {typing ? null : timer()}
                </Stack>
            )}
        </Swap>
    );

    // Buttons that move inside a card of the same size are a relayout too: their taps wait again.
    const rearm = arm.rearm;
    useEffect(() => {
        rearm();
    }, [rearm, typing, oneRow, inSheet, squeezed, page]);

    const showDetails = (look: Pick<ButtonProps, 'onPress' | 'onAccessibilityTap' | 'accessibilityActions' | 'onAccessibilityAction'>) => (
        <Button label={t('mobileApp.permission.showDetails')} iconEnd={ChevronRight} full maxScale={CARD_MAX_SCALE} {...look} testID="perm-show-details" />
    );
    const detailsSheet = (
        <Sheet
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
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

    if (page) {
        // Deny and the deadline stay fixed below the page; Allow comes only after the warnings, so it is never reached past them.
        return (
            <Modal
                visible
                animationType={reduced ? 'none' : 'fade'}
                presentationStyle="fullScreen"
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
                        <SheetScope>
                            <ApprovalPage
                                onRelayout={() => arm.buttonsLaidOut('page', pageButtonsRef)}
                                onEscape={focusDeny}
                                bar={
                                    <Stack gap="sm">
                                        {armingWait}
                                        <View ref={pageBarRef} onLayout={() => arm.buttonsLaidOut('bar', pageBarRef)}>
                                            {answerButton('deny', { full: true, wrap: true, ref: denyRef })}
                                        </View>
                                        {timer(NOTE_MAX_SCALE)}
                                    </Stack>
                                }
                            >
                                <Stack gap="md">
                                    <View ref={headingRef} accessible accessibilityRole="header" tabIndex={-1} style={Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : undefined} testID="perm-page-heading">
                                        {headingRow(undefined, true)}
                                    </View>
                                    <CallWarnings warnings={facts.warnings} />
                                    {showDetails(guarded(() => setSheetOpen(true)))}
                                    {shortWindow ? null : everywhereChoice}
                                    {keptCue}
                                    <View ref={pageButtonsRef}>
                                        <Stack gap="sm">{choices.filter((c) => c !== 'deny').map((choice) => answerButton(choice, { full: true, wrap: true }))}</Stack>
                                    </View>
                                    {failure()}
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
            <Surface tone="card" radius="lg" padding="lg" border="accent" role="alertdialog" accessibilityLabel={heading} testID="perm-card">
                <Stack gap="md">
                    <View onLayout={(e) => setFixedH((f) => ({ ...f, head: Math.round(e.nativeEvent.layout.height) }))} testID="perm-head">
                        {headingRow(fontScale > CARD_MAX_SCALE ? CARD_TITLE_LINES : undefined)}
                    </View>
                    {typing ? null : maxHeight === undefined ? (
                        <ScrollBox maxHeight={bodyMax} hint testID="perm-details-scroll">
                            {details()}
                        </ScrollBox>
                    ) : inSheet ? (
                        <View onLayout={(e) => setFixedH((f) => ({ ...f, row: Math.round(e.nativeEvent.layout.height) }))}>
                            {showDetails({ onPress: () => setSheetOpen(true) })}
                        </View>
                    ) : (
                        <VScrollFade maxHeight={detailsMax} background={colors.bgCard} testID="perm-details-scroll">
                            {details()}
                        </VScrollFade>
                    )}
                    <View
                        onLayout={(e) => {
                            const { width: w, height: h } = e.nativeEvent.layout;
                            if (!compact) setFixedH((f) => (f.answers === Math.round(h) ? f : { ...f, answers: Math.round(h) }));
                            setAnswersWidth(Math.floor(w));
                        }}
                        testID="perm-answers"
                    >
                        {answers}
                    </View>
                    {failure(true)}
                </Stack>
            </Surface>
            {inSheet && !typing ? detailsSheet : null}
        </Card>
    );
}
