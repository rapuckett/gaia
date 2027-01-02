// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { nextToSend } from '@webui/utils/messageQueue';
import { withStarter } from '@webui/components/tryChips.core';
import { bracketParts } from '@webui/i18n/registry';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Keyboard, Platform, useWindowDimensions, View, type ScrollView, TextInput } from 'react-native';

import type { PermissionMode } from '@/api/client.types';
import { isStarting, useAgentDownload, useAgentPrograms, useDocuments, useGaiaClient, useMemorySettings, useModelDisplayName, useSetFlagshipAgent, useStartScreen, useSystemStatus } from '@/data';
import { useStatusHealth } from '@/data/queries';
import { FlagshipAgentBanner } from '@/features/banners/FlagshipAgentBanner';
import { FeaturesChangedNotice, HarnessNotice } from '@/features/banners/HarnessNotice';
import { ModelNotices } from '@/features/model/ModelNotices';
import { AgentChip, Composer, FolderChip, PermissionChip, useAttachments, useComposerQueue, useResearch, useRunsOn, type ComposerOptions } from '@/features/composer';
import type { Attachment } from '@/features/composer/useAttachments';
import { draftWithEdited, NEW_CHAT, takeFirst, useComposerQueueStore } from '@/features/composer/composerQueue';
import { carryCursorTo } from '@/features/composer/keepKeyboard';
import { parseSavedMode, stricterMode } from '@/features/composer/newChatChoices';
import { takeReturnedMode, useNewChatLine } from '@/features/composer/newChatLine';
import { useNextChatDocs } from '@/features/documents';
import { useKeyboardUp } from '@/features/chat/header/useKeyboardUp';
import { QUEUE_ROOM, QueuedMessages, showsCards } from '@/features/composer/QueuedMessages';
import { OnPhoneChip } from '@/features/composer/OnPhoneChip';
import { downloadedModel, hydrateOfflineStore, offlineEngineAvailable, useOfflineStore } from '@/features/offline/offlineStore';
import { startPhoneChat, useNextChatPlace } from '@/features/offline/placeSwitch';
import { usePhoneWarmUp } from '@/features/offline/usePhoneWarmUp';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { agentName } from '@/features/settings/panes/model/agentText';
import { openSettings } from '@/features/settings/openSettings';
import { useReachToSend } from '@/features/setup/gateReach';
import { focusNode } from '@/features/setup/setupScroll';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useInDemo } from '@/state/demo';
import { holdStartup } from '@/state/startupHold';
import { useLastChatStore } from '@/state/lastChat';
import { readNewChatDraft, writeNewChatDraft } from '@/state/newChatDraft';
import { useNewChatReset } from '@/state/newChatReset';
import { useRouteNoticeStore } from '@/state/routeNotice';
import { AnimatedRow, AnimatedRows, Collapse, Disclosure, Notice, Presence, ProgressLine, Row, Screen, Stack, Surface, Swap, Text, useMotion, useTheme } from '@/ui';
import { DotGrid, type DimRect, type DotGridHandle } from '@/ui/controls/DotGrid';

import { AgentFallbackLine } from './AgentFallbackLine';
import { downloadableAgent, fallbackAgent } from './agentFallback';
import { AgentRecovery } from './AgentRecovery';
import { DocumentBriefCard } from './DocumentBriefCard';
import { LibraryDocuments } from './LibraryDocuments';
import { FadeAway } from './FadeAway';
import { greetingKey } from './greeting';
import { QuickTour } from './QuickTour';
import { endQuickTour, useQuickTourStore } from './quickTour';
import { setupError } from './setupFailed';
import { saveNewChatRoom, useNewChatRoomStore } from './newChatRoom';
import { GreetingRoom, greetingFit } from './GreetingRoom';
import { StartEyes } from './StartEyes';
import { showWarmUp } from './starting';
import { TryChips } from './TryChips';
import { useAssistantNotice, useFirstSend } from './useNewChat';
import { useNewChatSender } from './useNewChatSender';
import { usePageSwitches } from './usePageSwitches';
import { usePcWarmUp } from './usePcWarmUp';
import { useReadableWait } from './useReadableWait';
import { useSecondTick } from './useSecondTick';
import { warmUpLine, warmUpProgress } from './warmUp';

// How long the starter row holds its space for the PC's tasks.
const STARTERS_WAIT_MS = 3_000;
// The warm-up line's height at normal text size: one caption line, a gap and the bar.
const WARM_UP_ROOM = 28;
// What the PC's parts usually add, kept until this phone has once measured it: the folder row, a gap and a second row of chips.
const PC_PARTS_ROOM = 80;
// How long "All chats now use Full-featured." stays up.
const DONE_NOTE_MS = 4_000;

export interface NewChatScreenProps {
    // Opens the chat once its first message is under way.
    onOpen: (sessionId: string) => void;
    /** Calls back once this page is no longer the one on screen; without it, opening the chat counts as leaving. */
    onLeft?: (then: () => void) => () => void;
    // Opens the document library, to choose what the new chat searches.
    onChooseDocuments: () => void;
    initialText?: string;
    // A skill's prompt goes in the box under any unsent draft; a new `id` adds it again.
    prompt?: { id: string; text: string };
    /** Starts with the folder picker open (developer gallery). */
    initialPicking?: boolean;
    /** Starts with the Internet chip off (developer gallery). */
    initialInternetOff?: boolean;
    /** Starts in this mode, as picked by hand (developer gallery). */
    initialMode?: PermissionMode;
    /** Starts with the line a turned-down Send leaves (developer gallery). */
    initialSendRefused?: boolean;
    /** With no PC, starts with the pair line shown, as after one Send press (developer gallery). */
    initialAskedToPair?: boolean;
    /** Starts with these files attached (developer gallery). */
    initialFiles?: readonly Attachment[];
}

export function NewChatScreen({ onOpen, onLeft, onChooseDocuments, initialText = '', prompt, initialPicking, initialInternetOff, initialMode, initialSendRefused, initialAskedToPair, initialFiles }: NewChatScreenProps) {
    const t = useT();
    const statusRead = useSystemStatus();
    const status = statusRead.data;
    const client = useGaiaClient();
    // Looking around before pairing: the screen shows, and everything that reads from or sends to the PC waits.
    const pcMissing = client === null;
    const startQuery = useStartScreen();
    const startScreen = startQuery.data;
    // A start screen that never answers must not leave the starter row blank for good.
    const [startSlow, setStartSlow] = useState(false);
    const reach = useReachToSend();
    useEffect(() => {
        if (reach !== 'answered') return undefined;
        const timer = setTimeout(() => setStartSlow(true), STARTERS_WAIT_MS);
        return () => clearTimeout(timer);
    }, [reach]);
    const attachments = useAttachments();
    // New chat chosen while this screen is open: attached files go, as on the desktop.
    const resetRequests = useNewChatReset((s) => s.count);
    const clearAttachments = attachments.clear;
    const restoreAttachment = attachments.restore;
    useEffect(() => {
        initialFiles?.forEach((file, at) => restoreAttachment(file, at));
    }, [initialFiles, restoreAttachment]);
    const seenResets = useRef(resetRequests);
    useEffect(() => {
        if (seenResets.current === resetRequests) return;
        seenResets.current = resetRequests;
        clearAttachments();
    }, [resetRequests, clearAttachments]);
    const research = useResearch(null);
    // Where this chat will run: the PC, or a model on this phone. Only a pick moves it, except that with no PC to reach and
    // a model already on the phone, it starts on the phone, and the chip says so.
    const router = useRouter();
    const engine = offlineEngineAvailable();
    const pcLost = useStatusHealth().lost;
    const nextPlace = useNextChatPlace();
    const downloaded = useOfflineStore((s) => (engine ? downloadedModel(s) : null));
    useEffect(() => {
        if (!engine) return;
        void hydrateOfflineStore();
        useOfflineStore.getState().followDownloads();
    }, [engine]);
    const phoneModel = !engine ? null : nextPlace.chosen ? nextPlace.phone : pcMissing || pcLost ? downloaded : null;
    const onPhone = phoneModel !== null;
    // The first message's model starts loading now, not when it is sent.
    usePhoneWarmUp(phoneModel);
    usePcWarmUp(!onPhone && !pcLost && reach === 'answered');
    const runsOn = useRunsOn({ place: { where: 'newChat', model: phoneModel } });
    // The chat doesn't exist yet: these are applied as it is made.
    const queue = useComposerQueue(null);
    const inLine = queue.held.length > 0;
    const { switches, ownMode, change, press, setCountingDown, setOpening, settleMode, meetMode, claim, takeBack, isOurs, begin, made, sent } = usePageSwitches(inLine, { internet: !initialInternetOff, ...(initialMode && { mode: initialMode }) });
    const { private: isPrivate, internet, mode } = switches;
    const setPrivate = (on: boolean) => change({ private: on });
    const setInternet = (on: boolean) => change({ internet: on });
    // A Send the page turned down, said beside the box until the person does something about it.
    const [sendRefused, setSendRefused] = useState(!!initialSendRefused);
    const setMode = (next: PermissionMode) => {
        setSendRefused(false);
        change({ mode: next });
    };
    const memory = useMemorySettings();
    // What the PC adds to this screen comes in together, once, so the greeting moves at most once.
    const documentsQuery = useDocuments();
    const [pcParts, setPcParts] = useState(false);
    const [examplesShown, setExamplesShown] = useState(false);
    const partsIn = !pcMissing && reach === 'answered' && (startSlow || ![startQuery, memory, documentsQuery].some((q) => q.isPending));
    // Examples on screen fade out before the PC's tasks come in, so the two are never over each other.
    const examplesLeaving = partsIn && !pcParts && examplesShown && !!startScreen;
    if (partsIn && !pcParts && !examplesLeaving) setPcParts(true);
    // At launch "Starting GAIA…" stays over them until they are in and their fade is over.
    const partsPending = !pcParts && !pcMissing && !onPhone && reach === 'answered';
    const { duration } = useMotion();
    useEffect(() => {
        if (!examplesLeaving) return undefined;
        const timer = setTimeout(() => setPcParts(true), duration.fast);
        return () => clearTimeout(timer);
    }, [examplesLeaving, duration.fast]);
    useLayoutEffect(() => {
        if (!partsPending) return undefined;
        const release = holdStartup();
        return () => release(duration.standard);
    }, [partsPending, duration.standard]);
    const memoryOff = !memory.isError && memory.data?.memory_enabled === false;
    // With memory off the switch is disabled and reads off, so a choice made earlier can't stay in force unseen.
    // Messages already waiting keep the Private they were written under.
    const makePrivate = isPrivate && (!memoryOff || inLine);
    const privateOption: ComposerOptions['private'] = {
        on: makePrivate,
        onChange: setPrivate,
        disabled: memoryOff && !makePrivate,
        memory: !pcParts ? undefined : memoryOff ? 'off' : memory.isError ? 'unknown' : memory.data ? 'on' : undefined,
        note: memoryOff ? t('composer.memoryOffTitle') : memory.isError ? t('composer.memoryUnknownTitle') : undefined,
    };
    const documents = pcParts ? documentsQuery.data?.documents : undefined;
    const attachedIds = useNextChatDocs((s) => s.ids);
    const holdDocuments = useNextChatDocs((s) => s.add);
    const dropDocument = useNextChatDocs((s) => s.remove);
    const { space } = useTheme();
    const { hold: holdInLine, holdForStart: waitForStart } = queue;
    const hold = useCallback(
        (text: string) => {
            claim(makePrivate);
            holdInLine(text);
        },
        [claim, makePrivate, holdInLine],
    );
    const holdForStart = useCallback(
        (text: string) => {
            claim(makePrivate);
            waitForStart(text);
        },
        [claim, makePrivate, waitForStart],
    );
    const inDemo = useInDemo();
    const tourDue = useQuickTourStore((s) => s.status === 'due');
    const sender = useNewChatSender(() => begin(memoryOff));
    const { state, setText, submit, sendWaiting, settled } = useFirstSend(
        {
            ...sender,
            createSession: () => sender.createSession().finally(made),
            takeHeld: () => {
                // What the other page put in line stays there, for a chat of its own.
                if (!isOurs()) return [];
                const texts = sender.takeHeld();
                takeBack();
                return texts;
            },
            carryDraft: (sessionId, text) => {
                // Text with files attached stays with its files.
                if (attachments.items.length > 0 || attachments.similar.length > 0) return false;
                useComposerQueueStore.setState((s) => ({ drafts: { ...s.drafts, [sessionId]: text } }));
                return true;
            },
        },
        initialText,
    );
    // The chat is made and its screen is coming: this page stays as it is until that shows.
    const opened = state.open !== null;
    useEffect(() => setOpening(opened), [opened, setOpening]);
    // What the footer may take, and the parts of it that never shrink.
    const [footerSpace, setFooterSpace] = useState({ room: 0, footer: 0, undo: 0, lede: 0, greeting: 0, notices: 0 });
    const spaceIs = (part: keyof typeof footerSpace, height: number) => setFooterSpace((s) => (s[part] === height ? s : { ...s, [part]: height }));
    // The greeting shows whole or not at all once the keyboard or the waiting cards take its room.
    const keyboardUp = useKeyboardUp();
    const crowded = footerSpace.room > 0 && (keyboardUp || showsCards(queue.held));
    const fit = crowded ? greetingFit({ body: footerSpace.room - footerSpace.footer, text: footerSpace.greeting, top: space.xl + (footerSpace.notices > 0 ? footerSpace.notices + space.lg : 0) }) : 'all';
    const current = useMemo(() => ({ held: queue.held, isPrivate: makePrivate, internet, mode }), [queue.held, makePrivate, internet, mode]);
    const [shown, setShown] = useState(current);
    if (!opened && shown !== current) setShown(current);
    const assistant = useAssistantNotice();
    const routeNotice = useRouteNoticeStore((s) => s.notice);
    const dismissRouteNotice = useRouteNoticeStore((s) => s.dismiss);
    const [detailsOpen, setDetailsOpen] = useState(false);

    // Messages sent while GAIA is still starting, or the PC can't be reached, wait in line, then go out on their own.
    const starting = isStarting(status);
    // Known only once the PC answers, so a chat isn't made, and maybe made twice, over a line that may be down.
    const away = reach !== 'answered';
    const waits = starting || away;
    // While the chosen agent can't start a send would only fail: the text stays in the box, and nothing is held or queued.
    // The PC runs one agent program for every chat, so using the available one is saved only when the person taps Use Full-featured.
    const chosenProblem = assistant.agentProblem;
    const programs = useAgentPrograms().data;
    const saveAgent = useSetFlagshipAgent();
    const [switched, setSwitched] = useState(false);
    const [switchError, setSwitchError] = useState<{ text: string; detail?: string } | null>(null);
    const [heldForSwitch, setHeldForSwitch] = useState(0);
    const [doneNote, setDoneNote] = useState<'switched' | 'downloaded' | null>(null);
    const [agentDownloaded, setAgentDownloaded] = useState(false);
    const useButton = useRef<ComponentRef<typeof View>>(null);
    const fallback = fallbackAgent(chosenProblem, programs);
    const handled = switched || agentDownloaded;
    const agentProblem = fallback || handled ? null : chosenProblem;
    const downloadable = fallback ? downloadableAgent(programs) : null;
    // The download finished: ask the start screen again, so Send works with the chosen agent. Nothing is saved.
    const agentDownload = useAgentDownload(() => {
        setAgentDownloaded(true);
        setDoneNote('downloaded');
        assistant.retry();
    });
    const { follow: followDownload } = agentDownload;
    const followed = useRef(false);
    useEffect(() => {
        if (!programs || !downloadable || followed.current) return;
        followed.current = true;
        followDownload(programs.download);
    }, [programs, downloadable, followDownload]);
    const useFallback = useCallback(() => {
        setSwitchError(null);
        saveAgent.mutate('gaiapy', {
            onSuccess: () => {
                setSwitched(true);
                setDoneNote('switched');
                assistant.retry();
            },
            onError: (err) => setSwitchError(describeHttpFailure(err, t)),
        });
    }, [saveAgent, assistant, t]);
    const [keptForAgent, setKeptForAgent] = useState(false);
    // The tour talks about attaching, Cloud and Private, so it waits for a PC that has all three to hand.
    const tourAvailable = pcParts && !pcMissing && !pcLost && !away && !onPhone && !inDemo && !state.sending && !opened && queue.held.length === 0;
    const tourShown = tourAvailable && tourDue;
    // The card is the way out of a dead end: keep it, buttons and all, above the composer as it appears or grows.
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const showCard = useCallback(() => {
        requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
    }, []);
    if (keptForAgent && agentProblem === null) setKeptForAgent(false);
    const [attention, setAttention] = useState(0);
    const attendToCard = useCallback(() => {
        showCard();
        setAttention((n) => n + 1);
    }, [showCard]);
    const edit = (text: string) => {
        setSendRefused(false);
        setText(text);
    };
    const send = useCallback(
        (message: string) => {
            // Held until Use Full-featured is tapped: the text stays and the line points at the button.
            if (fallback && !handled && !phoneModel) {
                setHeldForSwitch((n) => n + 1);
                showCard();
                return false;
            }
            if (agentProblem && !phoneModel) {
                setKeptForAgent(true);
                // The keyboard shrinks the body and hides the card: close it, then bring the card back once the body has grown.
                if (Keyboard.isVisible()) {
                    const hidden = Keyboard.addListener('keyboardDidHide', () => {
                        hidden.remove();
                        showCard();
                    });
                    Keyboard.dismiss();
                }
                showCard();
                return false;
            }
            if (phoneModel) {
                // A new chat on this phone: the message goes to its engine and nothing to the PC.
                setText('');
                useNextChatPlace.getState().clear();
                startPhoneChat(router, phoneModel, message);
                return;
            }
            // The text stays in the box: what the chip said when Send was pressed no longer holds.
            const refused = !opened && !press();
            setSendRefused(refused);
            if (refused) {
                // Android reads the notice by itself; spoken here so a second refusal is heard too.
                if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(t('mobileApp.newChat.modeChanged'));
                return false;
            }
            useNextChatPlace.getState().clear();
            // The first empty chat is over.
            if (tourShown) endQuickTour();
            if (waits && !opened) holdForStart(message);
            else void submit(message, hold);
        },
        [agentProblem, fallback, handled, showCard, waits, opened, press, submit, hold, holdForStart, phoneModel, router, setText, tourShown, t],
    );
    // A held Send moves screen-reader focus to the button; sighted people get the button's re-fade.
    useEffect(() => {
        if (heldForSwitch === 0) return;
        focusNode(useButton.current);
    }, [heldForSwitch]);
    const waiting = nextToSend(queue.held) !== undefined;
    const making = useNewChatLine((s) => s.making.length > 0);
    useEffect(() => {
        if (!doneNote) return undefined;
        const timer = setTimeout(() => setDoneNote(null), DONE_NOTE_MS);
        return () => clearTimeout(timer);
    }, [doneNote]);
    useEffect(() => {
        // Status unknown is not "started": a waiting message waits for GAIA's answer.
        if (waits || !status || making || state.sending || !waiting) return;
        void sendWaiting(takeFirst);
    }, [waits, status, making, state.sending, waiting, sendWaiting]);

    // Text in the box means the person started here, so the launch restore must not move them.
    const hasText = state.text !== '';
    useEffect(() => {
        if (hasText) useLastChatStore.getState().markNewChatChosen();
    }, [hasText]);

    // The unsent text survives a restart; sending empties the box, which forgets it. The gallery's seeded text isn't kept.
    const pcId = useConnectionStore((s) => s.connection?.pcId);
    const keepDraft = initialText === '' && !!pcId;
    const [draftRead, setDraftRead] = useState(false);
    useEffect(() => {
        if (!keepDraft) return undefined;
        let live = true;
        void readNewChatDraft(pcId).then((saved) => {
            if (!live) return;
            let taken = false;
            setText((current) => {
                taken = !current;
                return current || saved.text;
            });
            const writtenIn = taken ? parseSavedMode(saved.mode) : null;
            if (writtenIn) settleMode(writtenIn);
            setDraftRead(true);
        });
        return () => {
            live = false;
        };
    }, [keepDraft, pcId, setText, settleMode]);
    // A message whose chat is still being made is in no other place yet, so quitting now must bring it back.
    const draftText = state.unplaced === null ? state.text : draftWithEdited(state.unplaced, state.text);
    // Text only typed follows the PC's setting unless a mode was picked for it; a message already sent goes with the mode it was sent in.
    const sentFromBox = state.unplaced !== null;
    const draftMode = useCallback(() => (sentFromBox && isOurs() ? mode : ownMode), [sentFromBox, isOurs, mode, ownMode]);
    useEffect(() => {
        if (keepDraft && draftRead) writeNewChatDraft(pcId, draftText, draftMode());
    }, [keepDraft, draftRead, pcId, draftText, draftMode]);
    // Texts that can't wait in line any more come back to the box.
    const { draft: returned, setDraft: setReturned } = queue;
    useEffect(() => {
        // The other start page may have taken them just now.
        if (!keepDraft || !draftRead || !returned || !useComposerQueueStore.getState().drafts[NEW_CHAT]) return;
        // Saved here before it is dropped there, so quitting in between loses nothing.
        const writtenIn = takeReturnedMode();
        const boxMode = draftMode();
        const meets = draftText !== '' && boxMode !== null && writtenIn !== null;
        writeNewChatDraft(pcId, draftWithEdited(returned, draftText), meets ? stricterMode(boxMode, writtenIn) : (boxMode ?? writtenIn));
        setText((current) => draftWithEdited(returned, current));
        if (meets) meetMode(writtenIn);
        else if (writtenIn) settleMode(writtenIn);
        setReturned('');
    }, [keepDraft, draftRead, returned, pcId, draftText, draftMode, setText, setReturned, settleMode, meetMode]);

    useEffect(() => {
        if (!state.open) return undefined;
        const stop = onLeft?.(settled);
        carryCursorTo(state.open);
        onOpen(state.open);
        if (!stop) settled();
        return stop;
    }, [state.open, onOpen, onLeft, settled]);
    // The next new chat starts with the defaults again, and in the PC's start mode.
    const [openedChat, setOpenedChat] = useState<string | null>(null);
    if (state.open && state.open !== openedChat) {
        setOpenedChat(state.open);
        sent();
    }

    const promptId = prompt?.id;
    const promptText = prompt?.text;
    useEffect(() => {
        if (promptText) setText((draft) => (draft.trim() ? `${draft}\n\n${promptText}` : promptText));
    }, [promptId, promptText, setText]);

    const lastExample = useRef('');
    const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
    const fillExample = useCallback(
        (example: string) => {
            setText((draft) => withStarter(draft, lastExample.current, example));
            lastExample.current = example;
            inputRef.current?.focus();
        },
        [setText],
    );

    const briefCard = startScreen?.cards.find((c) => c.skill === 'document-brief');
    const indexed = (documents ?? []).filter((d) => d.indexing_status === 'complete');
    // Same as the web UI's first-task pick: the prompt goes out at once, or waits in the box when it needs a subject.
    const askAboutDocuments = () => {
        if (!briefCard) return;
        holdDocuments(indexed.map((d) => d.id));
        if (briefCard.needs_input || send(briefCard.prompt) === false) setText(briefCard.prompt);
    };
    const briefShown = !!briefCard && indexed.length > 0 && !state.sending;
    // Examples on screen stay until the tasks replace them; only a PC that answers from the start keeps the row unseen for a moment.
    const starters = pcParts && startScreen ? 'tasks' : examplesShown || reach !== 'answered' || pcParts ? 'examples' : 'held';
    if (starters === 'examples' && !examplesShown) setExamplesShown(true);
    const { fontScale, width } = useWindowDimensions();
    const failedSetup = setupError(status);
    const now = useSecondTick(status?.warm_up?.state === 'warming' && reach === 'answered');
    const warming = showWarmUp(status) ? warmUpProgress(status?.warm_up, now - statusRead.dataUpdatedAt) : null;
    const modelName = useModelDisplayName();
    const warmUpText = useReadableWait(warming !== null ? warmUpLine(warming, t, modelName) : null);
    const [greeting, gloss] = bracketParts(t(greetingKey(new Date())));

    // The space under the greeting is kept as tall as it was when last complete, so nothing that comes in later moves the greeting.
    const layoutKey = `${t.locale}:${fontScale}:${Math.round(width)}`;
    const savedRoom = useNewChatRoomStore((s) => s.room);
    const keepsRoom = !pcMissing && !onPhone && !state.sending;
    const room = !keepsRoom ? undefined : savedRoom?.layout === layoutKey ? { minHeight: savedRoom.height } : pcParts ? undefined : { paddingBottom: PC_PARTS_ROOM * Math.min(fontScale, 2) };
    const restHeight = useRef(0);
    const complete = starters === 'tasks' && !inLine && !onPhone && !state.sending && state.error === null && routeNotice === null && failedSetup === null
        && assistant.problem === null && assistant.agentProblem === null && doneNote === null;
    const keepRoom = useCallback(() => {
        if (complete && restHeight.current > 0) saveNewChatRoom({ height: restHeight.current, layout: layoutKey });
    }, [complete, layoutKey]);
    useEffect(keepRoom, [keepRoom]);

    // Dots dim behind the greeting and composer, as on the desktop; padding matches its 40 and 24 px.
    const gridRef = useRef<DotGridHandle>(null);
    const greetingRef = useRef<DotGridHandle>(null);
    const composerRef = useRef<DotGridHandle>(null);
    const [dim, setDim] = useState<{ greeting: DimRect | null; composer: DimRect | null }>({ greeting: null, composer: null });
    const sending = state.sending;
    const greetingGone = fit === 'none';
    const measureDim = useCallback(() => {
        const grid = gridRef.current;
        if (!grid) return;
        grid.measureInWindow((gx: number, gy: number) => {
            const read = (view: DotGridHandle | null, pad: number, set: (r: DimRect | null) => void) => {
                if (!view) return set(null);
                view.measureInWindow((x: number, y: number, width: number, height: number) => {
                    if (!width) return set(null);
                    set({ x: Math.round(x - gx - pad), y: Math.round(y - gy), width: Math.round(width + pad * 2), height: Math.round(height) });
                });
            };
            const keep = (key: 'greeting' | 'composer') => (r: DimRect | null) =>
                setDim((d) => {
                    const o = d[key];
                    const same = o === r || (o && r && o.x === r.x && o.y === r.y && o.width === r.width && o.height === r.height);
                    return same ? d : { ...d, [key]: r };
                });
            read(sending || greetingGone ? null : greetingRef.current, 40, keep('greeting'));
            read(composerRef.current, 24, keep('composer'));
        });
    }, [sending, greetingGone]);
    useEffect(measureDim, [measureDim]);
    // The card is the way out of a dead end: keep it, buttons and all, above the composer as it appears or grows.
    const dimBehind = [dim.greeting, dim.composer].filter((r): r is DimRect => r !== null);

    return (
        <Screen
            keyboard="avoid"
            scroll
            scrollRef={scrollRef}
            scrollTestID="new-chat-scroll"
            fades
            footerBleed
            onRoom={(height) => spaceIs('room', height)}
            // On the phone, the PC's state has no bearing on the chat.
            {...(onPhone ? { banner: null } : {})}
            backdrop={<DotGrid ref={gridRef} dimBehind={dimBehind} onLayout={measureDim} />}
            header={<ScreenHeader />}
            footer={
                <View ref={composerRef} collapsable={false} onLayout={(e) => { spaceIs('footer', e.nativeEvent.layout.height); measureDim(); }} testID="new-chat-footer" style={{ flexShrink: 1, minHeight: 0 }}>
                    <View style={{ flexShrink: 1, minHeight: 0, pointerEvents: opened ? 'none' : 'auto' }}>
                        <QueuedMessages items={shown.held} onUndoHeight={(height) => spaceIs('undo', height)} spaceAbove={space.lg} replying={false} starting={waits} onRemove={(id) => { queue.remove(id); takeBack(); }} onEdit={(id) => { queue.edit(id, setText); takeBack(); inputRef.current?.focus(); }} onRestore={(item, index) => { claim(makePrivate); queue.reinsert(item, index); }} onRetry={queue.retry} />
                    </View>
                    <View onLayout={(e) => spaceIs('lede', e.nativeEvent.layout.height)}>
                    {onPhone ? (
                        <Presence show kind="height">
                            <Stack paddingX="lg" paddingY="xs">
                                <Notice tone="info" role="note" message={t('mobileApp.offline.lede')} testID="new-chat-phone-lede" />
                            </Stack>
                        </Presence>
                    ) : null}
                    <Presence show={sendRefused && !onPhone} kind="height">
                        <Stack paddingX="gutter" paddingY="xs">
                            <Notice tone="warning" message={t('mobileApp.newChat.modeChanged')} testID="new-chat-send-refused" />
                        </Stack>
                    </Presence>
                    </View>
                    <Composer
                        room={footerSpace.room > 0 ? footerSpace.room - footerSpace.undo - footerSpace.lede - (showsCards(shown.held) ? QUEUE_ROOM : 0) : undefined}
                        value={state.text}
                        inputRef={inputRef}
                        onChange={edit}
                        onSend={send}
                        onCountdown={setCountingDown}
                        starting={starting && !away && !onPhone && agentProblem === null}
                        disabledReason={onPhone ? undefined : agentProblem !== null ? t('mobileApp.composer.agentUnavailable') : undefined}
                        onDisabledPress={!onPhone && agentProblem !== null ? attendToCard : undefined}
                        attachments={pcMissing || onPhone ? undefined : attachments}
                        pairFirst={pcMissing && !onPhone}
                        initialAskedToPair={initialAskedToPair}
                        wrap={research.wrap}
                        prepare={research.prepare}
                        placeholder={fallback && !handled && !onPhone ? t.bare('mobileApp.newChat.agentFallback.placeholder') : research.placeholder}
                        options={onPhone ? { runsOn: runsOn.option } : pcMissing ? undefined : { research: research.option, internet: { kind: 'switch', on: shown.internet, onChange: setInternet }, private: { ...privateOption, on: shown.isPrivate }, runsOn: runsOn.option }}
                        leftControls={
                            onPhone ? (
                                <Presence show>
                                    <OnPhoneChip onPress={runsOn.open} onClear={() => useNextChatPlace.getState().choose(null)} />
                                </Presence>
                            ) : pcMissing ? undefined : (
                            <>
                                <PermissionChip mode={shown.mode} onChange={setMode} />
                            </>
                            )
                        }
                    />
                </View>
            }
        >
            <Stack gap="lg" paddingX="lg" paddingY="xl" flex={1} justify="center">
                {/* Measured with nothing in it too, when it must not add a gap of its own. */}
                <View onLayout={(e) => spaceIs('notices', e.nativeEvent.layout.height)} style={{ gap: space.lg, marginBottom: footerSpace.notices > 0 ? 0 : -space.lg }} testID="new-chat-notices">
                    {onPhone ? null : <HarnessNotice />}
                    {onPhone ? null : <FeaturesChangedNotice />}
                </View>
                {!state.sending && (
                    <AnimatedRows>
                        <GreetingRoom gone={fit === 'none'}>
                            <StartEyes text={state.text} crowded={fit !== 'all'} />
                            <View ref={greetingRef} collapsable={false} onLayout={(e) => { spaceIs('greeting', e.nativeEvent.layout.height); measureDim(); }} testID="new-chat-greeting-text">
                                <Stack gap="xs">
                                    <Text role="display" accessibilityRole="header">
                                        {greeting}
                                    </Text>
                                    {gloss !== undefined && (
                                        <Text role="caption" tone="secondary">
                                            {`\u200F${gloss}`}
                                        </Text>
                                    )}
                                </Stack>
                            </View>
                        </GreetingRoom>
                    </AnimatedRows>
                )}
                <QuickTour available={tourAvailable} onExample={fillExample} />
                <View style={room} testID="new-chat-rest">
                <View
                    onLayout={(e) => {
                        restHeight.current = Math.round(e.nativeEvent.layout.height);
                        keepRoom();
                    }}
                    testID="new-chat-rest-content"
                >
                <Stack gap="lg">
                {onPhone ? null : (
                    <>
                        <FlagshipAgentBanner />
                        <ModelNotices />
                    </>
                )}
                {failedSetup !== null && !onPhone && (
                    <Notice
                        tone="danger"
                        title={t('newChat.setupFailed.title')}
                        message={t('newChat.setupFailed.hint')}
                        detail={failedSetup}
                        action={{ label: t('newChat.setupFailed.choose'), onPress: () => openSettings('model') }}
                    />
                )}
                {pcParts && !state.sending && !pcMissing && !onPhone && (
                    <AnimatedRow>
                        <Row gap="sm" wrap align="start">
                            <FolderChip folder={startScreen?.working_folder} initialPicking={initialPicking} />
                            <AgentChip line />
                        </Row>
                    </AnimatedRow>
                )}
                {documents && !state.sending && !onPhone && (
                    <AnimatedRow>
                        <LibraryDocuments
                            documents={documents}
                            attachedIds={attachedIds}
                            onAttach={holdDocuments}
                            onRemove={dropDocument}
                            onChoose={onChooseDocuments}
                        />
                    </AnimatedRow>
                )}
                {briefShown && briefCard && !onPhone && (
                    <AnimatedRow>
                        <DocumentBriefCard count={indexed.length} onPress={askAboutDocuments} />
                    </AnimatedRow>
                )}
                {routeNotice !== null && (
                    <Notice
                        tone="info"
                        message={t(routeNotice)}
                        action={{ label: t('banner.dismiss'), onPress: dismissRouteNotice }}
                    />
                )}
                <Presence show={state.sending && state.opening !== null} kind="slideUp">
                    <Stack self="end" maxWidth="85%" testID="opening-message">
                        <Surface tone="userMsg" radius="lg" padding="md">
                            <Text role="body" dir="auto">
                                {state.opening}
                            </Text>
                        </Surface>
                    </Stack>
                </Presence>
                {state.error !== null && <Notice tone="danger" message={state.error} detail={state.errorDetail} />}
                {/* Messages in line need the room, and are what the person is working on. */}
                <Collapse show={!state.sending && !pcMissing && !starting && queue.held.length === 0} gap={space.lg} onSettled={measureDim}>
                    {/* The examples need no PC, so they show at once unless the PC's own tasks are about to. */}
                    <Swap keyed={starters}>
                        <FadeAway away={examplesLeaving && starters === 'examples'}>
                            <TryChips cards={starters === 'tasks' ? startScreen?.cards : undefined} leave={briefShown ? ['document-brief'] : undefined} pending={starters === 'held'} onPick={fillExample} />
                        </FadeAway>
                    </Swap>
                    {onPhone ? null : (
                        // Its space is kept with the examples: the line comes and goes within the first seconds.
                        <View style={{ marginTop: space.lg, minHeight: WARM_UP_ROOM * Math.min(fontScale, 2) }}>
                            <Presence show={warmUpText !== null}>
                                {warmUpText !== null ? <ProgressLine label={warmUpText} /> : null}
                            </Presence>
                        </View>
                    )}
                </Collapse>
                {fallback !== null && !handled && !state.sending && !onPhone ? (
                    <Presence show kind="height">
                        <AgentFallbackLine
                            available="gaiapy"
                            chosen="gaiacpp"
                            saving={saveAgent.isPending}
                            error={switchError}
                            onUse={useFallback}
                            held={heldForSwitch}
                            download={downloadable ? { sizeBytes: downloadable.sizeBytes, job: agentDownload.job, onStart: () => void agentDownload.start(), interrupted: agentDownload.interrupted, failure: agentDownload.failure } : undefined}
                            buttonRef={useButton}
                        />
                    </Presence>
                ) : null}
                {doneNote !== null ? (
                    <Presence show kind="height">
                        <View accessibilityLiveRegion="polite" testID="agent-fallback-done">
                            <Text role="label" tone="secondary">
                                {doneNote === 'downloaded'
                                    ? t.compose((say) => say('mobileApp.newChat.agentFallback.ready', { name: agentName('gaiacpp') }))
                                    : t.compose((say) => say('mobileApp.newChat.agentFallback.done', { available: agentName('gaiapy') }))}
                            </Text>
                        </View>
                    </Presence>
                ) : null}
                {agentProblem !== null && !onPhone && (
                    <View onLayout={showCard} testID="agent-recovery-slot">
                        <AgentRecovery problem={agentProblem} answeredAt={assistant.answeredAt} onRetry={assistant.retry} kept={keptForAgent} attention={attention} />
                    </View>
                )}
                {assistant.problem !== null && !onPhone && (
                    <Presence show kind="height">
                    <Stack gap="sm">
                        <Notice
                            tone="warning"
                            message={t('newChat.assistantUnavailable')}
                            action={{ label: t('newChat.tryAgain'), onPress: assistant.retry }}
                        />
                        <Disclosure
                            title={t('newChat.details')}
                            headerTestID="new-chat-details"
                            open={detailsOpen}
                            onToggle={() => setDetailsOpen((v) => !v)}
                        >
                            <Text role="caption" tone="secondary" mono selectable>
                                {assistant.problem}
                            </Text>
                        </Disclosure>
                    </Stack>
                    </Presence>
                )}
                </Stack>
                </View>
                </View>
            </Stack>
            {runsOn.sheet}
        </Screen>
    );
}
