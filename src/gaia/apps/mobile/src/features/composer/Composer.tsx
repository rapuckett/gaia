// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, Pressable as RNPressable, Platform, useWindowDimensions, View, type TextInput, type ViewStyle } from 'react-native';

import { bracketParts, getLocale } from '@webui/i18n/registry';
import { MAX_MESSAGE_CHARS } from '@webui/utils/messageLimits';
import { pickSkillCommand } from '@webui/utils/skillCommands.core';

import { stopTalkBack } from '@/features/audio/talkBack';
import { TalkBackChip } from '@/features/audio/TalkBackChip';
import { DictateButton, DictationNotice, DictationSurface, DictationTimer, LevelMeter, LiveText, SendCountdown, SendingSoonLine, useDictationAnnouncements } from '@/features/voice/DictationUi';
import { openPairing } from '@/features/voice/pairRoute';
import { useDictation } from '@/features/voice/useDictation';
import type { MicPermission } from '@/features/voice/micPermission';
import { SpeechUnavailableNotice } from '@/features/voice/SpeechUnavailable';
import { useMicAccess } from '@/features/voice/useMicAccess';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { useSpeechGate } from '@/features/voice/useSpeechGate';
import { voiceStep } from '@/features/voice/voiceSteps';
import { describeError, plainFailure, useLocaleCode, useT } from '@/i18n/useT';
import { setAppActivity } from '@/state/appActivity';
import { sameSide } from '@/state/appStorage';
import { inDemo } from '@/state/demo';
import { ActionButton, Button, IconButton, Notice, Pressable, Row, ScrollFade, SCROLL_FADE_WIDTH, Stack, TextField, useTheme } from '@/ui';
import { ArrowUp, AudioLines, Square } from '@/ui/icons';
import { Presence, Swap } from '@/ui/motion';
import { INPUT_MAX_FONT_SCALE, useAccessibilityText } from '@/ui/theme/a11y';
import { contentDir } from '@/ui/text/direction';
import { metrics } from '@/ui/tokens/generated';
import { typeScale } from '@/ui/tokens/type';

import { MicModal } from './MicModal';
import { AttachButton } from './AttachButton';
import { AttachmentChips } from './AttachmentChips';
import { ChipFitContext } from './ChipFitContext';
import type { ComposerOptions } from './composerOptions';
import { CHIP_GAP, collapsedChips, type RoomId, modelRoom, folderRoom } from './chipRoom';
import { actionKind, actionWordKey } from './actionWord';
import { hasOptionChips, OptionChips, TARGET_PAD } from './OptionChips';
import { pickedFromPaste } from './pickFiles';
import { RefusedNotice } from './RefusedNotice';
import { detectLargePaste, pastedTextFile, withoutPaste, type LargePaste } from './pasteOffer';
import { usePageShown } from './pageShown';
import { SkillMenu } from './SkillMenu';
import { useKeyboardRefocus } from './useKeyboardRefocus';
import type { Attachments } from './useAttachments';

export interface ComposerProps {
    /** Give `value` and `onChange` together to control the text; leave both out to let the composer keep it. */
    value?: string;
    onChange?(value: string): void;
    /** Returns false to keep the text in the box, as when an answer matches none of a question's choices. */
    /** `info.dictated`: the message had dictated words, so its reply is read aloud. */
    onSend(text: string, info?: { dictated: boolean }): boolean | void;
    onStop?(): void;
    /** A reply is running: Send queues the next message and Stop appears. */
    running?: boolean;
    /** Replaces the placeholder: `composer.queueNext` while running, else `composer.placeholder`. */
    placeholder?: string;
    /** No PC is paired: the box takes text, and Send keeps it and asks the person to pair instead. */
    pairFirst?: boolean;
    /** Starts with the pair line already shown, as after one Send press (developer gallery). */
    initialAskedToPair?: boolean;
    /** Why the box can't be used right now; shown as the hint under the box, and read aloud with the input. */
    disabledReason?: string;
    /** A tap on the box while `disabledReason` holds: it leads to what can fix it. */
    onDisabledPress?: () => void;
    /** GAIA waits on a question: Send answers it instead of queueing. */
    answering?: boolean;
    /** GAIA is still starting: typing and Send work, and what is sent waits for it; attaching and voice mode wait too. */
    starting?: boolean;
    /** Files attached to the message: the + button, a chip each, and their links go out with the text. */
    attachments?: Attachments;
    /** The chat options the + menu offers (Research, Internet, where it runs); one that is on or unusual shows as a chip under the input. */
    options?: ComposerOptions;
    /** Opens the + menu, with Paste image offered (developer gallery). */
    attachMenu?: { open?: boolean; paste?: boolean };
    /** Developer gallery: removes this attachment id on mount, so its Undo bar shows. */
    seedRemoveAttachment?: string;
    /** Points the whole composer may take; its file chips and its text scroll sooner to stay within them. */
    room?: number;
    /** An approval card waits above. The file chips stay as tall as when it arrived, so adding files moves nothing; `keyboard` (it is up) takes them down to one whole file. */
    cardWaiting?: 'keyboard' | 'open';
    /** Told the least the composer takes with files attached, one of them showing; 0 with none. */
    onMinHeight?(height: number): void;
    /** The message box takes the cursor as it first appears. */
    startFocused?: boolean;
    /** The text input, for a screen that focuses it after filling the box. */
    inputRef?: Ref<ComponentRef<typeof TextInput>>;
    /** Turns the typed text into the message to send (research mode's `/research` prefix); attachments' links are added after. */
    wrap?(text: string): string;
    /** A promise when this send must first read something (research mode's skill list); a rejection keeps the message in the box. */
    prepare?(text: string): Promise<void> | null;
    /** True as a dictated message starts counting down to send itself, false once it was sent or stopped. Must be stable. */
    onCountdown?(running: boolean): void;
    leftControls?: ReactNode;
    rightControls?: ReactNode;
    /** How long dictation runs before it stops itself; five minutes unless the developer gallery shortens it. */
    dictationLimitMs?: number;
    /** The developer gallery holds the pause countdown part-way (ring at `fraction`, or Reduce Motion's dimmed Send) instead of sending. */
    dictationHold?: { fraction: number; reduced: boolean };
    /** The microphone permission the mic button asks through; the phone's own when left out (the developer gallery passes a fake). */
    micPermission?: MicPermission;
    /** Opens voice mode; its button takes Send's place while the box is empty. */
    onVoice?(): void;
    /** Lets a caller press the mic button as a tap would, such as the developer gallery's dictation scenes. */
    ref?: Ref<ComposerControl>;
}

/** What a Composer's ref can do. */
export interface ComposerControl {
    /** Starts dictation, or stops it while listening, exactly as tapping the mic button does. */
    toggleDictation(): void;
    /** Adds text at the end of the box as one change, exactly as a paste does (developer gallery's paste offer). */
    pasteText(text: string): void;
}

// About the web box's 240 px cap at the body text size.
const MAX_LINES = 9;

// Row flow follows the layout direction, so Arabic mirrors without left/right.
// Attach, Stop and Send keep their size; the chips give way first.
const FIXED: ViewStyle = { flexDirection: 'row', alignItems: 'center', flexShrink: 0, gap: 8 };
// The box clips at both edges, so no chip is ever drawn under Send; it reaches HIT_SLOP into each neighbor's gap so a chip's 44 pt target stays whole at the ends.
const HIT_SLOP = 4;
const CHIPS: ViewStyle = { flexGrow: 1, flexShrink: 1, minWidth: 0, overflow: 'hidden', marginHorizontal: -HIT_SLOP };
// Fills the box and spreads LEFT and GROUP apart while the row fits; past that the content is wider than the box and scrolls.
const CHIPS_CONTENT: ViewStyle = { flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: CHIP_GAP, paddingHorizontal: HIT_SLOP };
const GROUP: ViewStyle = { flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0, gap: CHIP_GAP };
// The other chips collapse to icons in chipRoom; none draw over another.
const LEFT: ViewStyle = { ...GROUP, flexShrink: 0 };

function assignRef<T>(ref: Ref<T> | undefined, node: T | null) {
    if (typeof ref === 'function') ref(node);
    else if (ref) (ref as { current: T | null }).current = node;
}

export function Composer({
    value,
    onChange,
    onSend,
    onStop,
    placeholder: placeholderText,
    running = false,
    answering = false,
    disabledReason,
    onDisabledPress,
    pairFirst = false,
    initialAskedToPair = false,
    starting = false,
    onVoice,
    attachments,
    attachMenu,
    seedRemoveAttachment,
    options,
    room,
    cardWaiting,
    onMinHeight,
    startFocused = false,
    inputRef,
    wrap,
    prepare,
    onCountdown,
    leftControls,
    rightControls,
    dictationLimitMs,
    dictationHold,
    micPermission,
    ref,
}: ComposerProps) {
    const t = useT();
    const { colors } = useTheme();
    const uiDir = getLocale(useLocaleCode()).meta.dir;
    const { fontScale, height: windowHeight } = useWindowDimensions();
    const accessibilityText = useAccessibilityText();
    const [own, setOwn] = useState('');
    const [stopping, setStopping] = useState(false);
    const [prepareError, setPrepareError] = useState<unknown>(null);
    const [askedToPair, setAskedToPair] = useState(initialAskedToPair);
    const [largePaste, setLargePaste] = useState<LargePaste | null>(null);
    const preparing = useRef(false);
    const latest = useRef('');
    // Everything in the composer but its text (`chrome`): read after all have been laid out, so the sizes belong together.
    const [fit, setFit] = useState({ chrome: 0, text: 0, box: 0 });
    const sizes = useRef({ all: 0, text: 0, box: 0, frame: 0 });
    const sized = useCallback((part: 'all' | 'text' | 'box', height: number) => {
        sizes.current[part] = height;
        cancelAnimationFrame(sizes.current.frame);
        sizes.current.frame = requestAnimationFrame(() => {
            const { all, text: typedHeight, box } = sizes.current;
            if (all <= 0 || typedHeight <= 0) return;
            // The frame is rounded without the files, or it moves a point as they do and the sizes never settle.
            const files = Math.floor(box + 0.01);
            const next = { chrome: Math.ceil(all - typedHeight - box - 0.01) + files, text: Math.ceil(typedHeight), box: files };
            setFit((was) => (was.chrome === next.chrome && was.text === next.text && was.box === next.box ? was : next));
        });
    }, []);
    const [chip, setChip] = useState({ one: 0, all: 0 });
    const chipSizes = useMemo(
        () => ({
            onBox: (height: number) => sized('box', height),
            onOne: (one: number) => setChip((c) => (c.one === one ? c : { ...c, one })),
            onAll: (all: number) => setChip((c) => (c.all === all ? c : { ...c, all })),
        }),
        [sized],
    );
    // One line of the message field, as TextField works it out from the text's own direction.
    const lineHeight = Math.round(Math.max(typeScale.body, metrics.inputFontSize) * (contentDir(value ?? own, uiDir) === 'rtl' ? metrics.lineHeightAr : 1.4));
    const oneLine = Math.ceil(Math.max(40, lineHeight * Math.min(fontScale, INPUT_MAX_FONT_SCALE) + 16));
    // The chips never get less than one whole file, with the fade that says more follow; at accessibility sizes one file can fill the screen.
    const wholeFile = chip.one > 0 && fit.box > 0 ? Math.ceil(chip.one + (chip.all > chip.one + 1 ? SCROLL_FADE_WIDTH : 0)) : 0;
    const chipFloor = accessibilityText ? Math.min(wholeFile, Math.round(windowHeight * 0.25)) : wholeFile;
    const capped = chipFloor > 0;
    // The chips' height when a card arrived, or of the first file added under it; 0 with no card.
    const [held, setHeld] = useState(0);
    if (cardWaiting ? held === 0 && fit.box > 0 : held !== 0) setHeld(cardWaiting ? fit.box : 0);
    const spare = room && fit.chrome ? Math.max(chipFloor, room - (fit.chrome - fit.box) - fit.text) : undefined;
    // With `open` the files don't give way to the text. Only one side may follow the other's measured height, or both
    // shrink, both grow back and never settle: the files leave one line, and the text takes what they leave.
    const openMax = room && fit.chrome ? Math.max(chipFloor, room - (fit.chrome - fit.box) - oneLine) : Infinity;
    const chipsMax = !capped ? undefined : !cardWaiting ? spare : Math.min(held || fit.box || chipFloor, cardWaiting === 'keyboard' ? chipFloor : openMax);
    const fieldMax = !room || !fit.chrome ? undefined
        : capped && cardWaiting === 'open' ? room - (fit.chrome - fit.box) - Math.min(chipsMax ?? 0, chip.all || Infinity)
        : room - fit.chrome + (capped ? Math.max(0, fit.box - chipFloor) : 0);
    const minHeight = capped && fit.chrome ? fit.chrome - fit.box + fit.text + Math.min(fit.box, chipFloor) : 0;
    useEffect(() => onMinHeight?.(minHeight), [minHeight, onMinHeight]);
    useEffect(() => {
        const now = sizes.current;
        return () => cancelAnimationFrame(now.frame);
    }, []);
    const [chipsWidth, setChipsWidth] = useState(0);
    const [chipsContent, setChipsContent] = useState(0);
    const [fullWidths, setFullWidths] = useState<Partial<Record<RoomId, number>>>({});
    const text = value ?? own;
    useEffect(() => {
        latest.current = text;
    });
    const field = useRef<ComponentRef<typeof TextInput> | null>(null);
    const focusOnMount = useRef(false);
    const fieldRef = useCallback(
        (node: ComponentRef<typeof TextInput> | null) => {
            field.current = node;
            if (node && focusOnMount.current) {
                focusOnMount.current = false;
                node.focus();
            }
            assignRef(inputRef, node);
        },
        [inputRef],
    );
    const refocus = useKeyboardRefocus(field, running);
    const hasText = text.trim().length > 0;
    useEffect(() => {
        setAppActivity({ composerHasText: hasText });
    }, [hasText]);
    useEffect(() => () => setAppActivity({ composerHasText: false, composerFocused: false }), []);
    const report = useCallback(
        (id: RoomId, width: number) => setFullWidths((prev) => (prev[id] === width ? prev : { ...prev, [id]: width })),
        [],
    );
    const chipFit = useMemo(() => ({ collapsed: collapsedChips(fullWidths, chipsWidth - 2 * HIT_SLOP), report, room: chipsWidth > 0 ? chipsWidth - 2 * HIT_SLOP : undefined, modelRoom: modelRoom(fullWidths, chipsWidth - 2 * HIT_SLOP), folderRoom: folderRoom(fullWidths, chipsWidth - 2 * HIT_SLOP) }), [fullWidths, chipsWidth, report]);

    // The web box takes pasted files of any type, as the desktop's does; a phone pastes through the attach menu.
    const addPicked = attachments?.add;
    useEffect(() => {
        if (Platform.OS !== 'web' || !addPicked || disabledReason) return;
        const onPaste = (e: ClipboardEvent) => {
            if (!(e.target as Element | null)?.closest?.('[data-testid="composer-input"]')) return;
            // Files win over text: apps often put the file's name on the clipboard beside it.
            const files = Array.from(e.clipboardData?.items ?? [])
                .filter((item) => item.kind === 'file')
                .map((item) => item.getAsFile())
                .filter((f): f is File => f !== null);
            if (files.length === 0) return;
            e.preventDefault();
            addPicked(pickedFromPaste(files));
        };
        document.addEventListener('paste', onPaste);
        return () => document.removeEventListener('paste', onPaste);
    }, [addPicked, disabledReason]);

    const [micFailure, setMicFailure] = useState<unknown>(null);
    // The phone's own recognizer (a test or the gallery puts a fake in through SpeechOverride); no mic button without one.
    const speechGate = useSpeechGate('dictation');
    const autoSend = useVoicePrefs((s) => s.autoSend);
    const sendAfterDictation = useRef(false);
    const dictatedDraft = useRef(false);
    const micShown = speechGate.speech !== null;
    // From the tap until the recognizer starts or says why not: the mic shows it's busy.
    const [checking, setChecking] = useState(false);
    // Words heard in the demo go nowhere once it is over.
    const [here] = useState(sameSide);
    const dictation = useDictation({
        speech: speechGate.speech,
        onUnavailable: speechGate.report,
        limitMs: dictationLimitMs,
        autoSend,
        hold: !!dictationHold,
        typedText: text,
        running,
        onAutoSend: (heard) => {
            const joined = latest.current && !/\s$/.test(latest.current) ? `${latest.current} ${heard}` : `${latest.current}${heard}`;
            latest.current = joined;
            dictatedDraft.current = true;
            setText(joined);
            sendAfterDictation.current = true;
        },
        onText: (heard) => {
            if (!heard || !here()) return;
            // Words heard go at the end of what is in the box, unsent.
            const joined = latest.current && !/\s$/.test(latest.current) ? `${latest.current} ${heard}` : `${latest.current}${heard}`;
            latest.current = joined;
            dictatedDraft.current = true;
            setText(joined);
        },
    });
    const mic = useMicAccess({ permission: micPermission });
    const dictating = dictation.state.phase !== 'idle';
    const countingDown = dictation.state.sending;
    useEffect(() => {
        if (!countingDown || !onCountdown) return undefined;
        onCountdown(true);
        return () => onCountdown(false);
    }, [countingDown, onCountdown]);
    // Another chat or page took the screen: the microphone stops, and a start still being prepared never begins.
    const pageShown = usePageShown();
    const onScreen = useRef(true);
    const endDictation = useRef(dictation.end);
    useEffect(() => {
        endDictation.current = dictation.end;
    });
    useEffect(() => {
        onScreen.current = pageShown;
        if (!pageShown) endDictation.current();
        return () => {
            onScreen.current = false;
        };
    }, [pageShown]);
    const micPrompt = mic.element != null;
    useEffect(() => {
        setAppActivity({ dictating, micPrompt });
    }, [dictating, micPrompt]);
    useEffect(() => () => setAppActivity({ dictating: false, micPrompt: false }), []);
    useDictationAnnouncements(dictation.state.phase);
    // The input remounts after dictation; autofocus puts the cursor after the heard words.
    const [dictated, setDictated] = useState(false);
    if (dictating && !dictated) setDictated(true);
    const toggleDictation = () => {
        if (dictation.state.phase === 'listening') {
            voiceStep('dictation.tap', 'stop');
            dictation.stop();
            return;
        }
        voiceStep('dictation.tap', 'start', { phase: dictation.state.phase });
        stopTalkBack();
        setMicFailure(null);
        dictation.dismissNotice();
        speechGate.dismiss();
        setChecking(true);
        // The phone's own recognizer, or a warning saying why not: never the PC.
        speechGate
            .check()
            .then(async (tag) => {
                // No tag: the gate is showing why.
                if (!tag) return;
                const outcome = await mic.ask();
                voiceStep('dictation.tap', 'mic', { outcome });
                if (!onScreen.current) return;
                if (outcome === 'granted') {
                    setChecking(false);
                    await dictation.start(tag);
                } else if (outcome === 'denied') {
                    speechGate.report({ reason: 'no_permission', which: 'microphone' });
                }
                // 'dismissed': the person chose Not now.
            })
            .catch((e: unknown) => {
                voiceStep('dictation.tap', 'failed', { error: e instanceof Error ? e.name : typeof e });
                setMicFailure(e);
            })
            .finally(() => setChecking(false));
    };

    // Reset during render, so a later reply never starts out as Stopping.
    if (!running && stopping) setStopping(false);

    const setText = (next: string) => {
        if (prepareError) setPrepareError(null);
        if (value === undefined) setOwn(next);
        onChange?.(next);
    };

    // A phone has no paste event: a long run arriving in one change is the paste. Any other edit ends the offer.
    function typed(next: string) {
        const pasted = attachments && !disabledReason && !inDemo() ? detectLargePaste(latest.current, next) : null;
        latest.current = next;
        stopTalkBack();
        if (!next.trim()) dictatedDraft.current = false;
        setLargePaste(pasted);
        setText(next);
    }
    useImperativeHandle(ref, () => ({ toggleDictation, pasteText: (pasted) => typed(latest.current + pasted) }));
    const offerPaste = largePaste !== null && text.slice(largePaste.start, largePaste.start + largePaste.text.length) === largePaste.text;

    const attachPaste = async () => {
        if (!largePaste || !attachments) return;
        const pasted = largePaste;
        setLargePaste(null);
        let file;
        try {
            file = await pastedTextFile(pasted);
        } catch (e) {
            attachments.addFailed(`pasted-text-${pasted.lines}-lines.txt`, describeError(e, t));
            return;
        }
        const rest = withoutPaste(latest.current, pasted);
        if (rest === null) return;
        attachments.add([file]);
        latest.current = rest;
        setText(rest);
        refocus();
    };

    const message = text.trim();
    // What goes out is the text plus a link for each uploaded file.
    // An answer to a waiting question is a reply, never a research topic.
    const outgoing = wrap && !answering ? wrap(message) : message;
    const sent = attachments ? attachments.compose(outgoing) : outgoing;
    const tooLong = sent.length > MAX_MESSAGE_CHARS;
    const hasContent = message.length > 0 || !!attachments?.hasUploaded;
    const refused = attachments?.items.filter((a) => a.error) ?? [];
    const blocked = refused.length > 0;
    // At accessibility text sizes the notice scrolls with the files it names.
    const filesScroll = accessibilityText && !!attachments?.items.length;
    const refusedNotice = blocked && hasContent ? (
        <Presence show kind="height">
            <RefusedNotice files={refused} inScroll={filesScroll} />
        </Presence>
    ) : null;
    const unresolved = !!attachments?.similar.length;
    const canSend = !disabledReason && !attachments?.uploading && hasContent && !tooLong && !blocked && !unresolved;
    // Send stays tappable during an upload so the tap can say to wait.
    const waitUpload = !!attachments?.uploading && !disabledReason && !tooLong && !blocked && !unresolved && (message.length > 0 || attachments.items.length > 0);
    const [uploadTapped, setUploadTapped] = useState(false);
    if (!attachments?.uploading && uploadTapped) setUploadTapped(false);
    const [voiceTapped, setVoiceTapped] = useState(false);
    if (!starting && voiceTapped) setVoiceTapped(false);

    // Clears without blurring, so the keyboard stays up for the next message.
    const deliver = (message: string) => {
        const out = wrap && !answering ? wrap(message) : message;
        if (onSend(attachments ? attachments.compose(out) : out, { dictated: dictatedDraft.current }) !== false) {
            dictatedDraft.current = false;
            setLargePaste(null);
            setText('');
            attachments?.clear();
            refocus();
        }
    };

    const send = () => {
        // Send during the pause countdown sends at once; otherwise Send while listening ends dictation and leaves the words in the box.
        if (dictation.state.sending) {
            dictation.sendNow();
            return;
        }
        if (dictating) {
            dictation.stop();
            return;
        }
        if (waitUpload) {
            setUploadTapped(true);
            return;
        }
        if (!canSend || preparing.current) return;
        if (pairFirst) {
            setAskedToPair(true);
            // Sent here, not through useAnnounce, so a second press speaks again.
            if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(t('mobileApp.noPc.send'));
            return;
        }
        const wait = answering ? null : prepare?.(message);
        if (!wait) {
            deliver(message);
            return;
        }
        preparing.current = true;
        setPrepareError(null);
        wait.then(
            () => {
                // Edited during the wait: the box now holds the message the person means, so it stays unsent.
                if (latest.current.trim() === message) deliver(message);
            },
            (e: unknown) => setPrepareError(e),
        ).finally(() => {
            preparing.current = false;
        });
    };

    const stop = () => {
        setStopping(true);
        onStop?.();
    };

    // While a reply runs, an empty draft has nothing to queue, so Stop stands alone; a waiting question keeps Send.
    // The pause countdown ran out: the words are in the box, so send them as a tap on Send would.
    useEffect(() => {
        if (!sendAfterDictation.current || dictating) return;
        sendAfterDictation.current = false;
        send();
    });
    const kind = actionKind({ running, hasContent, answering: !!answering });
    // A reply that is running with text to queue or a question to answer keeps a small Stop beside the word.
    const showStopToo = running && kind !== 'stop';
    const showVoice = !!onVoice && !dictating && !running && !hasContent && !answering && !disabledReason;
    const word = actionWordKey({ running, hasContent, answering: !!answering, stopping });
    // At 320 pt the word shrinks, never clips.
    const narrow = useWindowDimensions().width < 360;
    const sendLabel = dictation.state.sending ? t('mobileApp.dictation.sending') : answering ? t('composer.sendAnswer') : running && message ? t('composer.queue') : t('composer.send');
    const waitsForStart = starting && !answering && !disabledReason;
    const spoken = disabledReason ?? (waitsForStart ? t('composer.startingPlaceholder') : undefined) ?? placeholderText ?? (running ? t('composer.queueNext') : t('composer.placeholder'));
    // A placeholder can't draw the muted English half, so it shows the Arabic alone; screen readers get both.
    // A blocked box leaves it empty: the hint line below carries the reason in full.
    // A reason with a tap target reads inside the dimmed box; any other shows under it.
    // The full start-up sentence wraps on a phone, and the box would shrink as GAIA gets ready; the waiting rows say the rest.
    const placeholder = disabledReason && !onDisabledPress ? '' : bracketParts(waitsForStart ? t('composer.starting') : spoken)[0];

    return (
        <View onLayout={(e) => sized('all', e.nativeEvent.layout.height)} testID="composer">
        <Stack gap="sm" paddingX="gutter" paddingY="md">
            {tooLong ? (
                <Presence show kind="height">
                    <Notice
                        tone="danger"
                        title={t('composer.tooLong', {
                            sent: sent.length.toLocaleString(),
                            max: MAX_MESSAGE_CHARS.toLocaleString(),
                        })}
                        message={t('composer.tooLongHint')}
                        testID="composer-too-long"
                    />
                </Presence>
            ) : null}
            {filesScroll ? null : refusedNotice}
            {offerPaste ? (
                <Presence show kind="height">
                    <Notice tone="info" message={t('composer.pasteLines', { n: largePaste.lines })} testID="composer-paste-offer">
                        <Row gap="sm" wrap stack>
                            <Button variant="secondary" size="sm" label={t('composer.pasteAttach')} onPress={() => void attachPaste()} shrink={false} testID="composer-paste-attach" />
                            <Button variant="ghost" size="sm" label={t('composer.pasteKeep')} onPress={() => setLargePaste(null)} shrink={false} testID="composer-paste-keep" />
                        </Row>
                    </Notice>
                </Presence>
            ) : null}
            {prepareError ? (
                <Presence show kind="height">
                    <PrepareNotice error={prepareError} />
                </Presence>
            ) : null}
            {uploadTapped && attachments?.uploading ? (
                <Presence show kind="height">
                    <Notice tone="info" message={t('composer.waitUpload')} testID="composer-wait-upload" />
                </Presence>
            ) : null}
            {voiceTapped && showVoice ? (
                <Presence show kind="height">
                    <Notice tone="info" message={t('composer.starting')} testID="composer-voice-starting" />
                </Presence>
            ) : null}
            {pairFirst && askedToPair ? (
                <Presence show kind="height">
                    <Notice
                        tone="info"
                        message={t('mobileApp.noPc.send')}
                        action={{ label: t('mobileApp.noPc.pair'), onPress: () => void openPairing() }}
                        testID="composer-needs-pc"
                    />
                </Presence>
            ) : null}
            {micShown && speechGate.blocked ? <SpeechUnavailableNotice message={speechGate.blocked.message} language={speechGate.blocked.language} onDismiss={speechGate.dismiss} /> : null}
            {micShown ? <DictationNotice control={dictation} micFailure={micFailure} onDismissMicFailure={() => setMicFailure(null)} onRetry={toggleDictation} /> : null}
            {disabledReason ? null : <SkillMenu value={text} onPick={(name) => setText(pickSkillCommand(text, name))} />}
            <DictationSurface recording={dictating}>
                <Stack gap="xs">
                    {attachments ? <AttachmentChips key={attachments.box} attachments={attachments} seedRemove={seedRemoveAttachment} maxHeight={chipsMax} sizes={chipSizes} lead={filesScroll ? refusedNotice : undefined} /> : null}
                    <Swap keyed={dictating}>
                    {dictating ? (
                        <Pressable
                            onPress={() => {
                                voiceStep('dictation.tap', 'field');
                                focusOnMount.current = true;
                                dictation.stop();
                            }}
                            accessibilityLabel={t('composer.message')}
                            testID="dictation-field"
                        >
                            <LiveText text={text} committed={dictation.state.committed} partial={dictation.state.partial} />
                        </Pressable>
                    ) : (
                        <TapWhenDisabled onPress={disabledReason ? onDisabledPress : undefined}>
                        <View onLayout={(e) => sized('text', e.nativeEvent.layout.height)} testID="composer-text">
                        <TextField
                            value={text}
                            onChangeText={typed}
                            placeholder={placeholder}
                            accessibilityHint={spoken}
                            hint={onDisabledPress ? undefined : disabledReason}
                            accessibilityLabel={t('composer.message')}
                            multiline
                            maxLines={MAX_LINES}
                            maxHeight={fieldMax}
                            disabled={!!disabledReason}
                            bare
                            inputRef={fieldRef}
                            onFocus={() => setAppActivity({ composerFocused: true })}
                            onBlur={() => setAppActivity({ composerFocused: false })}
                            autoFocus={dictated || startFocused}
                            maxFontSizeMultiplier={INPUT_MAX_FONT_SCALE}
                            testID="composer-input"
                        />
                        </View>
                        </TapWhenDisabled>
                    )}
                    </Swap>
                    {hasOptionChips(options) && options ? (
                        <Presence show kind="height" style={{ marginVertical: -TARGET_PAD }}>
                            <OptionChips options={options} />
                        </Presence>
                    ) : null}
                    <Row gap="sm" align="center">
                        <View style={FIXED}>
                            {attachments || options ? (
                                <AttachButton attach={{ onPick: attachments?.add, onError: attachments?.addFailed, unavailable: disabledReason ?? (starting ? t('composer.starting') : undefined) }} options={options} initialOpen={attachMenu?.open} showPaste={attachMenu?.paste} />
                            ) : null}
                        </View>
                        {micShown ? (
                            <View style={FIXED}>
                                <DictateButton phase={checking && dictation.state.phase === 'idle' ? 'opening' : dictation.state.phase} onPress={toggleDictation} disabled={!!disabledReason} autoSend={autoSend} />
                                {dictation.state.phase === 'listening' ? (
                                    <>
                                        <LevelMeter level={dictation.level} />
                                        <DictationTimer startedAt={dictation.state.startedAt} />
                                    </>
                                ) : null}
                            </View>
                        ) : null}
                        <View style={CHIPS} testID="composer-controls" onLayout={(e) => setChipsWidth(e.nativeEvent.layout.width)}>
                            <ScrollFade
                                testID="composer-controls-scroll"
                                background={colors.bgCard}
                                showsHorizontalScrollIndicator={false}
                                keyboardShouldPersistTaps="handled"
                                scrollEnabled={chipsContent > chipsWidth + 1}
                                contentContainerStyle={CHIPS_CONTENT}
                                onContentSizeChange={setChipsContent}
                            >
                                <ChipFitContext.Provider value={chipFit}>
                                    <View style={LEFT}>
                                        <TalkBackChip />
                                        {leftControls}
                                    </View>
                                    <View style={GROUP}>{rightControls}</View>
                                </ChipFitContext.Provider>
                            </ScrollFade>
                        </View>
                        <View style={FIXED} testID="composer-actions">
                            {showStopToo ? (
                                <IconButton
                                    variant="danger"
                                    icon={Square}
                                    label={stopping ? t('composer.stopping') : t('composer.stop')}
                                    onPress={stop}
                                    disabled={stopping}
                                    testID="composer-stop"
                                />
                            ) : null}
                            {showVoice ? (
                                <IconButton variant="primary" icon={AudioLines} label={t('voice.open')} onPress={starting ? () => setVoiceTapped(true) : onVoice} testID="composer-voice" />
                            ) : kind === 'stop' ? (
                                <ActionButton
                                    variant="danger"
                                    icon={Square}
                                    label={t.bare(word)}
                                    accessibilityLabel={stopping ? t('composer.stopping') : t('composer.stop')}
                                    onPress={stop}
                                    disabled={stopping}
                                    dense={narrow}
                                    testID="composer-stop"
                                />
                            ) : (
                                <SendCountdown active={dictation.state.sending} hold={dictationHold}>
                                    <ActionButton
                                        icon={ArrowUp}
                                        label={t.bare(word)}
                                        accessibilityLabel={sendLabel}
                                        onPress={send}
                                        disabled={!canSend && !dictating && !waitUpload}
                                        dense={narrow}
                                        testID="composer-send"
                                    />
                                </SendCountdown>
                            )}
                        </View>
                    </Row>
                </Stack>
            </DictationSurface>
            <SendingSoonLine show={dictation.state.sending} reduced={dictationHold?.reduced} />
            {mic.element ? (
                <MicModal onClose={mic.dismiss}>{mic.element}</MicModal>
            ) : null}
        </Stack>
        </View>
    );
}

function PrepareNotice({ error }: { error: unknown }) {
    const t = useT();
    const failure = plainFailure(t, 'composer.researchSkillsUnavailable', {}, error);
    return (
        <Notice
            tone="danger"
            message={failure.text}
            detail={failure.detail}
            testID="composer-research-skills"
        />
    );
}

/** Makes the whole read-only box a tap target; without `onPress` it is the field as it was. */
function TapWhenDisabled({ onPress, children }: { onPress?: () => void; children: ReactNode }) {
    if (!onPress) return <>{children}</>;
    return (
        <RNPressable onPress={onPress} accessible={false} testID="composer-disabled-tap">
            <View pointerEvents="none">{children}</View>
        </RNPressable>
    );
}
