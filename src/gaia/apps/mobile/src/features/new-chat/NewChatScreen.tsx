// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { withStarter } from '@webui/components/tryChips.core';
import { bracketParts } from '@webui/i18n/registry';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Keyboard, useWindowDimensions, View, type ScrollView, TextInput } from 'react-native';

import type { PermissionMode } from '@/api/client.types';
import { useAgentDownload, useAgentPrograms, useCreateSession, useDocuments, useGaiaClient, useMemorySettings, useModelDisplayName, useSetFlagshipAgent, useStartScreen, useSystemStatus } from '@/data';
import { useStatusHealth } from '@/data/queries';
import { FlagshipAgentBanner } from '@/features/banners/FlagshipAgentBanner';
import { FeaturesChangedNotice, HarnessNotice } from '@/features/banners/HarnessNotice';
import { ModelRestoreNotice } from '@/features/model/ModelRestoreNotice';
import { AgentChip, Composer, FolderChip, PermissionChip, useAttachments, useComposerQueue, useNextChatFolder, useResearch, useRunsOn, type ComposerOptions } from '@/features/composer';
import { useNextChatDocs } from '@/features/documents';
import { QueuedMessages } from '@/features/composer/QueuedMessages';
import { OnPhoneChip } from '@/features/composer/OnPhoneChip';
import { downloadedModel, hydrateOfflineStore, offlineEngineAvailable, useOfflineStore } from '@/features/offline/offlineStore';
import { startPhoneChat, useNextChatPlace } from '@/features/offline/placeSwitch';
import { usePhoneWarmUp } from '@/features/offline/usePhoneWarmUp';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { agentName } from '@/features/settings/panes/model/agentText';
import { openSettings } from '@/features/settings/openSettings';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useStartupHoldStore } from '@/state/startupHold';
import { useLastChatStore } from '@/state/lastChat';
import { useResearchStore } from '@/state/research';
import { readNewChatDraft, writeNewChatDraft } from '@/state/newChatDraft';
import { useNewChatReset } from '@/state/newChatReset';
import { usePcReach } from '@/state/pcReach';
import { useRouteNoticeStore } from '@/state/routeNotice';
import { AnimatedRow, AnimatedRows, Disclosure, IconButton, Notice, Presence, ProgressLine, Row, Screen, Stack, Surface, Swap, Text, useMotion } from '@/ui';
import { DotGrid, type DimRect, type DotGridHandle } from '@/ui/controls/DotGrid';
import { X } from '@/ui/icons';

import { AgentFallbackLine } from './AgentFallbackLine';
import { downloadableAgent, fallbackAgent } from './agentFallback';
import { AgentRecovery } from './AgentRecovery';
import { DocumentBriefCard } from './DocumentBriefCard';
import { LibraryDocuments } from './LibraryDocuments';
import { FadeAway } from './FadeAway';
import { greetingKey } from './greeting';
import { setupError } from './setupFailed';
import { saveNewChatRoom, useNewChatRoomStore } from './newChatRoom';
import { StartEyes } from './StartEyes';
import { showWarmUp, startingReason } from './starting';
import { TryChips } from './TryChips';
import { useAssistantNotice, useFirstSend } from './useNewChat';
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
    // Opens the document library, to choose what the new chat searches.
    onChooseDocuments: () => void;
    initialText?: string;
    // A skill's prompt goes in the box under any unsent draft; a new `id` adds it again.
    prompt?: { id: string; text: string };
    /** Starts with this opening message held until GAIA has started (developer gallery). */
    initialHeld?: string;
    /** Starts with the folder picker open (developer gallery). */
    initialPicking?: boolean;
    /** Starts with the Internet chip off (developer gallery). */
    initialInternetOff?: boolean;
    /** With no PC, starts with the pair line shown, as after one Send press (developer gallery). */
    initialAskedToPair?: boolean;
}

export function NewChatScreen({ onOpen, onChooseDocuments, initialText = '', prompt, initialHeld, initialPicking, initialInternetOff, initialAskedToPair }: NewChatScreenProps) {
    const t = useT();
    const statusRead = useSystemStatus();
    const status = statusRead.data;
    const createSession = useCreateSession();
    const client = useGaiaClient();
    // Looking around before pairing: the screen shows, and everything that reads from or sends to the PC waits.
    const pcMissing = client === null;
    const startQuery = useStartScreen();
    const startScreen = startQuery.data;
    // A start screen that never answers must not leave the starter row blank for good.
    const [startSlow, setStartSlow] = useState(false);
    const reach = usePcReach();
    useEffect(() => {
        if (reach !== 'answered') return undefined;
        const timer = setTimeout(() => setStartSlow(true), STARTERS_WAIT_MS);
        return () => clearTimeout(timer);
    }, [reach]);
    const attachments = useAttachments();
    // New chat chosen while this screen is open: attached files go, as on the desktop.
    const resetRequests = useNewChatReset((s) => s.count);
    const clearAttachments = attachments.clear;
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
    const [isPrivate, setPrivate] = useState(false);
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
        useStartupHoldStore.setState({ held: true });
        return () => void setTimeout(() => useStartupHoldStore.setState({ held: false }), duration.standard);
    }, [partsPending, duration.standard]);
    const memoryOff = !memory.isError && memory.data?.memory_enabled === false;
    // With memory off the switch is disabled and reads off, so a choice made earlier can't stay in force unseen.
    const makePrivate = isPrivate && !memoryOff;
    const privateOption: ComposerOptions['private'] = {
        on: makePrivate,
        onChange: setPrivate,
        disabled: memoryOff,
        memory: !pcParts ? undefined : memoryOff ? 'off' : memory.isError ? 'unknown' : memory.data ? 'on' : undefined,
        note: memoryOff ? t('composer.memoryOffTitle') : memory.isError ? t('composer.memoryUnknownTitle') : undefined,
    };
    const [mode, setMode] = useState<PermissionMode>('ask');
    const [internet, setInternet] = useState(!initialInternetOff);
    const documents = pcParts ? documentsQuery.data?.documents : undefined;
    const attachedIds = useNextChatDocs((s) => s.ids);
    const holdDocuments = useNextChatDocs((s) => s.add);
    const dropDocument = useNextChatDocs((s) => s.remove);
    const queue = useComposerQueue(null);
    const { state, setText, submit } = useFirstSend(
        {
            createSession: async () => {
                const folder = useNextChatFolder.getState().path;
                const session = await createSession.mutateAsync({ document_ids: useNextChatDocs.getState().ids, private: makePrivate, folders: folder ? [folder] : [] });
                useNextChatDocs.getState().clear();
                useNextChatFolder.getState().set(null);
                if (mode !== 'ask') await client?.setPermissionMode(session.id, mode);
                // Off before the first turn, so not even that one goes online.
                if (!internet) await client?.setInternet(session.id, false);
                return session;
            },
            deliver: (sessionId, text) => {
                useResearchStore.getState().adoptDraft(sessionId, text);
                return queue.deliver(sessionId, text);
            },
            flush: queue.flush,
            queueHeld: queue.queueHeld,
            takeHeld: () => queue.takeHeld().map((item) => item.text),
        },
        initialText,
    );
    const assistant = useAssistantNotice();
    const routeNotice = useRouteNoticeStore((s) => s.notice);
    const dismissRouteNotice = useRouteNoticeStore((s) => s.dismiss);
    const [detailsOpen, setDetailsOpen] = useState(false);

    // A message sent while GAIA is still starting waits here, then goes out on its own.
    const starting = startingReason(status, t) !== null;
    const [held, setHeld] = useState<{ text: string } | null>(initialHeld ? { text: initialHeld } : null);
    const sentHeld = useRef<{ text: string } | null>(null);
    const heldOpening = starting ? (held?.text ?? null) : null;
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
            useNextChatPlace.getState().clear();
            if (starting) setHeld({ text: message });
            else void submit(message, queue.hold);
        },
        [agentProblem, fallback, handled, showCard, starting, submit, queue.hold, phoneModel, router, setText],
    );
    // A held Send moves screen-reader focus to the button; sighted people get the button's re-fade.
    useEffect(() => {
        if (heldForSwitch === 0) return;
        const node = useButton.current ? findNodeHandle(useButton.current) : null;
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, [heldForSwitch]);
    useEffect(() => {
        if (!doneNote) return undefined;
        const timer = setTimeout(() => setDoneNote(null), DONE_NOTE_MS);
        return () => clearTimeout(timer);
    }, [doneNote]);
    useEffect(() => {
        // Status unknown is not "started": a held message waits for GAIA's answer.
        if (starting || !status || held === null || sentHeld.current === held) return;
        sentHeld.current = held;
        // Forgotten once sent, so a later restart of GAIA doesn't show it waiting again.
        void submit(held.text, queue.hold).then(() => setHeld((now) => (now === held ? null : now)));
    }, [starting, status, held, submit, queue.hold]);

    // Text in the box means the person started here, so the launch restore must not move them.
    const hasText = state.text !== '';
    useEffect(() => {
        if (hasText) useLastChatStore.getState().markNewChatChosen();
    }, [hasText]);

    // The unsent text survives a restart; sending empties the box, which forgets it. The gallery's seeded text isn't kept.
    const pcId = useConnectionStore((s) => s.connection?.pcId);
    const keepDraft = initialText === '' && !!pcId;
    const draftRead = useRef(false);
    useEffect(() => {
        if (!keepDraft) return undefined;
        let live = true;
        void readNewChatDraft(pcId).then((saved) => {
            if (live && saved) setText((current) => current || saved);
            if (live) draftRead.current = true;
        });
        return () => {
            live = false;
        };
    }, [keepDraft, pcId, setText]);
    const draftText = state.text;
    useEffect(() => {
        if (keepDraft && draftRead.current) writeNewChatDraft(pcId, draftText);
    }, [keepDraft, pcId, draftText]);

    useEffect(() => {
        if (state.open) onOpen(state.open);
    }, [state.open, onOpen]);
    // The next new chat starts with the internet on again.
    const [openedChat, setOpenedChat] = useState<string | null>(null);
    if (state.open && state.open !== openedChat) {
        setOpenedChat(state.open);
        setInternet(true);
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
    const complete = starters === 'tasks' && !onPhone && !state.sending && state.error === null && routeNotice === null && failedSetup === null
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
            read(sending ? null : greetingRef.current, 40, keep('greeting'));
            read(composerRef.current, 24, keep('composer'));
        });
    }, [sending]);
    useEffect(measureDim, [measureDim]);
    // The card is the way out of a dead end: keep it, buttons and all, above the composer as it appears or grows.
    const dimBehind = [dim.greeting, dim.composer].filter((r): r is DimRect => r !== null);

    return (
        <Screen
            keyboard="avoid"
            scroll
            scrollRef={scrollRef}
            footerBleed
            // On the phone, the PC's state has no bearing on the chat.
            {...(onPhone ? { banner: null } : {})}
            backdrop={<DotGrid ref={gridRef} dimBehind={dimBehind} onLayout={measureDim} />}
            header={<ScreenHeader />}
            footer={
                <View ref={composerRef} collapsable={false} onLayout={measureDim}>
                    {heldOpening !== null && (
                        <Stack paddingX="lg" testID="held-opening" accessibilityRole="list">
                            <Surface tone="secondary" radius="md" padding="sm" border>
                                <Stack gap="xs">
                                    <Row gap="sm" align="center">
                                        <Stack flex={1}>
                                            <Text role="ui" numberOfLines={2} dir="auto">
                                                {heldOpening}
                                            </Text>
                                        </Stack>
                                        <IconButton
                                            icon={X}
                                            size="sm"
                                            label={t('queue.removeAria', { text: heldOpening })}
                                            onPress={() => setHeld(null)}
                                            testID="held-opening-remove"
                                        />
                                    </Row>
                                    <Text role="caption" tone="secondary" accessibilityLabel={t('composer.heldLabel')}>
                                        {t('composer.heldUntilStarted')}
                                    </Text>
                                </Stack>
                            </Surface>
                        </Stack>
                    )}
                    <QueuedMessages items={queue.held} replying={false} onRemove={queue.remove} onEdit={(id) => { queue.edit(id); inputRef.current?.focus(); }} onRestore={queue.reinsert} onRetry={queue.retry} />
                    {onPhone ? (
                        <Presence show kind="height">
                            <Stack paddingX="lg" paddingY="xs">
                                <Notice tone="info" role="note" message={t('mobileApp.offline.lede')} testID="new-chat-phone-lede" />
                            </Stack>
                        </Presence>
                    ) : null}
                    <Composer
                        value={state.text}
                        inputRef={inputRef}
                        onChange={setText}
                        onSend={send}
                        // One message can wait for GAIA to start; the box opens again once it is sent or removed.
                        disabledReason={onPhone ? undefined : heldOpening !== null ? (startingReason(status, t) ?? undefined) : agentProblem !== null ? t('mobileApp.composer.agentUnavailable') : undefined}
                        onDisabledPress={!onPhone && heldOpening === null && agentProblem !== null ? attendToCard : undefined}
                        attachments={pcMissing || onPhone ? undefined : attachments}
                        pairFirst={pcMissing && !onPhone}
                        initialAskedToPair={initialAskedToPair}
                        wrap={research.wrap}
                        prepare={research.prepare}
                        placeholder={!onPhone && starting ? (startingReason(status, t) ?? undefined) : fallback && !handled && !onPhone ? t.bare('mobileApp.newChat.agentFallback.placeholder') : research.placeholder}
                        options={onPhone ? { runsOn: runsOn.option } : pcMissing ? undefined : { research: research.option, internet: { kind: 'switch', on: internet, onChange: setInternet }, private: privateOption, runsOn: runsOn.option }}
                        leftControls={
                            onPhone ? (
                                <Presence show>
                                    <OnPhoneChip onPress={runsOn.open} onClear={() => useNextChatPlace.getState().choose(null)} />
                                </Presence>
                            ) : pcMissing ? undefined : (
                            <>
                                <PermissionChip mode={mode} onChange={setMode} />
                            </>
                            )
                        }
                    />
                </View>
            }
        >
            <Stack gap="lg" paddingX="lg" paddingY="xl" flex={1} justify="center">
                {onPhone ? null : <HarnessNotice />}
                {onPhone ? null : <FeaturesChangedNotice />}
                {!state.sending && (
                    <AnimatedRows>
                        <StartEyes text={state.text} />
                        <View ref={greetingRef} collapsable={false} onLayout={measureDim}>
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
                    </AnimatedRows>
                )}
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
                        <ModelRestoreNotice />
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
                {state.sending && state.opening !== null && (
                    <Stack self="end" maxWidth="85%" testID="opening-message">
                        <Surface tone="userMsg" radius="lg" padding="md">
                            <Text role="body" dir="auto">
                                {state.opening}
                            </Text>
                        </Surface>
                    </Stack>
                )}
                {state.error !== null && <Notice tone="danger" message={state.error} detail={state.errorDetail} />}
                {!state.sending && !pcMissing && startingReason(status, t) === null && (
                    <AnimatedRow>
                        {/* The examples need no PC, so they show at once unless the PC's own tasks are about to. */}
                        <Swap keyed={starters}>
                            <FadeAway away={examplesLeaving && starters === 'examples'}>
                            <TryChips cards={starters === 'tasks' ? startScreen?.cards : undefined} leave={briefShown ? ['document-brief'] : undefined} pending={starters === 'held'} onPick={fillExample} />
                            </FadeAway>
                        </Swap>
                    </AnimatedRow>
                )}
                {!pcMissing && !onPhone && !state.sending ? (
                    // Its space is always kept: the line comes and goes within the first seconds.
                    <AnimatedRow style={{ minHeight: WARM_UP_ROOM * Math.min(fontScale, 2) }}>
                        <Presence show={warmUpText !== null}>
                            {warmUpText !== null ? <ProgressLine label={warmUpText} /> : null}
                        </Presence>
                    </AnimatedRow>
                ) : null}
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
