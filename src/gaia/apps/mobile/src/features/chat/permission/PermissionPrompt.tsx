// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, useWindowDimensions, View, type AccessibilityActionEvent } from 'react-native';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';

import { riskNoteText } from '@webui/components/riskNote';
import { cmdReading, decodedPowerShell } from '@webui/components/shownText';
import { isolate, pluralKey, type MessageKey, type Say } from '@webui/i18n/registry';
import type { GaiaNotification } from '@webui/types/agent';
import {
    alwaysScopeWith,
    CODE_TOOLS,
    COMMAND_SUMMARY_TOOLS,
    EXACT_SUMMARY_TOOLS,
    formatCountdown,
    MAIL_ADDRESS_FIELDS,
    MAIL_FIELDS,
    type MailHeader,
    outsideFolderPath,
    PATH_ACCESS_TOOL,
    permissionPromptText,
    PROJECT_TRUST_TOOL,
    PROMPT_CODE_PREVIEW_LINES,
    requiresFreshConsent,
    SCRIPT_UNREADABLE,
    shortCommand,
    shortScope,
    shownArgs,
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
import { useT } from '@/i18n/useT';
import { dirProp } from '@/platform/dirProp';
import { Button, Disclosure, HScroll, Icon, Notice, Pressable, Row, ScrollBox, Sheet, Stack, Surface, Text, useTheme, VScrollFade, type ButtonProps } from '@/ui';
import { ChevronRight, ShieldQuestion } from '@/ui/icons';

import { useKeyboardUp } from '../header/useKeyboardUp';
import { useApprovalArm } from './useApprovalArm';
import { useCountdown } from './useCountdown';

export type PermissionChoice = 'once' | 'always' | 'deny';

export interface PermissionPromptProps {
    prompt: GaiaNotification;
    /** Earlier allows of this same call; above zero, Always becomes the suggested answer. */
    repeats?: number;
    busy?: boolean;
    error?: string | null;
    errorDetail?: string | null;
    fullAccessPending?: boolean;
    onAnswer(choice: PermissionChoice): void;
    onExpired?(): void;
    /** Set to the card's restart of its arm wait, for a parent whose layout can move the card (the chat's footer). */
    rearmRef?: { current: (() => void) | null };
    /** The card's tallest size, for the chat footer: the heading and answers stay fixed and only the details scroll. Unset, the card sizes itself. */
    maxHeight?: number;
    /** Points of maxHeight the card leaves free when its details still get MIN_BODY_HEIGHT without them (the transcript's waiting row). */
    keepClear?: number;
}

// TalkBack's double tap arrives as this action (ACTION_CLICK), not as a press, so it is never held back by the arm wait.
const TALKBACK_ACTIVATE = [{ name: 'activate' }] as const;

// Width where the buttons may sit side by side.
const SIDE_BY_SIDE_MIN_WIDTH = 600;

// The body scrolls inside this share of the window, so Allow, Deny and the composer stay on screen.
const BODY_HEIGHT_SHARE = 0.35;
/** About three lines of code: with less room the details move to a sheet. */
export const MIN_BODY_HEIGHT = 96;

const ANSWER_IDS: Record<PermissionChoice, string> = { once: 'perm-allow', always: 'perm-always', deny: 'perm-deny' };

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
                        <Text key={i} role="caption" mono dir="ltr" align="ltr" selectable tone={line.tone}>
                            {line.text}
                        </Text>
                    ))}
                </View>
            </HScroll>
        </Surface>
    );
}

/** Code or JSON, collapsed past the web's line count; `whole` shows every line, for text the person approves as it reads. */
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
                    <Text role="label" tone="accent" weight="medium">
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
            <Text role="label" weight="medium">
                {t(change.kind === 'edit' ? 'prompt.willChange' : 'prompt.willWrite')}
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
                        <Button variant="secondary" size="sm" label={expanded ? t('prompt.showLess') : more} onPress={() => setExpanded((v) => !v)} />
                    ) : null}
                </Stack>
            ) : change.text ? (
                <Collapsible text={fileText(change.text, true)} limit={CHANGE_PREVIEW_LINES} whole={whole} />
            ) : (
                <Text role="caption" tone="secondary">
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
                    <Text role="caption" tone="muted">
                        {label}
                    </Text>
                    <Text role="label" dir="auto">
                        {when(value)}
                    </Text>
                </Stack>
            ))}
            <Text role="caption" tone="muted">
                {peopleLabel}
            </Text>
            {people.map((person) => (
                <Text key={person} role="label" dir="auto">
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
                    <Text role="caption" tone="muted">
                        {label}
                    </Text>
                    <Text role="label" dir={dir} align={dir === 'ltr' ? 'ltr' : undefined} mono={mono}>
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
                            <Text role="caption" tone="muted">
                                {t(key)}
                            </Text>
                        ) : null}
                        <Text role="label" dir={MAIL_ADDRESS_FIELDS.has(label) ? 'ltr' : 'auto'}>
                            {value}
                        </Text>
                    </Stack>
                );
            })}
        </Stack>
    );
}

type CallWarning = { key: string; testID?: string; text: string; pc?: boolean };

/** What a call is, worked out once: the body shows it and the card pins its warnings above the buttons. */
function describeCall(prompt: GaiaNotification, t: ReturnType<typeof useT>) {
    const tool = prompt.tool ?? '';
    const args = prompt.toolArgs ?? {};
    const automationFacts = AUTOMATION_WRITE_TOOLS.has(tool) && hasAutomationFacts(args);
    const field = AUTOMATION_WRITE_TOOLS.has(tool) ? { key: '', text: '' } : summarizeField(prompt);
    const detail = field.text;
    const riskNote = typeof args._risk_note === 'string' ? args._risk_note : '';
    // Fast and light words an unchecked command's note in English; the common ones read in the UI language.
    const riskShown = riskNote ? riskNoteText(riskNote, t) : '';
    const outsidePath = outsideFolderPath(riskNote);
    const folder = riskNote && typeof args.working_directory === 'string' ? args.working_directory : '';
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
    const command = typeof args.command === 'string' ? args.command : relayed?.command ?? '';
    // What the command runs when its own text hides it: base64 PowerShell, cmd's ^ escapes.
    const decoded = command ? decodedPowerShell(command) : '';
    const reading = command.includes('^') ? cmdReading(command) : '';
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
        warnings.push(outsidePath ? { key: 'risk', text: t('prompt.outsideFolders', { path: markName(outsidePath) }) } : { key: 'risk', testID: 'perm-risk-note', text: riskShown, pc: riskShown === riskNote });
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
    if (changeUnseen) warnings.push({ key: 'change-unseen', testID: 'perm-change-unseen', text: t('prompt.unseenChars') });

    return {
        tool, args, detail, riskNote, automationFacts, folder, script, code, detailArgs, exactText, hasArgs, calendar, relayed,
        shownDetail, command, decoded, reading, mail, warnings, summary: prompt.summary,
    };
}

type CallFacts = ReturnType<typeof describeCall>;

/** The warnings, pinned just above the buttons so a long card can't scroll them out of view. */
function CallWarnings({ warnings }: { warnings: CallWarning[] }) {
    if (!warnings.length) return null;
    return (
        <Stack gap="xs" testID="perm-warnings">
            {warnings.map(({ key, testID, text, pc }) => (
                <Text
                    key={key}
                    role="caption"
                    tone="warning"
                    testID={testID}
                    accessibilityRole={key === 'risk' ? 'text' : undefined}
                    {...(pc ? { dir: 'ltr' as const, align: 'ltr' as const } : null)}
                >
                    {text}
                </Text>
            ))}
        </Stack>
    );
}

/** What the call does, in the order the web card shows it; `whole` shows every line of code and change, for the details sheet. */
function CallDetails({ facts, question, whole }: { facts: CallFacts; question: string; whole?: boolean }) {
    const t = useT();
    const { tool, args, detail, riskNote, automationFacts, folder, script, code, detailArgs, exactText, hasArgs, calendar, relayed, shownDetail, command, decoded, reading, mail, summary } = facts;
    const [showArgs, setShowArgs] = useState(false);
    const inFolder = (path: string) => (
        <Text role="caption" tone="secondary">
            {t.bare('prompt.in')} <Text mono>{markName(path)}</Text>
        </Text>
    );

    return (
        <Stack gap="sm">
            {shownDetail && riskNote ? <Collapsible text={shownDetail} whole /> : null}
            {shownDetail && !riskNote ? (
                <View style={{ direction: 'ltr' }} {...dirProp('ltr')}>
                    <Text role="label" tone="secondary" mono dir="ltr" align="ltr">
                        {shownDetail}
                    </Text>
                </View>
            ) : null}
            {folder ? inFolder(folder) : null}
            {code ? <Collapsible text={visibleText(code, true)} whole={whole} /> : null}
            {script?.text != null && !script.text.trim() ? (
                <Text role="caption" tone="secondary" testID="perm-script-empty">
                    {t('prompt.scriptEmpty')}
                </Text>
            ) : null}
            {mail?.before ? <Collapsible text={mail.before} whole /> : null}
            {mail ? <MailFacts header={mail} /> : null}
            {exactText ? <Collapsible text={mail ? mail.body : exactText} whole testID="perm-exact-text" /> : null}
            {relayed ? <Collapsible text={visibleCommand(relayed.command)} whole /> : null}
            {decoded ? (
                <Text role="caption" tone="secondary">
                    {t('prompt.decodedCommand')}
                </Text>
            ) : null}
            {decoded ? <Collapsible text={visibleCommand(decoded)} whole testID="perm-decoded" /> : null}
            {reading && reading !== command ? (
                <Text role="caption" tone="secondary">
                    {t('prompt.cmdReading')}
                </Text>
            ) : null}
            {reading && reading !== command ? <Collapsible text={visibleCommand(reading)} whole testID="perm-cmd-reading" /> : null}
            {relayed?.folder ? inFolder(relayed.folder) : null}
            {relayed?.extras ? (
                <Text role="caption" tone="secondary">
                    {visibleText(relayed.extras, false)}
                </Text>
            ) : null}
            {calendar && hasArgs ? <CalendarDetails tool={tool} args={args} /> : null}
            {calendar && !hasArgs && summary ? <Collapsible text={summary} whole /> : null}
            {automationFacts ? <AutomationFacts tool={tool} args={args} /> : null}
            {!detail && !code && !exactText && !relayed && !calendar && !automationFacts && summary ? (
                <Text role="caption" tone="secondary">
                    {visibleText(summary, true)}
                </Text>
            ) : null}
            {requiresFreshConsent(tool) ? (
                <Text role="label" tone="secondary">
                    {question}
                </Text>
            ) : null}
            <ChangePreview args={args} whole={whole} />
            {hasArgs && !exactText ? (
                <Disclosure
                    title={t(fileChange(args) ? 'prompt.technicalDetails' : 'prompt.details')}
                    open={showArgs}
                    onToggle={() => setShowArgs((v) => !v)}
                    testID="perm-details"
                >
                    <Collapsible text={visibleText(JSON.stringify(shownArgs(detailArgs), null, 2), true)} />
                </Disclosure>
            ) : null}
        </Stack>
    );
}

/**
 * GAIA's permission question, inline above the composer. It is not dismissible and the
 * back gesture never answers it: only a button here does, and `busy` disables all of them.
 * A tap counts only once the card has sat still for APPROVAL_ARM_MS; a screen reader's activation counts at once.
 * The caller keys it by `prompt.id`, because the deadline and the arm wait are fixed when it mounts.
 */
export function PermissionPrompt({
    prompt,
    repeats = 0,
    busy = false,
    error = null,
    errorDetail = null,
    fullAccessPending = false,
    onAnswer,
    onExpired,
    rearmRef,
    maxHeight,
    keepClear = 0,
}: PermissionPromptProps) {
    const t = useT();
    const { width, height } = useWindowDimensions();
    const { space, colors } = useTheme();
    // `answers` is the full-size answers' height, kept while they're compact.
    const [fixedH, setFixedH] = useState({ head: 0, answers: 0, error: 0, row: 0 });
    const [answersWidth, setAnswersWidth] = useState(0);
    const [natural, setNatural] = useState<Partial<Record<PermissionChoice, number>>>({});
    // While the person types a queued message, only the heading and its answers fit above the keyboard.
    const typing = useKeyboardUp();
    const [sheetOpen, setSheetOpen] = useState(false);
    const reduced = useReducedMotion();
    const left = useCountdown(prompt.expiresAt, prompt.timeoutSeconds);
    const arm = useApprovalArm({ keyboard: true });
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
    const facts = describeCall(prompt, t);
    useEffect(() => {
        AccessibilityInfo.announceForAccessibility(heading);
    }, [heading]);

    const scope = requiresFreshConsent(prompt.tool) ? undefined : prompt.alwaysScope;
    // A coded copy for the wording only; the answer and repeat count keep the raw scope.
    const shownScope = { ...prompt, alwaysScope: prompt.alwaysScope && visibleStrict(prompt.alwaysScope) };
    // Isolate the file or folder name so an LTR name can't reorder the Arabic around it.
    const shellScope = /^bash_execute:(?:exact|cmd):/.test(prompt.alwaysScope ?? '');
    // The button is one line, so a shell command's line breaks read as a return arrow there; the card shows them whole.
    const scopeIn = (say: Say, button = false) =>
        alwaysScopeWith(
            button && shellScope ? { ...prompt, alwaysScope: visibleStrict(prompt.alwaysScope!.replace(/\r?\n/g, ' \u21B5 ')) } : shownScope,
            say,
            shellScope
                ? (cmd) => `\u2066${button ? shortCommand(cmd) : cmd}\u2069`
                : (name) => `\u2068${shortScope(` ${name}`).trim()}\u2069`,
        ) ?? visibleStrict(prompt.alwaysLabel ?? scope ?? '');
    const suggestAlways = !!scope && repeats > 0;
    const allowLabel = t(
        prompt.tool === PROJECT_TRUST_TOOL ? 'prompt.trust.allow' : prompt.tool === PATH_ACCESS_TOOL ? 'prompt.allowForChat' : 'prompt.allowOnce',
    );
    const wide = width >= SIDE_BY_SIDE_MIN_WIDTH;
    const bodyMax = Math.max(MIN_BODY_HEIGHT, Math.round(height * BODY_HEIGHT_SHARE));

    // A tap that lands before the card settles was aimed at whatever was there before; it answers nothing.
    // A screen reader's activation is aimed by focus, so it answers at once: VoiceOver (and Full Keyboard Access)
    // through onAccessibilityTap, TalkBack through the standard activate action, which adds no custom action.
    const answerBy = (choice: PermissionChoice) => {
        const now = () => {
            if (!busy) onAnswer(choice);
        };
        return {
            disabled: busy,
            onPress: () => {
                if (arm.armed()) now();
            },
            ...(Platform.OS === 'ios' ? { onAccessibilityTap: now } : {}),
            ...(Platform.OS === 'android'
                ? {
                      accessibilityActions: TALKBACK_ACTIVATE,
                      onAccessibilityAction: (e: AccessibilityActionEvent) => {
                          if (e.nativeEvent.actionName === 'activate') now();
                      },
                  }
                : {}),
        };
    };

    // Allow once, Always allow, Deny: the desktop's order.
    const choices: PermissionChoice[] = scope ? ['once', 'always', 'deny'] : ['once', 'deny'];
    const labels: Record<PermissionChoice, string> = {
        once: allowLabel,
        always: scope ? t.compose((say) => say('prompt.alwaysAllow', { scope: shellScope ? scopeIn(say, true) : shortScope(scopeIn(say)) })) : '',
        deny: t('prompt.deny'),
    };
    const answerButton = (choice: PermissionChoice, look: Pick<ButtonProps, 'size' | 'full' | 'wrap' | 'shrink'>) => (
        <Button
            key={choice}
            label={labels[choice]}
            // A lasting grant stays outlined even when suggested, as on the desktop: only the hint suggests it.
            variant={choice === 'once' ? 'primary' : 'secondary'}
            {...look}
            {...answerBy(choice)}
            testID={ANSWER_IDS[choice]}
        />
    );

    // In the footer only the details scroll, between the fixed heading and answers. They get what's left of maxHeight,
    // less keepClear when that still leaves MIN_BODY_HEIGHT; with less than that they move to a sheet. Sized by the
    // full-size answers, so the compact ones below can't flip the choice back.
    const errorRoom = error ? fixedH.error + space.md : 0;
    const room = maxHeight === undefined ? Infinity : maxHeight - 2 * space.lg - 2 - 2 * space.md - fixedH.head - fixedH.answers - errorRoom;
    const inSheet = room < MIN_BODY_HEIGHT;
    const detailsMax = Math.max(MIN_BODY_HEIGHT, room - keepClear);
    // Too short even for the Show details row: the buttons go compact too, so none is pushed off the screen.
    const squeezed = !typing && inSheet && room < fixedH.row;
    const compact = typing || squeezed;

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
                    {answerButton(choice, { size: 'sm', shrink: false })}
                </View>
            ))}
        </View>
    ) : (
        <View style={{ gap: space.xs }} testID="perm-answers-stack">
            {choices.map((choice) => answerButton(choice, { size: 'sm', full: true, wrap: true }))}
        </View>
    );

    const details = (whole?: boolean) => (
        <View testID={whole ? 'perm-details-sheet' : 'perm-details-body'}>
            <Stack gap="md">
                {fullAccessPending ? <Notice tone="info" message={t('perm.fullPendingNote')} testID={whole ? undefined : 'perm-full-pending'} /> : null}
                <CallDetails facts={facts} question={question} whole={whole} />
                {suggestAlways && !expired ? (
                    <Text role="caption" tone="secondary">
                        {t.compose(
                            (say) => `${say(pluralKey('prompt.repeated', repeats), { n: repeats })} ${say('prompt.alwaysHint', { scope: scopeIn(say) })}`,
                        )}
                    </Text>
                ) : null}
            </Stack>
        </View>
    );
    // The warnings, then the buttons, then the timer: always at the card's foot, never inside what scrolls.
    const answers = expired ? (
        <Text role="label" tone="secondary" testID="perm-expired">
            {t('prompt.expired')}
        </Text>
    ) : (
        <Stack gap="sm">
            <CallWarnings warnings={facts.warnings} />
            {compact ? (
                compactButtons
            ) : wide ? (
                <Row gap="sm" wrap>
                    {choices.map((choice) => answerButton(choice, { wrap: true }))}
                </Row>
            ) : (
                <Stack gap="sm">{choices.map((choice) => answerButton(choice, { full: true, wrap: true }))}</Stack>
            )}
            {left !== null && !typing ? (
                <Text role="caption" tone="muted" testID="perm-timer">
                    {t('countdown.left', { time: mark(formatCountdown(left)) })} {'·'} {t('prompt.timer')}
                </Text>
            ) : null}
        </Stack>
    );

    // Buttons that move inside a card of the same size are a relayout too: their taps wait again.
    const rearm = arm.rearm;
    useEffect(() => {
        rearm();
    }, [rearm, typing, oneRow, inSheet, squeezed]);

    // Fade only, so the buttons sit where they land from the first frame. No entering under reduced motion: its single
    // frame can be dropped on Android (Reanimated 4.7.1), leaving the view at opacity 0. The footer is pinned to the
    // bottom, so the card changing size (an error below the buttons, a rotation) moves them: that starts the wait again.
    return (
        <Animated.View entering={reduced ? undefined : FadeIn} exiting={FadeOut} onLayout={arm.rearm}>
            <Surface tone="card" radius="lg" padding="lg" border="accent" role="alertdialog" accessibilityLabel={heading} testID="perm-card">
                <Stack gap="md">
                    <View onLayout={(e) => setFixedH((f) => ({ ...f, head: Math.round(e.nativeEvent.layout.height) }))} testID="perm-head">
                        <Row gap="sm" align="start">
                            <Icon icon={ShieldQuestion} size="md" tone="accent" />
                            <Stack flex={1} gap="xs">
                                <Text role="ui" weight="semibold" accessibilityRole="header">
                                    {heading}
                                </Text>
                            </Stack>
                        </Row>
                    </View>
                    {typing ? null : maxHeight === undefined ? (
                        <ScrollBox maxHeight={bodyMax} hint testID="perm-details-scroll">
                            {details()}
                        </ScrollBox>
                    ) : inSheet ? (
                        <View onLayout={(e) => setFixedH((f) => ({ ...f, row: Math.round(e.nativeEvent.layout.height) }))}>
                            <Pressable
                                onPress={() => setSheetOpen(true)}
                                accessibilityRole="button"
                                accessibilityLabel={t('mobileApp.permission.showDetails')}
                                aria-haspopup="dialog"
                                testID="perm-show-details"
                            >
                                <Row gap="xs">
                                    <Text role="label" tone="accent" weight="medium">
                                        {t('mobileApp.permission.showDetails')}
                                    </Text>
                                    <Icon icon={ChevronRight} size="sm" tone="accent" />
                                </Row>
                            </Pressable>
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
                    {error ? (
                        <View onLayout={(e) => setFixedH((f) => ({ ...f, error: Math.round(e.nativeEvent.layout.height) }))}>
                            <Notice tone="danger" message={error} detail={errorDetail ?? undefined} />
                        </View>
                    ) : null}
                </Stack>
            </Surface>
            {inSheet && !typing ? (
                <Sheet
                    open={sheetOpen}
                    onClose={() => setSheetOpen(false)}
                    title={heading}
                    scrollTestID="perm-details-sheet-scroll"
                    footer={<Button label={t('sp.closeShort')} onPress={() => setSheetOpen(false)} testID="perm-details-sheet-close" />}
                >
                    {details(true)}
                </Sheet>
            ) : null}
        </Animated.View>
    );
}
