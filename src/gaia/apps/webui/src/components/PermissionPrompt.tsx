// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ChevronRight, ShieldQuestion } from 'lucide-react';
import {
    useNotificationStore,
    selectSessionPermissionPrompt,
    requiresFreshConsent,
    repeatedAllowCount,
    PATH_ACCESS_TOOL,
    allowButtonKey,
    permissionPromptText,
    alwaysCommandScopeRef,
    alwaysScopeRef,
    alwaysScopeText,
    coversFolder,
    cutNoteKey,
    cutNoteText,
    cutShort,
    type PermissionDecision,
} from '../stores/notificationStore';
import { answerInView, approvalCardHidden, coverOf, enteringAnimations, noticeRead, showAnswer, unseenRunEnds, watchCovers } from '../utils/approvalCover';
import { linesLeftOut } from '../utils/cardLeft';
import { useChatStore } from '../stores/chatStore';
import type { GaiaNotification } from '../types/agent';
import { isEscapeClaimed } from '../hooks/useEscapeToClose';
import { useApprovalArming } from '../hooks/useApprovalArming';
import { useCardFit } from '../hooks/useCardFit';
import { useRunEnds } from '../hooks/useRunEnds';
import { addedByGaia, alwaysBrowserSite, imageNoteText, imageReader } from '../utils/permissionPrompts.core';
import { calendarFacts, UNSEEN_NOTE } from '../utils/calendarApproval.core';
import {
    CalendarApproval, CALENDAR_WRITE_TOOLS, unseen, unseenCode, unseenCommand, unseenStrict, visibleBlankRuns, visibleCode, visibleCommand, visibleStrict, visibleText,
} from './CalendarApproval';
import { cmdReading, decodedPowerShell } from './shownText';
import {
    argRows,
    argsText,
    type ArgRow,
    CODE_TOOLS,
    callCode,
    callCommand,
    COMMAND_SUMMARY_TOOLS,
    EXACT_SUMMARY_TOOLS,
    SKILL_REVIEW_TOOL,
    MAIL_ADDRESS_FIELDS,
    MAIL_FIELDS,
    PROMPT_CODE_PREVIEW_LINES,
    SCOPE_COMMAND_CHARS,
    chatOnlyCommand,
    chatOnlyScope,
    exactCommandRef,
    mailBccOnly,
    mailFieldEmpty,
    mcpCall,
    mcpSummaryArgs,
    summaryIsArgs,
    mcpAlwaysLabel,
    PLAIN_TITLES,
    alwaysSentence,
    BUTTON_NAME_CHARS,
    formatCountdown,
    isChatOnlyGrant,
    isShortRun,
    offeredScope,
    runsByName,
    shortCommand,
    shortPath,
    shortScope,
    shownField,
    shownScript,
    showsWholeScript,
    uncheckedNoteKey,
    mcpCallParts,
    nameLikeArg,
    splitCommandSummary,
    splitMailHeader,
    unlistedToolName,
    unshownArgs,
    recipientArgs,
    summarizeField,
    takesAnyArgs,
    alwaysScopeWith,
    type MailHeader,
} from '../utils/permissionPrompts.core';
import { bracketParts, isolate, pluralKey, stripIsolates, type MessageKey } from '../i18n/registry';
import { useT } from '../i18n/useT';
import { automationArgsPhrase } from '../utils/automationSchedule';
import { MarkedText, markLtr } from './MarkedText';
import { FileLine, IsolatedRuns, LtrValue, PathRuns } from './IsolatedRuns';
import type { RunStyle } from '../utils/bidiRuns.core';
import { ChangePreview, changeUnseen, fileChange } from './PermissionChangePreview';
import { changeArgs } from '../utils/permissionChange.core';
import { PermissionDetails } from './PermissionDetails';
import { FilesApproval, FilesCover, FilesExists, PathList } from './PermissionFiles';
import { askedFiles, askedFilesText, askedFilesUnseen, askedPaths } from '../utils/permissionFiles.core';
import { isForwardedNote, isReachNote, relayedNoteText, riskNoteText, saysAnyCode, shownReachText, splitSummaryNote } from '../utils/riskNote.core';
import { announce } from './LiveAnnouncer';
import { Presence, Swap } from './motion';
import { liftToasts } from './ToastDock';
import './PermissionPrompt.css';

/** Auto's fixed reasons, shown in the user's language; the model's own is shown as written. */
const AUTO_REASONS: Record<string, MessageKey> = {
    always_asked: 'prompt.autoWhy.alwaysAsked',
    too_long: 'prompt.autoWhy.tooLong',
    no_model: 'prompt.autoWhy.noModel',
    check_failed: 'prompt.autoWhy.checkFailed',
    flagged_blank: 'prompt.autoWhy.flagged',
};

/** Nesting past this depth is printed without further indent, so the text stays as long as the payload. */
const ARGS_INDENT_DEPTH = 64;

/**
 * One line of JSON for a nested connector argument, each string marked by its nearest
 * key's rule (list items keep their list's key, as in `argsText`), and each object
 * key marked strict, so a hidden character nested inside cannot reorder the reading
 * of the call unmarked. Built with a stack, not recursion, like `argsText`.
 */
function inlineMarked(value: unknown, key: string): { shown: string; coded: boolean } {
    type Step = { text: string } | { value: unknown; key: string; depth: number };
    const out: string[] = [];
    let coded = false;
    const steps: Step[] = [{ value, key, depth: 0 }];
    while (steps.length) {
        const step = steps.pop()!;
        if ('text' in step) {
            out.push(step.text);
            continue;
        }
        const { value: v, key: k, depth } = step;
        if (typeof v === 'string') {
            if (nameLikeArg(k)) {
                const ruled = shownField(k, v);
                coded = coded || ruled.coded;
                out.push(JSON.stringify(ruled.shown));
            } else {
                coded = coded || unseen(v);
                out.push(JSON.stringify(visibleText(v, true)));
            }
            continue;
        }
        if (v === null || typeof v !== 'object') {
            out.push(JSON.stringify(v) ?? String(v));
            continue;
        }
        if (depth >= ARGS_INDENT_DEPTH) {
            out.push(Array.isArray(v) ? '[…]' : '{…}');
            continue;
        }
        const list = Array.isArray(v);
        const entries: Array<[string, unknown]> = list
            ? (v as unknown[]).map((item) => [k, item])
            : Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined && typeof x !== 'function');
        const next: Step[] = [{ text: list ? '[' : '{' }];
        entries.forEach(([entryKey, x], i) => {
            let keyText = '';
            if (!list) {
                coded = coded || unseenStrict(entryKey);
                keyText = `${JSON.stringify(visibleStrict(entryKey))}:`;
            }
            next.push({ text: `${i ? ',' : ''}${keyText}` });
            next.push({ value: x, key: entryKey, depth: depth + 1 });
        });
        next.push({ text: list ? ']' : '}' });
        for (let i = next.length - 1; i >= 0; i--) steps.push(next[i]);
    }
    return { shown: out.join(''), coded };
}

/**
 * A connector call's line, each argument marked by its own key's rule: a name-like
 * key (a URL, a path, a command) takes the strict rule `shownField` applies on main,
 * so a hidden joiner in a web address shows as its code and warns; ordinary prose
 * keeps its line breaks as written, unflagged. Argument names and the tool name are
 * marked strict too.
 */
function mcpShownDetail(notification: GaiaNotification): { shown: string; coded: boolean } {
    const parts = mcpCallParts(notification);
    let coded = unseenStrict(parts.head);
    const segments = parts.args.map(({ key, value }) => {
        coded = coded || unseenStrict(key);
        const shownKey = visibleStrict(key);
        if (typeof value !== 'string') {
            const marked = inlineMarked(value, key);
            coded = coded || marked.coded;
            return `${shownKey}: ${marked.shown}`;
        }
        if (nameLikeArg(key)) {
            const ruled = shownField(key, value);
            coded = coded || ruled.coded;
            return `${shownKey}: ${ruled.shown}`;
        }
        coded = coded || unseen(value);
        return `${shownKey}: ${visibleText(value, true)}`;
    });
    return { shown: [visibleStrict(parts.head), ...segments].filter(Boolean).join(' · '), coded };
}
/** Automation write tools whose cadence, days, and action must stay visible instead of collapsing to `args.name`. */
const AUTOMATION_WRITE_TOOLS = new Set(['create_automation', 'edit_automation']);

const AUTOMATION_FACT_KEYS = ['ref', 'name', 'every', 'at', 'days', 'quiet', 'check', 'say', 'prompt'] as const;

function hasAutomationFacts(args: Record<string, unknown>): boolean {
    return args.alert === true
        || AUTOMATION_FACT_KEYS.some((k) => typeof args[k] === 'string' && (args[k] as string).trim() !== '');
}

function AutomationFacts({ tool, args }: { tool: string; args: Record<string, unknown> }) {
    const t = useT();
    const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');
    const rows: Array<[string, ReactNode]> = [];
    const pushText = (labelKey: MessageKey, raw: string, dir: 'auto' | 'ltr' = 'auto', multiline = false) => {
        if (!raw) return;
        rows.push([t(labelKey), dir === 'ltr' ? <LtrValue text={visibleStrict(raw)} /> : <bdi dir={dir}>{visibleCode(raw, multiline)}</bdi>]);
    };

    if (tool === 'edit_automation') {
        pushText('permission.automation.target', str('ref'));
        pushText('permission.automation.newName', str('name'));
    } else {
        pushText('permission.automation.name', str('name'));
    }
    // One phrase for the schedule; any part it can't read stays as sent, so the card never says less.
    const schedule = automationArgsPhrase({ every: str('every'), at: str('at'), days: str('days') }, t);
    if (schedule) {
        rows.push([t('permission.automation.when'), <bdi>{schedule}</bdi>]);
    } else {
        pushText('permission.automation.every', str('every'), 'ltr');
        pushText('permission.automation.when', str('at'));
        pushText('permission.automation.days', str('days'));
    }
    pushText('permission.automation.quiet', str('quiet'), 'ltr');
    if (args.alert === true) {
        rows.push([t('permission.automation.mode'), t('permission.automation.alertOnly')]);
    }
    const check = str('check');
    if (check) {
        rows.push([t('permission.automation.check'), <code key={check} dir="ltr" data-run-ends={isShortRun(check) ? 'check' : undefined}><IsolatedRuns text={visibleCommand(check)} /></code>]);
    }
    pushText('permission.automation.say', str('say'), 'auto', true);
    pushText('permission.automation.prompt', str('prompt'), 'auto', true);

    if (rows.length === 0) return null;
    return (
        <dl className="perm-card-facts" data-testid="perm-automation">
            {rows.map(([label, value]) => (
                <Fragment key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                </Fragment>
            ))}
        </dl>
    );
}

function MailFacts({ header }: { header: MailHeader }) {
    const t = useT();
    const key = new Map(MAIL_FIELDS);
    const bccOnly = mailBccOnly(header);
    return (
        <dl className="perm-card-facts perm-mail-header" data-testid="perm-mail-header">
            {header.fields.map(([label, value], i) => {
                const none = mailFieldEmpty(label, value);
                return (
                    <Fragment key={i}>
                        <dt>{t(key.get(label)!)}</dt>
                        <dd className={[label === 'From' ? 'perm-mail-from' : '', none ? 'perm-mail-none' : '', label === 'Bcc' && bccOnly ? 'perm-mail-bcc-only' : ''].filter(Boolean).join(' ') || undefined}>
                            {none ? t('prompt.email.none') : MAIL_ADDRESS_FIELDS.has(label) ? <LtrValue text={value} /> : <bdi dir="auto">{value}</bdi>}
                        </dd>
                    </Fragment>
                );
            })}
        </dl>
    );
}

type Part =
    | 'cutLine' | 'rerunLine' | 'autoLine' | 'commandBlock' | 'imageBlock' | 'realLine'
    | 'placeLines' | 'riskLine' | 'codeBlock' | 'codeRisk' | 'bodyBlock' | 'hiddenLine' | 'relayedLines' | 'relayedRisk' | 'factBlock'
    | 'consentLine' | 'fileBlock' | 'argsBox' | 'existsNote' | 'fromRow' | 'readsAs';

/** GAIA's From row, warnings, then what is approved, then the rest. */
const PART_ORDER: readonly Part[] = [
    'fromRow',
    // GAIA's own notes before the text a call or Auto supplies, which can be long.
    'cutLine', 'realLine', 'riskLine', 'codeRisk', 'hiddenLine', 'relayedRisk', 'existsNote', 'rerunLine', 'autoLine',
    'placeLines',
    'readsAs', 'imageBlock', 'commandBlock', 'codeBlock', 'bodyBlock', 'factBlock', 'fileBlock', 'argsBox',
    'relayedLines', 'consentLine',
];

/** On a card for a script or Python, these stand together just above the answers instead. */
const NOTICES: readonly Part[] = ['cutLine', 'riskLine', 'codeRisk', 'hiddenLine', 'relayedRisk'];

/** Each line as its own left-to-right island: an isolate ends at a line break. */
const isolateLines = (text: string) => text.replace(/[^\r\n]+/g, (line) => isolate(line, 'ltr'));

/** A marked line as a screen reader says it: in the UI's language, with no mark or isolate. */
const spokenText = (text: string) => stripIsolates(bracketParts(text)[0]).replace(/[\ue000\ue001]/g, '').trim();

/** A line that a tick rewords, with room kept for its `other` words, so the tick moves nothing. */
function SteadyText({ text, other, piece }: { text: string; other?: string; piece?: (piece: string) => ReactNode }) {
    if (!other || other === text) return <MarkedText text={text} piece={piece} />;
    return (
        <span className="perm-steady">
            <span><MarkedText text={text} piece={piece} /></span>
            <span className="perm-steady-room" aria-hidden="true"><MarkedText text={other} piece={piece} /></span>
        </span>
    );
}

/** The connector's tool and who runs it, always on the card: the tool exactly as the server names it. */
function ConnectorRows({ call, part }: { call: { server: string; tool: string }; part?: 'tool' | 'from' }) {
    const t = useT();
    const tool = part !== 'from' && call.tool;
    if (part === 'tool' && !tool) return null;
    return (
        <dl className={`perm-card-facts perm-card-tool-rows${part ? ' perm-card-tool' : ''}`} data-testid={part === 'from' ? 'perm-from-rows' : 'perm-tool-rows'}>
            {tool && (
                <>
                    <dt>{t('prompt.row.tool')}</dt>
                    <dd><code dir="ltr" data-testid="perm-row-tool"><IsolatedRuns text={visibleStrict(tool)} /></code></dd>
                </>
            )}
            {part !== 'tool' && (
                <>
                    <dt>{t('prompt.row.from')}</dt>
                    <dd><bdi dir="auto" data-testid="perm-row-from">{visibleStrict(call.server)}</bdi></dd>
                </>
            )}
        </dl>
    );
}

/** A tool with no sentence of its own: its name as sent, so the person sees what is asked. */
function UnknownToolRow({ name }: { name: string }) {
    const t = useT();
    return (
        <dl className="perm-card-facts perm-card-tool" data-testid="perm-tool-rows">
            <dt>{t('prompt.row.tool')}</dt>
            <dd><code dir="ltr" data-testid="perm-row-tool"><IsolatedRuns text={visibleStrict(name)} /></code></dd>
        </dl>
    );
}

/** A value longer than this gets a box that scrolls and counts, so it doesn't push the others off the card. */
const LONG_VALUE_CHARS = 500;

/** A name longer than this stands above its value rather than beside it. */
const LONG_NAME_CHARS = 32;

const longName = (key: string) => (key.length > LONG_NAME_CHARS ? 'is-long' : undefined);

/** Arguments one to a row, whole: a value sits beside its name, so no text in one reads as another. */
function ArgRows({ rows, cut }: { rows: ArgRow[]; cut: boolean }) {
    if (!rows.length) return null;
    return (
        <dl className="perm-card-facts perm-card-listed" data-testid="perm-other-args">
            {rows.map(({ key, text }) => (
                <Fragment key={key}>
                    <dt className={longName(key)}><LtrValue text={key} /></dt>
                    <dd className={longName(key)}>{text.includes('\n') || text.length > LONG_VALUE_CHARS ? <RunnableText text={text} runs={runsByName(key)} cut={cut} /> : <code key={text} dir="ltr" data-run-ends={runsByName(key) && !cut ? `arg-${key}` : undefined}><IsolatedRuns text={text} /></code>}</dd>
                </Fragment>
            ))}
        </dl>
    );
}

/** What the call hands its tool, apart from the card's own rows. */
function ArgsBox({ children }: { children: ReactNode }) {
    const t = useT();
    const id = useId();
    return (
        <div className="perm-card-box" role="group" aria-labelledby={id} data-testid="perm-args-box">
            <p id={id} className="perm-card-box-title"><MarkedText text={t('prompt.args.heading')} /></p>
            {children}
        </div>
    );
}

/** Whether "Always allow" keeps the grant for every chat; the person's last choice, unticked at first. */
const EVERYWHERE_KEY = 'gaia:always-allow-everywhere';

function readEverywhere(): boolean {
    try {
        return localStorage.getItem(EVERYWHERE_KEY) === '1';
    } catch (err) {
        console.warn('[permissions] could not read the "every chat" choice; it starts unticked', err);
        return false;
    }
}

function saveEverywhere(on: boolean): void {
    try {
        if (on) localStorage.setItem(EVERYWHERE_KEY, '1');
        else localStorage.removeItem(EVERYWHERE_KEY);
    } catch (err) {
        console.warn('[permissions] could not save the "every chat" choice; the next prompt starts unticked', err);
    }
}

/** Lines of code a prompt shows before "Show all". */
export const CODE_PREVIEW_LINES = PROMPT_CODE_PREVIEW_LINES;

export { formatCountdown, shortScope, shownScript, splitCommandSummary, splitMailHeader, type MailHeader };

/** Long text, collapsed past `previewLines` lines (the code a gated call runs, a tool's output). */
export function CodeBlock({ code, previewLines = CODE_PREVIEW_LINES, testId = 'perm-code', exact = false, isolateRuns = false, lineStyle = 'code' }: {
    code: string;
    previewLines?: number;
    testId?: string;
    /** Keep every blank line; only the final line break is dropped. */
    exact?: boolean;
    /** Wrap RTL runs in their own `<bdi>`; approval previews only, not tool output. */
    isolateRuns?: boolean;
    /** With `isolateRuns`: a prose file's lines each run their own way (`fileRunStyle`). */
    lineStyle?: RunStyle;
}) {
    const t = useT();
    const [expanded, setExpanded] = useState(false);
    const lines = (exact ? code.replace(/\n$/, '') : code.replace(/^\n+|\n+$/g, '')).split('\n');
    const long = lines.length > previewLines;
    const shown = (long && !expanded ? lines.slice(0, previewLines) : lines).join('\n');
    return (
        <>
            <pre dir="ltr" className={`perm-card-pre perm-card-code${expanded ? ' is-expanded' : ''}`} data-testid={testId} {...(long && !expanded ? linesLeftOut(lines, previewLines) : {})}>{isolateRuns ? shown.split('\n').map((line, i) => (
                <Fragment key={i}>{i > 0 && '\n'}<FileLine text={line} style={lineStyle} /></Fragment>
            )) : shown}</pre>
            {long && (
                <button
                    type="button"
                    className="perm-card-args-toggle"
                    onClick={() => setExpanded((v) => !v)}
                    aria-expanded={expanded}
                >
                    {expanded ? t('prompt.showLess') : t('prompt.showAllLines', { n: lines.length })}
                </button>
            )}
        </>
    );
}

/** True while the card's own line counts what is left, so a box's count steps back without giving up its room. */
const CountedByCard = createContext(false);

/** The `data-run-ends` of each box whose last line has to be scrolled to, where the card has no line of its own to say so. */
const EndsToSee = createContext('');
/** Those of them that are above what shows. */
const EndsAbove = createContext('');

/**
 * What a call runs, never collapsed: every line in a box that scrolls, each real line
 * marked so a wrapped one can't pass for a new one, and a count of the lines still below.
 */
export function RunnableText({ text, testId, className = '', runs = true, cut = false }: {
    text: string;
    /** Something runs it, so a short one is seen to its end before an allow. */
    runs?: boolean;
    testId?: string;
    className?: string;
    /** The PC cut this text: its last line may be the PC's own note of how much, not part of the call. */
    cut?: boolean;
}) {
    const t = useT();
    const boxRef = useRef<HTMLPreElement>(null);
    const [below, setBelow] = useState(0);
    const counted = useContext(CountedByCard);
    const id = useId();
    const ends = runs && !cut && isShortRun(text);
    const waits = useContext(EndsToSee).split(' ').includes(id);
    const isAbove = useContext(EndsAbove).split(' ').includes(id) && waits;
    const lines = text.replace(/^\n+|\n+$/g, '').split('\n');
    const cutMark = cut ? CUT_MARK.exec(lines[lines.length - 1]) : null;
    useEffect(() => {
        const box = boxRef.current;
        if (!box) return;
        const count = () => {
            const bottom = box.scrollTop + box.clientHeight;
            let n = 0;
            // A long line counts as the lines it wraps to; unknown before layout, and then one.
            const height = parseFloat(getComputedStyle(box).lineHeight) || Infinity;
            if (box.scrollHeight - box.clientHeight > 1) {
                for (const line of box.children) {
                    const el = line as HTMLElement;
                    const hidden = el.offsetTop + el.offsetHeight - bottom;
                    if (hidden > 1) n += Math.max(1, Math.round(Math.min(hidden, el.offsetHeight) / height));
                }
            }
            setBelow(n);
        };
        count();
        box.addEventListener('scroll', count, { passive: true });
        const resized = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(count) : null;
        resized?.observe(box);
        return () => {
            box.removeEventListener('scroll', count);
            resized?.disconnect();
        };
    }, [text]);
    return (
        <>
            {/* Keyed, so that a new text is seen to its end anew. */}
            <pre key={text} ref={boxRef} data-run-ends={ends ? id : undefined} dir="ltr" className={`perm-card-pre perm-card-run${className ? ` ${className}` : ''}${below ? ' has-more' : ''}`} data-testid={testId}>
                {lines.map((line, i) => {
                    const mark = i === lines.length - 1 ? cutMark : null;
                    const own = mark ? line.slice(0, mark.index) : line;
                    return (
                        <span key={i} className={`perm-run-line${mark && !own ? ' is-cut-mark' : ''}`}>
                            <IsolatedRuns text={own} />
                            {mark && <span className="perm-run-cut" data-testid="perm-cut-mark">{mark[0]}</span>}
                            {i < lines.length - 1 ? '\n' : ''}
                        </span>
                    );
                })}
            </pre>
            <Presence show={below > 0 || isAbove} kind="height">
                <div className={`perm-card-detail perm-card-below${waits ? ' is-needed' : ''}${counted ? ' is-counted' : ''}`} aria-hidden={counted || undefined} data-testid="perm-lines-below">
                    <Swap keyed={isAbove ? 'up' : waits}>{isAbove ? t('mobileApp.approval.scrollUp') : below > 0 ? (waits ? t('mobileApp.approval.scrollDown') : t.plural('prompt.linesBelow', below, { n: below })) : ''}</Swap>
                </div>
            </Presence>
        </>
    );
}

/** The PC's note where it cut a value short (``bounded_prompt_args`` in sse_translation.py). */
const CUT_MARK = /…\s?\[\+[\d,]+ more characters not shown\]$/;

/** Whether a value is short enough to stand among the names, ahead of the long ones. */
const isShortValue = (text: string) => !text.includes('\n') && text.length <= LONG_VALUE_CHARS;

/** Arguments that run something but have no place of their own on the card. */
const RUN_ONLY_ARGS = ['command', 'cmd', 'argv', 'script', 'check'] as const;

/**
 * The permission question for this chat, inline above the composer: allow once,
 * always allow (in this chat, or in every chat when "Keep for every chat" is
 * ticked; a connector's tool stays this chat's), or deny.
 *
 * Enter never answers it: focus moves to the card, not a button, so a keystroke
 * meant for the composer can't approve. Esc denies; Tab reaches the buttons.
 * A mouse or touch click counts only once the card has been still for APPROVAL_ARM_MS,
 * since it appears where the transcript was; a keyboard or screen reader click counts at once.
 */
export function PermissionPrompt({ sessionId }: { sessionId: string }) {
    const selector = useMemo(() => selectSessionPermissionPrompt(sessionId), [sessionId]);
    const prompt = useNotificationStore(selector);
    return (
        <Presence show={!!prompt} className="perm-slot">
            {prompt ? <PromptCard key={prompt.id} notification={prompt} /> : null}
        </Presence>
    );
}

function PromptCard({ notification }: { notification: GaiaNotification }) {
    const t = useT();
    const autoKey = notification.autoReasonCode ? AUTO_REASONS[notification.autoReasonCode] : undefined;
    const autoReason = autoKey
        ? t(autoKey, { detail: notification.autoReasonDetail ?? '' })
        : notification.autoReason;
    const respond = useNotificationStore((s) => s.respondToPermission);
    // Where the command runs; until the backend has said, this device, which the desktop app shares with it.
    const onWindows = useChatStore((s) => (s.systemStatus?.host_os
        ? s.systemStatus.host_os === 'windows'
        : /Win/i.test(navigator.platform)));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showArgs, setShowArgs] = useState(false);
    const [showMore, setShowMore] = useState(false);
    const hasTimeout = notification.timeoutSeconds != null && notification.timeoutSeconds > 0;
    // A deadline, not a tick count: background tabs throttle timers, and the
    // backend denies at its own deadline regardless of how often we ticked.
    // A prompt replayed after a reload keeps the deadline it was asked with.
    const deadline = useRef(hasTimeout ? notification.expiresAt ?? Date.now() + notification.timeoutSeconds! * 1000 : null);
    const [remaining, setRemaining] = useState<number | null>(
        deadline.current === null ? null : Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000)),
    );
    const cardRef = useRef<HTMLElement>(null);
    // Ahead of the arming, whose observers must be the last word on a move.
    const { more, begun, left, small, short, scrolls, allowSeen, refit } = useCardFit(cardRef);
    // Allow then scrolls with the body, above a Deny that stays.
    const squeezed = short || scrolls;
    const { waiting, above, look } = useRunEnds(cardRef);
    // To the first part Allow waits for: a jump can have left it above.
    const wayKey = waiting && above.split(' ').includes(waiting.split(' ')[0]) ? 'mobileApp.approval.scrollUp' : 'mobileApp.approval.scrollDown';
    // Once an allow's press has scrolled to what it needed, the next one waits as after any scroll.
    const scrolledTo = useRef(false);
    // Whether the card has ever had more than its room: its countdown then stays at the body's top, not under the buttons.
    const [crowded, setCrowded] = useState(false);
    const actionsRef = useRef<HTMLDivElement>(null);
    // An answer that scrolls with the card can slide under the pointer while the rows below stay still,
    // so it waits on its own, from the last scroll or change of what it scrolls with.
    // Declared first, so the buttons' own observer is the one made last.
    const scrollWait = useApprovalArming<PermissionDecision>(
        () => cardRef.current?.querySelector('.perm-card-text'),
        () => [cardRef.current?.querySelector('.perm-card-head'), cardRef.current?.querySelector('.perm-card-text')],
    );
    const rescrolled = scrollWait.rearm;
    useEffect(() => {
        const card = cardRef.current;
        if (!card) return;
        const again = () => {
            noticeRead(card);
            rescrolled();
        };
        card.addEventListener('scroll', again, { capture: true, passive: true });
        return () => card.removeEventListener('scroll', again, { capture: true });
    }, [rescrolled]);
    // An early tap: the button pressed and the "read first" line stay until the card arms. The tap itself is never kept.
    const { armed, rearm, early: earlyMoved, waitShown: waitMoved, accepts } = useApprovalArming<PermissionDecision>(
        // The lasting choice too, where it is pinned above the answers.
        () => [actionsRef.current ?? cardRef.current, cardRef.current?.querySelector('.perm-card-option .perm-btn')],
        // The composer pins the card from below, so the card or anything in its column (the composer, a notice, a
        // queued message) changing size can move the buttons. A fade keeps the card's place; its wrapper is not the column.
        () => {
            const card = cardRef.current;
            const above = card?.parentElement;
            // The body too: a caption closing above the buttons resizes it.
            return [card, above?.classList.contains('presence') ? above.parentElement : above, card?.querySelector('.perm-card-head'), card?.querySelector('.perm-card-actions')];
        },
    );
    // Something over the card went away, and the press meant for it may not be over: Allow waits for a key as for a click.
    const justUncovered = useRef(false);
    useEffect(() => { if (armed) justUncovered.current = false; }, [armed]);
    const early = earlyMoved ?? scrollWait.early;
    const waitShown = waitMoved || scrollWait.waitShown;
    // The PC cut part of the call to send it: what shows isn't all of it, so it can only be denied.
    const cut = cutShort(notification);
    // What an allow waits for, said after its name.
    const allowWaits = !cut && (!!waiting || !allowSeen);
    const waitsId = useId();
    const waitsFor = allowWaits ? waitsId : undefined;
    const cutNote = cutNoteKey(notification);
    const freshConsent = requiresFreshConsent(notification.tool);
    const scope = cut ? undefined : offeredScope(notification);
    // Opens a folder outside the chat's own, so it ends with the chat: "Keep for every chat" isn't offered on it.
    const chatOnly = chatOnlyScope(scope);
    // The same for a connector's tool, whose next call can do something else: no lasting answer but this chat's.
    const chatOnlyAnswer = isChatOnlyGrant(notification);
    const changesFolder = notification.changesScope && alwaysScopeRef({ ...notification, alwaysScope: visibleStrict(notification.changesScope) }, markLtr);
    // Shell scopes are already the command itself, so only file and skill grants carry a label.
    // It names a file or skill the model chose, so its hidden characters show as codes.
    const markedScope = notification.alwaysScope && visibleStrict(notification.alwaysScope);
    const markedNotice = { ...notification, alwaysScope: markedScope };
    const scopeText = alwaysScopeText(markedNotice, t)
        ?? visibleStrict(notification.alwaysLabel ?? scope ?? '');
    // Tooltips are plain text, so each inserted path or command carries its own left-to-right isolate.
    const scopeTitle = alwaysScopeWith(markedNotice, (key, params) => t.bare(key, params), isolateLines)
        ?? isolateLines(visibleStrict(notification.alwaysLabel ?? scope ?? ''));
    // A multi-line grant that isn't the command shown is spelled out, its line breaks as "↵".
    const buttonScope = notification.alwaysScope && /^(?:bash_execute|wait_for_condition):(?:exact|cmd|chat):/.test(notification.alwaysScope)
        ? visibleStrict(notification.alwaysScope.replace(/\r?\n/g, ' ↵ '))
        : markedScope;
    const thisCommand = exactCommandRef(notification);
    const shellScope = /^bash_execute:(?:exact|cmd):/.test(notification.alwaysScope ?? '');
    const wholeFolder = coversFolder(notification);
    const grantName = (v: string) => markLtr(shellScope ? shortCommand(v) : wholeFolder ? v : shortPath(v));
    const alwaysButtonScope = thisCommand
        ?? alwaysCommandScopeRef(buttonScope, (cmd) => markLtr(shortCommand(cmd)))
        ?? alwaysScopeRef(markedNotice, grantName)
        // A command grant is the command: no path in it is shortened.
        ?? mcpAlwaysLabel(notification, undefined, t, markLtr)
        ?? markLtr(COMMAND_SUMMARY_TOOLS.has(notification.tool ?? '') ? shortCommand(scopeText) : shortScope(scopeText));
    const alwaysHintScope = thisCommand
        ?? alwaysCommandScopeRef(markedScope, markLtr)
        ?? alwaysScopeRef(markedNotice, markLtr)
        ?? markLtr(scopeText);
    // A site in GAIA Browser has its own whole sentences; the site stays left to right.
    const browserSite = alwaysBrowserSite(notification);
    const site = browserSite ? markLtr(visibleStrict(browserSite)) : '';
    const repeats = useNotificationStore((s) => repeatedAllowCount(s.notifications, notification));
    const suggestAlways = !!scope && repeats > 0;
    const codeOnly = chatOnlyCommand(scope);
    const [everywhereOn, setEverywhere] = useState(readEverywhere);
    // The backend refuses "every chat" for a prompt it can't name, so one without an id isn't offered it.
    // A command that reaches more than its own text keeps its answer in this chat too.
    const offerEverywhere = !!scope && !!notification.confirmId && !codeOnly;
    const offerChanges = !!scope && !!changesFolder;
    const everywhere = everywhereOn && offerEverywhere;
    const alwaysSentenceIn = (every: boolean) => t.compose((say) => alwaysSentence(
        { ...notification, alwaysScope: buttonScope },
        every,
        thisCommand,
        grantName,
        say,
        !wholeFolder,
    ) ?? '') || null;
    const alwaysSentenceText = alwaysSentenceIn(everywhere);
    const alwaysFullText = t.compose((say) => alwaysSentence(
        { ...notification, alwaysScope: buttonScope },
        everywhere,
        thisCommand,
        grantName,
        say,
        false,
    ) ?? '');
    const alwaysAria = alwaysSentenceText && alwaysSentenceText !== alwaysFullText
        ? spokenText(alwaysFullText)
        : undefined;
    const onEverywhere = (on: boolean) => {
        setEverywhere(on);
        saveEverywhere(on);
        // It rewords the lasting answers, and the next press may have been meant for the box.
        rearm(true);
        rescrolled(true);
    };
    const automation = AUTOMATION_WRITE_TOOLS.has(notification.tool ?? '');
    const args = notification.toolArgs ?? {};
    const hasArgs = Object.keys(args).length > 0;
    const showAutomationFacts = automation && hasAutomationFacts(args);
    const asked = askedFiles(notification);
    const paths = notification.tool === PATH_ACCESS_TOOL ? askedPaths(args) : [];
    const anyArgs = takesAnyArgs(notification);
    // An email is approved as it will be sent, so all of it shows, uncollapsed.
    // Over the sidecar relay it arrives as the summary.
    // A skill review binds consent to both sections in the native summary.
    const skillReview = notification.tool === SKILL_REVIEW_TOOL;
    const exactText = skillReview ? notification.summary ?? '' : typeof args._exact_text === 'string'
        ? args._exact_text
        : EXACT_SUMMARY_TOOLS.has(notification.tool ?? '') ? notification.summary ?? '' : '';
    // Only a tool GAIA knows has a main argument; any other's are all listed by name.
    const field = automation || asked || (anyArgs && !exactText) ? { key: '', text: '' } : summarizeField(notification);
    const detail = field.text;
    // A call GAIA's own checks don't cover is approved on its exact text, once:
    // show that text unwrapped, the folder it runs in, and its risk note.
    // Hidden characters are marked before translation adds its own bidi isolates; a forwarding note's two addresses stay LTR.
    // A files card says its own note in the user's language.
    const rawNote = typeof args._risk_note === 'string' && !asked ? args._risk_note : '';
    const forwarded = isForwardedNote(rawNote);
    // A calendar's own note on hidden characters gives way to the card's one notice.
    const uncheckedAllow = uncheckedNoteKey(notification);
    const riskNote = !rawNote || rawNote === UNSEEN_NOTE || cut || (uncheckedAllow && saysAnyCode(rawNote)) ? ''
        : forwarded ? riskNoteText(rawNote, t, (s) => markLtr(visibleStrict(s)))
        : (showsWholeScript(shownScript(notification.tool, args)) && shownReachText(rawNote, t)) || riskNoteText(visibleCode(rawNote, true), t);
    const reachNote = !!uncheckedAllow && isReachNote(rawNote);
    // A note GAIA can't put in the user's words is the backend's own, and may quote what runs.
    const rawRiskNote = !!riskNote && !forwarded && riskNote === visibleCode(rawNote, true);
    const reader = imageReader(notification);
    const imageNote = riskNote ? imageNoteText(reader, t, (s) => markLtr(visibleStrict(s))) : null;
    const imageQuestion = reader && typeof args.question === 'string' && args.question.trim() ? args.question : '';
    // A web read runs in no folder, so its card names none. A tool GAIA doesn't know has its folder listed with what it is sent.
    const folder = notification.tool !== 'fetch_page' && !(anyArgs && !exactText && !asked) && typeof args.working_directory === 'string' ? args.working_directory : '';
    // Code is approved as written, so all of it is one click away, never only a summary.
    // A file is approved on its content too: the path alone does not say what runs.
    const script = shownScript(notification.tool, args);
    const code = callCode(notification) || (script?.text?.trim() ? script.text : '');
    // GAIA screens a script's text but can't see what it does when it runs.
    const codeNote = (code || CODE_TOOLS.has(notification.tool ?? '')) && !riskNote && !cut && !uncheckedAllow ? t('prompt.codeRisk') : '';
    // The script is on the card already; the raw arguments don't repeat it. On a
    // connector call GAIA's own risk note is spoken as the note above, never listed.
    const detailArgs = Object.fromEntries(Object.entries(args).filter(([key]) => (key !== '_risk_note' || (field.key !== '_mcp_args' && !mcpCall(notification))) && (!script || key !== '_script')));
    const relayed = !hasArgs && COMMAND_SUMMARY_TOOLS.has(notification.tool ?? '')
        ? splitCommandSummary(notification.summary ?? '')
        : null;
    const mail = exactText && !skillReview ? splitMailHeader(exactText) : null;
    const connector = mcpCall(notification);
    const summaryText = connector ? mcpSummaryArgs(notification) : notification.summary ?? '';
    // Neither a title of its own nor a connector's: the card says so and names the tool.
    const unlisted = unlistedToolName(notification);
    // Characters that don't show are shown as [U+XXXX]: the card is approved as it reads.
    const { heading, question } = permissionPromptText(notification, t, (s) => markLtr(visibleStrict(s)));
    // A re-run of a call the user declined (#9855): the backend says what was
    // declined and what is asked now, so it replaces the generic question.
    const rerunQuestion = (notification.rerunQuestion ?? '').trim();
    const { shown: shownDetail, coded: detailCoded } = field.key === '_mcp_args' ? mcpShownDetail(notification) : shownField(field.key, detail);
    // A command runs: it gets the box that never collapses or runs off the side.
    const runsDetail = /^(command|cmd|argv)$/.test(field.key);
    // What runs and would otherwise sit only under Details: shown in the body, before Allow.
    const runOnly: Array<[string, string]> = RUN_ONLY_ARGS
        .filter((key) => (anyArgs || (key === 'check' && automation)) && key !== field.key && !(key === 'check' && showAutomationFacts) && !(key === 'script' && script))
        .flatMap((key): Array<[string, string]> => {
            const value = args[key];
            if (typeof value === 'string' && value.trim()) return [[key, value]];
            // One quoted element a line: ["rm", "-rf /x"] must not read as ["rm", "-rf", "/x"].
            if (Array.isArray(value) && value.length && value.every((v) => typeof v === 'string')) return [[key, value.map((v) => JSON.stringify(v)).join('\n')]];
            return [];
        });
    const command = callCommand(notification) || (relayed?.command ?? '');
    // What the command runs when its own text hides it: base64 PowerShell, cmd's ^ escapes.
    const decoded = command ? decodedPowerShell(command) : '';
    const reading = onWindows && command.includes('^') ? cmdReading(command) : '';
    const automationHidden = showAutomationFacts && (
        [args.name, args.ref, args.say, args.prompt, args.days, args.at].some(unseenCode)
        || [args.every, args.quiet].some(unseenStrict)
        || unseenCommand(args.check)
    );
    const calendar = CALENDAR_WRITE_TOOLS.has(notification.tool ?? '');
    // Who approving it sends to; the email and calendar cards already list them in full.
    const recipients = exactText || calendar ? [] : recipientArgs(args).filter(([key]) => key !== field.key);
    const change = asked ? null : fileChange(notification.tool, args);
    const added = addedByGaia(notification);
    const addedSite = field.key === '_site' ? '' : added.site;
    const shownKeys = new Set([
        field.key,
        ...(notification.tool === 'download_file' && field.key === 'path' ? ['url'] : []),
        ...added.keys,
        '_risk_note',
        ...(typeof args._exact_text === 'string' ? ['_exact_text'] : []),
        ...(script ? ['_script'] : []),
        ...(callCode(notification) ? ['code'] : []),
        ...(imageQuestion ? ['question'] : []),
        ...(folder || notification.tool === 'fetch_page' ? ['working_directory'] : []),
        ...(change ? changeArgs(change, args) : []),
        ...(showAutomationFacts ? [...AUTOMATION_FACT_KEYS, 'alert'] : []),
        ...(notification.tool === PATH_ACCESS_TOOL ? ['kind', 'removed', ...(paths.length ? ['paths'] : [])] : []),
        ...runOnly.map(([key]) => key),
        ...recipients.map(([key]) => key),
    ]);
    const others = asked || exactText || calendar ? null : unshownArgs(notification, shownKeys);
    const otherRows = others ? argRows(others) : [];
    // The summary is what the card shows when it has nothing more of the call.
    const summaryOnly = !(anyArgs && hasArgs) && !detail && !asked && !paths.length && !code && !exactText && !calendar && !showAutomationFacts && !!summaryText && !relayed;
    // A connector's relayed summary is its arguments in one line.
    const summaryBoxed = summaryOnly && summaryIsArgs(notification);
    const summaryParts = splitSummaryNote(summaryText, t, cut);
    const oddBlanks = (text: string) => visibleBlankRuns(text) !== text;
    const hidden = detailCoded || automationHidden || runOnly.some(([, value]) => unseenCommand(value) || oddBlanks(value)) || [command, decoded].some(unseenCommand)
        || [code, relayed?.extras, relayed?.note, rerunQuestion, !forwarded && rawNote, summaryOnly && summaryText].some(unseenCode)
        || (hasArgs && !exactText && unseenCode(argsText(detailArgs)))
        || otherRows.some(({ coded }) => coded)
        || [args.path, args.file_path, folder, added.realPath, addedSite, relayed?.folder].some(unseenStrict) || recipients.some(([, value]) => unseenStrict(value) || oddBlanks(value))
        || (anyArgs && oddBlanks(code)) || (summaryBoxed && oddBlanks(summaryText));
    // One notice a card: a file card's text is saved as written, anything else is shown as it will run.
    const writesFile = !!asked || !!change;
    const anyHidden = hidden || rawNote === UNSEEN_NOTE || changeUnseen(notification.tool, args)
        || (!!asked && (askedFilesUnseen(asked) || asked.files.some((file) => unseenStrict(file.path))))
        || (calendar && hasArgs && !!calendarFacts(notification.tool!, args, t).unseenNote);


    // Take focus from the composer so its Enter can't land on a button here.
    useEffect(() => { cardRef.current?.focus({ preventScroll: true }); }, []);

    // A click on Allow while the card can't be seen is refused, and says why until it can.
    const [covered, setCovered] = useState<ReturnType<typeof approvalCardHidden>>(null);
    useEffect(() => {
        if (!covered) return;
        let frame = 0;
        const again = () => {
            cancelAnimationFrame(frame);
            // Once the card has been laid out at the new size.
            frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { if (cardRef.current) setCovered(approvalCardHidden(cardRef.current)); }); });
        };
        window.addEventListener('resize', again);
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(again);
        if (cardRef.current) sized?.observe(cardRef.current);
        return () => { window.removeEventListener('resize', again); sized?.disconnect(); cancelAnimationFrame(frame); };
    }, [covered]);
    useEffect(() => {
        const card = cardRef.current;
        if (!card) return;
        return watchCovers(card, () => {
            justUncovered.current = true;
            rearm(true);
            rescrolled(true);
            setCovered((was) => was && approvalCardHidden(card));
            look();
        });
    }, [rearm, rescrolled, look]);

    // The backend denies on its own when the wait runs out; this only shows it.
    useEffect(() => {
        if (deadline.current === null) return;
        const t = setInterval(() => {
            const left = Math.max(0, Math.ceil((deadline.current! - Date.now()) / 1000));
            setRemaining(left);
            if (left === 0) clearInterval(t);
        }, 1000);
        return () => clearInterval(t);
    }, []);

    const answer = useCallback(async (decision: PermissionDecision) => {
        setBusy(true);
        setError(null);
        try {
            await respond(notification.id, decision);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    }, [notification.id, respond]);

    // Esc denies, unless something that can be closed lies over the card. Enter is deliberately unbound — only a focused button approves.
    // Capture phase, so this runs before ChatView's Escape-stops-the-reply.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || isEscapeClaimed(e)) return;
            if (remaining !== null && remaining <= 0) return;
            if (cardRef.current?.closest('[aria-hidden="true"]')) return;
            // Claimed even mid-answer: a second Esc would otherwise stop the whole reply.
            e.preventDefault();
            // A held key answers nothing: its first press may have closed what lay over the card.
            if (busy || e.repeat) return;
            const card = cardRef.current;
            const over = card && approvalCardHidden(card);
            if (card && (over === 'covered' || over === 'menu')) {
                setCovered(coverOf(card) === 'leaving' ? null : over);
                return;
            }
            void answer('deny');
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [answer, busy, remaining]);

    // `detail` is 0 for a click from the keyboard or a screen reader, which is aimed by focus, not by position.
    const clicked = (decision: PermissionDecision) => (e: ReactMouseEvent) => {
        // An allow counts only on a card the person can see, by mouse or by keyboard.
        const hiddenBy = decision !== 'deny' && cardRef.current ? approvalCardHidden(cardRef.current) : null;
        const leaving = !!hiddenBy && coverOf(cardRef.current!) === 'leaving';
        setCovered(leaving ? null : hiddenBy);
        if (hiddenBy && !leaving) return;
        if (leaving) {
            rearm(true);
            rescrolled(true);
        }
        // A press that only scrolls says where to, for who can't see the hint.
        const sayWay = () => announce(spokenText(t(wayKey)));
        const press = decision !== 'deny' && (leaving || justUncovered.current) ? { detail: 1, byKey: e.detail === 0, nativeEvent: e.nativeEvent } : e;
        // Warnings that scroll with the card are read before an allow counts.
        if (decision !== 'deny' && cardRef.current && !noticeRead(cardRef.current, true)) {
            sayWay();
            rescrolled();
            return;
        }
        // So is a short command or script, to its last line. A click before the buttons arm only says to read first.
        const tooEarly = !armed && press.detail !== 0;
        if (decision !== 'deny' && cardRef.current && unseenRunEnds(cardRef.current, !tooEarly).length) {
            if (tooEarly) {
                accepts(press, decision);
                return;
            }
            scrolledTo.current = true;
            sayWay();
            rescrolled(true);
            return;
        }
        // An answer scrolled out of view is brought back first, and a later press counts.
        if (decision !== 'deny' && cardRef.current && !answerInView(cardRef.current, e.currentTarget)) {
            showAnswer(cardRef.current, e.currentTarget);
            sayWay();
            rescrolled();
            return;
        }
        const scrolling = decision !== 'deny' && (scrolledTo.current || !!e.currentTarget.closest('.perm-card-head, .perm-card[data-scrolls]'));
        if (scrolling && !scrollWait.accepts(press, decision)) return;
        if (!accepts(press, decision)) return;
        void answer(decision);
    };

    const expired = remaining !== null && remaining <= 0;
    // A card that fits keeps its countdown in the line under the buttons, where an early tap's caption cross-fades in.
    const lineTimer = !crowded && !squeezed && remaining !== null && !expired;
    const headTimer = (crowded || squeezed) && remaining !== null && !expired;
    const countdown = remaining !== null
        ? <span className="perm-card-timer" title={t('prompt.timer')}><MarkedText text={t('countdown.left', { time: markLtr(formatCountdown(remaining)) })} /></span>
        : null;
    // The padding under the buttons is as tall as the early-tap caption at this width, so the caption never leaves the card.
    // Its text is fixed, so only a width change can change that height; a tap only fades it in.
    // The card may use only the room between the chat header and the composer's own rows: it publishes that as --perm-room.
    useLayoutEffect(() => (cardRef.current ? liftToasts(cardRef.current) : undefined), []);
    useLayoutEffect(() => {
        const card = cardRef.current;
        const area = card?.closest<HTMLElement>('.input-area');
        const header = document.querySelector<HTMLElement>('.task-header');
        const slot = card?.closest<HTMLElement>('.perm-slot');
        if (!card || !area || !header || !slot) return;
        const place = () => {
            const others = area.getBoundingClientRect().height - slot.getBoundingClientRect().height;
            const view = header.parentElement ?? area;
            const list = view.querySelector<HTMLElement>('.messages-scroll');
            const listStyle = list ? getComputedStyle(list) : null;
            const listMin = listStyle ? ['paddingTop', 'paddingBottom', 'marginBottom'].reduce((sum, k) => sum + parseFloat(listStyle[k as 'paddingTop']), 0) : 0;
            const room = Math.min(view.clientHeight, window.innerHeight - view.offsetTop) - header.offsetHeight - others - listMin;
            card.style.setProperty('--perm-room', `${Math.max(0, Math.floor(room))}px`);
        };
        place();
        window.addEventListener('resize', place);
        const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
        ro?.observe(area);
        ro?.observe(header);
        return () => { window.removeEventListener('resize', place); ro?.disconnect(); card.style.removeProperty('--perm-room'); };
    }, []);
    useLayoutEffect(() => {
        // A card still growing in is squeezed by its own entrance, so it is measured once that ends.
        const entering = enteringAnimations(cardRef.current);
        if (!entering.length) {
            if (refit()) setCrowded(true);
            return;
        }
        let live = true;
        void Promise.allSettled(entering.map((a) => a.finished)).then(() => {
            if (!live || !refit()) return;
            setCrowded(true);
            rearm();
        });
        return () => { live = false; };
    }, []);
    useEffect(() => {
        if (crowded || !more || enteringAnimations(cardRef.current).length) return;
        setCrowded(true);
        rearm();
    }, [crowded, more, rearm]);
    // The answers change place with the layout, so they wait again, in full and before the next click.
    const layout = `${small} ${short} ${scrolls}`;
    const wasLayout = useRef(layout);
    useLayoutEffect(() => {
        if (wasLayout.current === layout) return;
        wasLayout.current = layout;
        rearm(true);
        rescrolled(true);
    }, [layout, rearm, rescrolled]);
    // Moving Allow between the row and the body draws it anew, so it takes its focus along.
    const allowRef = useRef<HTMLButtonElement>(null);
    const allowFocused = useRef(false);
    const carrying = useRef(false);
    useLayoutEffect(() => {
        if (!allowFocused.current || document.activeElement !== document.body) return;
        // Focus is carried over without scrolling the card away from its question.
        carrying.current = true;
        allowRef.current?.focus({ preventScroll: true });
        carrying.current = false;
    }, [squeezed]);
    // What "More choices" opens is the end of the body, so it is scrolled to, and the buttons wait again under the pointer.
    useEffect(() => {
        if (!showMore) return;
        let live = true;
        const growing = typeof document.getAnimations === 'function'
            ? document.getAnimations().filter((a) => cardRef.current?.contains((a.effect as KeyframeEffect | null)?.target ?? null))
            : [];
        void Promise.allSettled(growing.map((a) => a.finished)).then(() => {
            const opened = cardRef.current?.querySelector('[data-testid="perm-always-changes"]');
            if (!live || !opened) return;
            opened.scrollIntoView?.({ block: 'nearest' });
            rearm();
        });
        return () => { live = false; };
    }, [showMore, rearm]);
    // Tab can land on something partly out of view, which the browser leaves where it is.
    const showFocused = (e: ReactFocusEvent) => {
        const target = e.target as HTMLElement;
        if (!carrying.current && target !== cardRef.current && target.matches(':focus-visible')) target.scrollIntoView?.({ block: 'nearest' });
    };
    const captionRef = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const caption = captionRef.current;
        const card = cardRef.current;
        if (!caption || !card) return;
        const fit = () => card.style.setProperty('--perm-caption-h', `${caption.offsetHeight}px`);
        fit();
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(fit);
        ro.observe(caption);
        return () => { ro.disconnect(); card.style.removeProperty('--perm-caption-h'); };
    }, [lineTimer]);
    const everywhereBox = (
        <label className="perm-card-everywhere">
            <input
                type="checkbox"
                checked={everywhere}
                onChange={(e) => onEverywhere(e.target.checked)}
                disabled={busy}
                data-testid="perm-everywhere"
            />
            <span>{t('prompt.everywhere')}</span>
        </label>
    );
    // A short name stays whole; a longer folder wraps after its separators.
    const grantPiece = (p: string) => (p.length <= BUTTON_NAME_CHARS
        ? <span className="perm-btn-unit"><IsolatedRuns text={p} /></span>
        : wholeFolder ? <PathRuns text={p} /> : <IsolatedRuns text={p} />);
    const changesIn = (every: boolean) => t(every ? 'prompt.alwaysAllowEverywhere' : 'prompt.alwaysAllow', { scope: changesFolder || '' });
    const changesText = changesIn(everywhere);
    const lastingIn = (every: boolean) => (chatOnly
        ? t(chatOnly.kind === 'new' ? 'prompt.files.allowFolder' : 'prompt.files.allowReading', { folder: markLtr(visibleStrict(chatOnly.folder)) })
        : alwaysSentenceIn(every) ?? t(every && !chatOnlyAnswer ? 'prompt.alwaysAllowEverywhere' : 'prompt.alwaysAllow', { scope: alwaysButtonScope }));
    const lastingText = lastingIn(everywhere);
    const hintIn = (every: boolean) => t.compose((say) => `${say(pluralKey('prompt.repeated', repeats), { n: repeats })} ${browserSite
        ? say(every ? 'prompt.alwaysHintSentenceEvery.browser' : 'prompt.alwaysHintSentence.browser', { site })
        : say(every ? 'prompt.alwaysHintEverywhere' : 'prompt.alwaysHint', { scope: alwaysHintScope })}`);
    const roomy = offerEverywhere && !chatOnlyAnswer;
    // Read out in one piece: a path's parts are boxes of their own, which a screen reader sets apart.
    const spokenGrant = (text: string) => (wholeFolder ? spokenText(text) : undefined);
    const lastingButton = scope && (
        <button
            type="button"
            className={`perm-btn is-lasting${suggestAlways ? ' is-suggested' : ''}${early === 'always' || early === 'always_everywhere' ? ' is-pressed' : ''}`}
            onClick={clicked(everywhere && !chatOnlyAnswer ? 'always_everywhere' : 'always')}
            disabled={busy}
            title={scopeTitle}
            aria-label={alwaysAria ?? spokenGrant(lastingText)}
            aria-describedby={waitsFor}
            data-testid="perm-always"
        >
            <span className="perm-btn-label"><SteadyText piece={grantPiece} text={lastingText} other={roomy ? lastingIn(!everywhere) : undefined} /></span>
        </button>
    );
    // Deny-only: why, before the part of the call it can't show.
    const unchecked = cutNote === 'prompt.scriptUnchecked' || cutNote === 'prompt.commandUnchecked';
    const uncheckedNote = unchecked ? cutNote : uncheckedAllow;
    const uncheckedLine = uncheckedNote && <p className="perm-card-risk" role="note" data-testid={unchecked ? 'perm-cut-short' : 'perm-script-unchecked'}><bdi><MarkedText text={t(uncheckedNote)} /></bdi></p>;
    const cutLine = cutNote && !unchecked && <p className="perm-card-cut" role="note" data-testid="perm-cut-short"><bdi><MarkedText text={cutNoteText(notification, t, markLtr) ?? ''} hold /></bdi></p>;
    // Said first: why this call is unusual, before what it would run.
    // Its blank lines are kept: the backend sets the call off that
    // way, and run together it reads as the tail of the sentence
    // before it.
    const rerunLine = (
        <>
            {rerunQuestion && (
                <p className="perm-card-detail perm-card-question" data-testid="perm-rerun-question">
                    <bdi><MarkedText text={visibleCode(rerunQuestion, true)} code /></bdi>
                </p>
            )}
        </>
    );
    const autoLine = (
        <>
            {autoReason && (
                <p className="perm-card-detail perm-card-auto" data-testid="perm-auto-reason" role="note">
                    {autoKey ? (
                        <bdi>{visibleText(autoReason, false)}</bdi>
                    ) : (
                        <>{t('prompt.autoReason')} <bdi>{visibleText(autoReason, false)}</bdi></>
                    )}
                </p>
            )}
        </>
    );
    const shownRuns = /^(?:file_)?path$/.test(field.key) ? <PathRuns text={shownDetail} /> : <IsolatedRuns text={shownDetail} />;
    const commandBlock = (
        <>
            {detail && runsDetail && <RunnableText text={shownDetail} testId="perm-command" className={riskNote ? 'perm-card-exact' : 'perm-card-command'} cut={cut} />}
            {detail && !runsDetail && riskNote && <pre dir="ltr" className="perm-card-pre perm-card-exact">{shownRuns}</pre>}
            {detail && !runsDetail && !riskNote && <p className="perm-card-detail"><code dir="ltr" className="perm-card-command">{shownRuns}</code></p>}
        </>
    );
    const imageBlock = (
        <>
            {imageQuestion && (
                <div data-testid="perm-image-question">
                    {/* A small card says the question before the line that introduces it. */}
                    {(small ? [1, 0] : [0, 1]).map((i) => (
                        <p key={i} className="perm-card-detail" data-testid={i ? 'perm-image-asked' : undefined}>
                            {i === 0 ? <MarkedText text={t('prompt.image.asks')} /> : <bdi><IsolatedRuns text={visibleCode(imageQuestion, true)} /></bdi>}
                        </p>
                    ))}
                </div>
            )}
        </>
    );
    const runRow = (key: string, text: string, testId: string, className = '') => (
        <Fragment key={key}>
            <p className="perm-card-detail perm-card-argname"><LtrValue text={key} /></p>
            <RunnableText text={visibleBlankRuns(text)} testId={testId} className={className} cut={cut} />
        </Fragment>
    );
    const runRows = (short: boolean) => runOnly
        .filter(([, value]) => isShortValue(value) === short)
        .map(([key, value]) => runRow(key, visibleCommand(value), `perm-run-${key}`));
    const boxCode = anyArgs && code;
    const recipientList = (
        <>
            {recipients.length > 0 && (
                <dl className="perm-card-facts perm-card-listed" data-testid="perm-recipients">
                    {recipients.map(([key, value]) => (
                        <Fragment key={key}>
                            <dt className={longName(key)}><LtrValue text={key} /></dt>
                            <dd className={longName(key)}><LtrValue text={visibleBlankRuns(visibleStrict(value))} /></dd>
                        </Fragment>
                    ))}
                </dl>
            )}
        </>
    );
    const argsBox = (recipients.length > 0 || runOnly.length > 0 || !!boxCode || otherRows.length > 0 || summaryBoxed) && (
        <ArgsBox>
            {recipientList}
            {/* Short ones first, so a long text never pushes them out of view. */}
            {runRows(true)}
            <ArgRows rows={[...otherRows.filter(({ text }) => isShortValue(text)), ...otherRows.filter(({ text }) => !isShortValue(text))]} cut={cut} />
            {runRows(false)}
            {boxCode && runRow('code', visibleCode(boxCode, true), 'perm-code', 'perm-card-code')}
            {summaryBoxed && <p className="perm-card-detail"><bdi><IsolatedRuns text={visibleBlankRuns(visibleCode(summaryText, true))} /></bdi></p>}
        </ArgsBox>
    );
    const realLine = (
        <>
            {added.realPath && (
                <p className="perm-card-detail" data-testid="perm-real-path">
                    <span className="perm-card-real"><MarkedText text={t('mobileApp.approval.realPath')} /></span> <code dir="ltr" className="perm-card-command"><PathRuns text={visibleStrict(added.realPath)} /></code>
                </p>
            )}
        </>
    );
    const placeLines = (
        <>
            {addedSite && <p className="perm-card-detail perm-card-place">{t.bare('prompt.in')} <code dir="ltr"><IsolatedRuns text={visibleStrict(addedSite)} /></code></p>}
            {folder && <p className="perm-card-detail perm-card-place">{t.bare('prompt.in')} <code dir="ltr"><PathRuns text={visibleStrict(folder)} /></code></p>}
            {relayed?.folder && <p className="perm-card-detail perm-card-place">{t.bare('prompt.in')} <code dir="ltr"><PathRuns text={visibleStrict(relayed.folder)} /></code></p>}
        </>
    );
    const riskLine = (
        <>
            {riskNote && (
                <p className={reachNote ? 'perm-card-reach' : 'perm-card-risk'} role="note">
                    {imageNote
                        ? <MarkedText text={imageNote} />
                        : <bdi>{rawRiskNote ? <IsolatedRuns text={riskNote} /> : <MarkedText text={riskNote} />}</bdi>}
                </p>
            )}
            {summaryOnly && !summaryBoxed && summaryParts.note && <p className="perm-card-risk" role="note"><bdi><MarkedText text={summaryParts.note} /></bdi></p>}
        </>
    );
    const codeBlock = (
        <>
            {code && !anyArgs && <RunnableText text={visibleCode(code, true)} testId="perm-code" className="perm-card-code" cut={cut} />}
            {script?.text != null && !script.text.trim() && (
                <p className="perm-card-detail" data-testid="perm-script-empty">{t('prompt.scriptEmpty')}</p>
            )}
        </>
    );
    const codeRisk = codeNote && <p className="perm-card-risk" role="note" data-testid="perm-code-risk"><bdi><MarkedText text={codeNote} /></bdi></p>;
    const bodyBlock = (
        <>
            {mail?.before && <pre dir="ltr" className="perm-card-pre perm-card-exact">{mail.before}</pre>}
            {mail && <MailFacts header={mail} />}
            {exactText && <pre dir="ltr" className="perm-card-pre perm-card-exact" data-testid="perm-exact-text">{mail ? mail.body : exactText}</pre>}
            {relayed && <RunnableText text={visibleCommand(relayed.command)} testId="perm-relayed-command" className="perm-card-exact" cut={cut} />}
        </>
    );
    // Ahead of the command, which can be long.
    const readsAs = (
        <>
            {decoded && <p className="perm-card-detail perm-card-caption">{t('prompt.decodedCommand')}</p>}
            {decoded && <RunnableText text={visibleCommand(decoded)} testId="perm-decoded" className="perm-card-exact" />}
            {reading && reading !== command && <p className="perm-card-detail perm-card-caption">{t('prompt.cmdReading')}</p>}
            {reading && reading !== command && <RunnableText text={visibleCommand(reading)} testId="perm-cmd-reading" className="perm-card-exact" />}
        </>
    );
    const hiddenLine = anyHidden && (
        <p className="perm-card-risk" role="note" data-testid={writesFile ? 'perm-change-unseen' : 'perm-hidden-note'}>
            <bdi><MarkedText text={t(writesFile ? 'prompt.unseenChars' : 'prompt.hiddenChars')} /></bdi>
        </p>
    );
    const relayedLines = (
        <>
            {relayed?.extras && <p className="perm-card-detail"><bdi><IsolatedRuns text={visibleCode(relayed.extras, false)} /></bdi></p>}
        </>
    );
    const relayedNote = visibleCode(relayed?.note ?? '', true);
    const relayedSaid = relayedNoteText(relayedNote, t);
    const relayedRisk = relayedNote && !cut && <p className="perm-card-risk" role="note"><bdi>{relayedSaid === relayedNote ? <IsolatedRuns text={relayedNote} /> : <MarkedText text={relayedSaid} />}</bdi></p>;
    const factBlock = (
        <>
            {calendar && hasArgs && <CalendarApproval tool={notification.tool!} args={args} />}
            {calendar && !hasArgs && notification.summary && <pre dir="ltr" className="perm-card-pre perm-card-exact" data-testid="perm-exact-summary">{notification.summary}</pre>}
            {showAutomationFacts && <AutomationFacts tool={notification.tool!} args={args} />}
            {summaryOnly && !summaryBoxed && <p className="perm-card-detail"><bdi><IsolatedRuns text={visibleCode(summaryParts.text, true)} /></bdi></p>}
        </>
    );
    const consentLine = freshConsent && question && <p className="perm-card-detail perm-card-question"><MarkedText text={question} /></p>;
    const fileBlock = (
        <>
            {paths.length > 0 && <PathList paths={paths} />}
            {asked ? (
                <FilesApproval asked={asked}>
                    <ChangePreview tool={notification.tool} args={args} />
                </FilesApproval>
            ) : <ChangePreview tool={notification.tool} args={args} />}
        </>
    );
    const lastingPair = scope && (
        <div className="perm-card-pair">
            {lastingButton}
            {offerEverywhere && !chatOnlyAnswer && everywhereBox}
        </div>
    );
    const existsNote = asked && <FilesExists asked={asked} />;
    const fromRow = small && connector && <ConnectorRows call={connector} part="from" />;
    const parts = {
        cutLine, rerunLine, autoLine, commandBlock, imageBlock, realLine, placeLines,
        riskLine, codeBlock, codeRisk, bodyBlock, hiddenLine, relayedLines, relayedRisk, factBlock, consentLine, fileBlock,
        argsBox, readsAs, existsNote, fromRow,
    };
    const ranScript = !!script || cutNote === 'prompt.scriptDenyOnly' || CODE_TOOLS.has(notification.tool ?? '');
    const notice = ranScript && (
        <div className="perm-card-notice" data-testid="perm-notice">{reachNote && riskLine}{cutLine}{uncheckedLine}{!reachNote && riskLine}{codeRisk}{hiddenLine}{relayedRisk}</div>
    );
    const allowButton = !cut && !expired && (
        <button
            ref={allowRef}
            type="button"
            className={`perm-btn is-primary${early === 'allow' ? ' is-pressed' : ''}`}
            onClick={clicked('allow')}
            onFocus={() => { allowFocused.current = true; }}
            onBlur={(e) => { if (e.currentTarget.isConnected) allowFocused.current = false; }}
            disabled={busy}
            title={asked ? t('prompt.allowOnce') : undefined}
            aria-describedby={waitsFor}
        >
            {/* Granting a path lasts for the chat, as the question says. */}
            {asked ? askedFilesText(asked, t, markLtr).save : t(allowButtonKey(notification.tool))}
        </button>
    );
    const direction = begun || wayKey === 'mobileApp.approval.scrollUp' ? wayKey : 'prompt.scrollFirst';
    const directions = (['prompt.scrollFirst', 'mobileApp.approval.scrollDown', 'mobileApp.approval.scrollUp'] as const).map((key) => (
        <span key={key} className="perm-card-scroll-room" aria-hidden="true">{t(key)}</span>
    ));
    // Beside the pinned Deny: how to get to an Allow that is out of view. An early tap's caption takes its place.
    const downKey = allowWaits ? wayKey : more ? 'prompt.scrollFirst' : null;
    const tooSmall = covered === 'small';
    // One line, without its English beside it: a second would lie over the heading.
    const refusal = tooSmall ? t('prompt.windowTooSmall') : covered === 'menu' ? t.bare('prompt.underMenu') : covered === 'covered' ? t('prompt.closeCover') : '';
    const downText = refusal ? refusal : waitShown ? t('prompt.armingWait') : downKey ? t(downKey) : '';
    // Its words stay while it fades.
    const lastDown = useRef('');
    useEffect(() => { if (downText) lastDown.current = downText; }, [downText]);
    const downHint = squeezed && !expired && (
        <p className={`perm-card-down${downText ? ' is-shown' : ''}${refusal ? ' is-refused' : waiting ? ' is-needed' : ''}${covered === 'menu' ? ' is-beside-menu' : ''}`} data-testid="perm-scroll-down" role="status" aria-live="polite">
            {/* Sized by unseen copies of the longer hints, so a change of words never moves Deny. */}
            {(['mobileApp.approval.scrollDown', 'mobileApp.approval.scrollUp'] as const).map((key) => <span key={key} className="perm-card-down-size" aria-hidden="true">{t(key)}</span>)}
            <span><MarkedText text={downText || lastDown.current} /></span>
        </p>
    );
    return (
        <>
            <section
                ref={cardRef}
                tabIndex={-1}
                className={`perm-card${lineTimer || squeezed ? '' : ' has-caption-room'}`}
                role="alertdialog"
                aria-labelledby={`perm-${notification.id}`}
                data-armed={armed || undefined}
                data-compact={small || undefined}
                data-short={short || undefined}
                data-scrolls={scrolls || undefined}
                onFocus={showFocused}
                // A key held down since before the button had focus isn't a press on it.
                onKeyDown={(e) => { if (e.repeat && e.key === 'Enter' && (e.target as Element).closest('button')) e.preventDefault(); }}
            >
                {/* The body: all of it scrolls, above buttons that stay put. */}
                <CountedByCard.Provider value={more && !squeezed && !!(left || waiting)}>
                <EndsToSee.Provider value={more || squeezed ? '' : waiting}>
                <EndsAbove.Provider value={above}>
                <div className="perm-card-head" data-testid="perm-card-head">
                    <ShieldQuestion size={16} className="perm-card-icon" aria-hidden="true" />
                    <div className="perm-card-text">
                        <h2 id={`perm-${notification.id}`} className="perm-card-title">
                            <MarkedText text={heading} />
                        </h2>
                        {connector && <ConnectorRows call={connector} part={small ? 'tool' : undefined} />}
                        {unlisted && <UnknownToolRow name={unlisted} />}
                        {/* Keyed, so a layout switch moves a part without forgetting what was opened in it. */}
                        {PART_ORDER.filter((part) => !ranScript || !NOTICES.includes(part)).map((part) => <Fragment key={part}>{parts[part]}</Fragment>)}
                        <div className="perm-card-rest">
                        {(asked || chatOnly) && !expired && <FilesCover asked={asked} folder={chatOnly ? visibleStrict(chatOnly.folder) : undefined} />}
                        {hasArgs && !exactText && (
                            <div className="perm-card-args">
                                <button type="button" className="perm-btn" onClick={() => setShowArgs(true)} aria-haspopup="dialog">
                                    {t('mobileApp.permission.showDetails')}
                                </button>
                            </div>
                        )}
                        <Presence show={suggestAlways && !chatOnlyAnswer && !expired && !cut} kind="height">
                            <p className="perm-card-hint">
                                <SteadyText text={hintIn(everywhere)} other={roomy ? hintIn(!everywhere) : undefined} />
                            </p>
                        </Presence>
                        <Presence show={codeOnly && !expired} kind="height">
                            <p className="perm-card-hint" data-testid="perm-code-reach">{t('prompt.always.codeReach')}</p>
                        </Presence>
                        <Presence show={offerChanges && !expired} kind="height">
                            <div className="perm-card-more">
                                <button type="button" className="perm-card-args-toggle" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}>
                                    <ChevronRight size={13} className={showMore ? 'is-open' : ''} aria-hidden="true" />
                                    {t('prompt.files.more')}
                                </button>
                                <Presence show={showMore} kind="height">
                                    {offerEverywhere && everywhereBox}
                                    <button
                                        type="button"
                                        className="perm-btn is-lasting"
                                        onClick={clicked(everywhere ? 'always_changes_everywhere' : 'always_changes')}
                                        disabled={busy}
                                        title={notification.changesScope ? isolateLines(visibleStrict(notification.changesScope)) : undefined}
                                        aria-label={spokenGrant(changesText)}
                                        aria-describedby={waitsFor}
                                        data-testid="perm-always-changes"
                                    >
                                        <span className="perm-btn-label"><SteadyText piece={grantPiece} text={changesText} other={offerEverywhere ? changesIn(!everywhere) : undefined} /></span>
                                    </button>
                                </Presence>
                            </div>
                        </Presence>
                        </div>
                        {squeezed && notice}
                        {small && !expired && lastingPair}
                        {squeezed && allowButton}
                    </div>
                    <Presence show={headTimer} as="span">
                        {headTimer ? countdown : null}
                    </Presence>
                </div>
                </EndsAbove.Provider>
                </EndsToSee.Provider>
                </CountedByCard.Provider>
                {/* A caption only while something is out of view; closing, it gives its room to the body, not the buttons. */}
                <Presence show={more && !squeezed} kind="height" className="perm-card-slot">
                    <div className={`perm-card-scroll is-shown${waiting ? ' is-needed' : ''}`} data-testid="perm-more-below">
                        {/* As tall as either direction, so a change of words moves nothing. */}
                        {directions}
                        <Swap keyed={left && !waiting ? 'count' : direction}>
                            {left && !waiting ? t.plural(left.files ? 'msg.moreFiles' : 'msg.moreLines', left.n) : t(direction)}
                        </Swap>
                    </div>
                </Presence>
                <div className="perm-card-scroll perm-card-scroll-size" aria-hidden="true">{directions}</div>
                {allowWaits && <span id={waitsId} hidden>{spokenText(t(wayKey))}</span>}
                {!squeezed && notice}
                {/* Pinned above the answers, or in the body where the window has no room for it here. */}
                {!small && (
                    <Presence show={!!lastingPair && !expired} kind="height" className="perm-card-option">
                        {lastingPair}
                    </Presence>
                )}
                <Swap keyed={expired} className="perm-card-foot">
                {expired ? (
                    <p className="perm-card-detail">{t('prompt.expired')}</p>
                ) : (
                    <div className="perm-card-actions" ref={actionsRef}>
                        {downHint}
                        {!squeezed && allowButton}
                        <button type="button" className={`perm-btn${early === 'deny' ? ' is-pressed' : ''}`} onClick={clicked('deny')} disabled={busy}>
                            {t('prompt.deny')}
                        </button>
                    </div>
                )}
                </Swap>
                {/* An early tap's caption never changes the card's height: it swaps with the countdown, or sits in the padding. */}
                {lineTimer ? (
                    // Sized by an unseen copy of the caption, so swapping it with the countdown moves nothing.
                    // Only the caption is announced; the countdown is not.
                    <div className="perm-card-line" data-testid="perm-card-line">
                        <span className="perm-card-line-size" aria-hidden="true">{t('prompt.armingWait')}</span>
                        <Swap keyed={waitShown}>
                            {waitShown ? <p className="perm-card-wait is-shown" role="status" aria-live="polite"><span aria-hidden="true">{t('prompt.armingWait')}</span><span className="visually-hidden">{t('prompt.armingWaitSpoken')}</span></p> : countdown}
                        </Swap>
                    </div>
                ) : null}
                <Presence show={!!error} kind="height">
                    {error ? <p className="perm-card-error" role="alert">{error}</p> : null}
                </Presence>
                {/* A card with a line for the way down says it there: under its answers it would be out of view. */}
                <Presence show={!!covered && !(refusal && squeezed) && !expired} kind="height">
                    <p className="perm-card-wait is-shown is-refused" role="status" data-testid="perm-covered"><MarkedText text={t(tooSmall ? 'prompt.windowTooSmall' : covered === 'menu' ? 'prompt.underMenu' : covered === 'passing' ? 'prompt.coveredPassing' : 'prompt.coveredFirst')} /></p>
                </Presence>
                {!lineTimer && !squeezed && (
                    // Sits in the card's bottom padding, sized to it, so showing it never grows the card under the finger.
                    <p ref={captionRef} className={`perm-card-wait is-floating${waitShown ? ' is-shown' : ''}`} role="status" aria-live="polite" aria-hidden={waitShown ? undefined : true}>
                        <span aria-hidden="true">{t('prompt.armingWait')}</span>
                        <span className="visually-hidden">{t('prompt.armingWaitSpoken')}</span>
                    </p>
                )}
            </section>
            {hasArgs && !exactText && (
                <PermissionDetails
                    open={showArgs && !expired}
                    title={t(fileChange(notification.tool, args) || asked ? 'prompt.technicalDetails' : 'prompt.details')}
                    text={visibleCode(argsText(detailArgs), true)}
                    onClose={() => setShowArgs(false)}
                />
            )}
        </>
    );
}
