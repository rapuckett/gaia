// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable as NativePressable, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { keepTogether, type MessageKey } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { useVoiceStore, type VoicePhase } from '@/state/voice';
import { ClearOfControls, Collapse, HeaderTag, Icon, IconButton, Presence, Pressable, Row, Stack, StatusDot, Text, useHeaderTag, useTheme, VScrollFade } from '@/ui';
import { Keyboard, List, Mic, MicOff, Pause, SlidersHorizontal, Square, X } from '@/ui/icons';

import { languageName } from './speechMessage';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { useSpeech } from './speech';
import { usePhoneLanguages } from './usePhoneSpeech';
import { VoiceErrorCard, type VoiceErrorActions } from './VoiceErrorCard';
import { VoiceQuickSettings, type VoiceQuickActions } from './VoiceQuickSettings';
import { SHAPE_SIZE, VoiceShape, type ShapeState } from './VoiceShape';
import { VoiceWorkSheet } from './VoiceWorkSheet';
import { dominantDirection } from '@webui/i18n/textDirection.core';

/** What the screen asks of the loop. */
export interface VoiceScreenActions extends VoiceErrorActions, VoiceQuickActions {
    primaryAction(): void;
    toggleMute(): void;
    holdStart(): void;
    holdEnd(): void;
    holdCancel(): void;
    setCaptions(on: boolean): void;
    onLevels(listener: (l: { mic: number; speech: number }) => void): () => void;
}

/** A press shorter than this is a tap, not a hold to talk. */
const QUICK_PRESS_MS = 300;
const HOLD_HINT_MS = 2000;

/** The height a prompt can take above the controls, `guess` until it is measured. */
export interface PromptRoom {
    maxHeight: number;
    fit: 'measured' | 'guess';
}

export interface VoiceScreenProps {
    actions: VoiceScreenActions;
    /** The chat's approval or question card while the turn waits on it. */
    prompt?: ReactNode | ((room: PromptRoom) => ReactNode);
    /** The prompt is a question GAIA still waits on. */
    questionOpen?: boolean;
    /** Something here changed size, which can move the prompt. */
    onRelayout?(): void;
    /** A sheet of this screen's opened over it, or closed. */
    onSheet?(open: boolean): void;
    onBackToChat(): void;
    onClose(): void;
    /** A sheet open from the start (the gallery). */
    initialSheet?: 'work' | 'settings';
    /** Set to this screen's back step: true when it closed an open sheet. */
    backStepRef?: { current: (() => boolean) | null };
}

export const BIG_BUTTON = 64;
export const SIDE_BUTTON = 44;

function shapeState(phase: VoicePhase, failed: boolean): ShapeState {
    if (failed || phase === 'ptt_idle') return 'paused';
    return phase;
}

function Captions() {
    const t = useT();
    const heard = useVoiceStore((s) => s.heard);
    const partial = useVoiceStore((s) => s.heardPartial);
    const caption = useVoiceStore((s) => s.caption);
    const on = useVoiceStore((s) => s.captions);
    if (!on) return null;
    const words = caption ? caption.text.split(' ') : [];
    const lit = caption?.lit ?? 0;
    return (
        <Stack gap="sm" testID="voice-captions">
            {heard ? (
                <Text role="ui" tone="muted" italic={partial} align="center" dir={dominantDirection(heard)} testID="voice-heard">
                    {heard}
                </Text>
            ) : null}
            {caption ? (
                <Text role="title" align="center" dir={dominantDirection(caption.text)} accessibilityLabel={t('voice.lead')} testID="voice-caption">
                    {words.map((w, i) => (
                        <Text key={i} role="title" tone={i < lit ? 'primary' : 'muted'}>
                            {w}
                            {i < words.length - 1 ? ' ' : ''}
                        </Text>
                    ))}
                </Text>
            ) : null}
        </Stack>
    );
}

function BigIcon({ shown }: { shown: VoicePhase }) {
    if (shown === 'listening') return <Icon icon={Pause} size="lg" tone="onAction" />;
    if (shown === 'thinking' || shown === 'speaking') return <Icon icon={Square} size="lg" tone="onAction" />;
    return <Icon icon={Mic} size="lg" tone="onAction" />;
}

/** Voice mode: the shape and its state word, captions, and "What GAIA did" in a sheet. Kept minimal on purpose. */
export function VoiceScreen({ actions, prompt, questionOpen = false, onBackToChat, onClose, initialSheet, backStepRef, onRelayout, onSheet }: VoiceScreenProps) {
    const t = useT();
    const { colors, space } = useTheme();
    const insets = useSafeAreaInsets();
    const tag = useHeaderTag();
    const { height: windowHeight } = useWindowDimensions();
    const [bodyH, setBodyH] = useState(0);
    const [aboveH, setAboveH] = useState(Infinity);
    const [stateH, setStateH] = useState(0);
    const phase = useVoiceStore((s) => s.phase);
    const error = useVoiceStore((s) => s.error);
    const status = useVoiceStore((s) => s.status);
    const captions = useVoiceStore((s) => s.captions);
    const waiting = useVoiceStore((s) => s.waiting);
    const hasLog = useVoiceStore((s) => s.log.length > 0);
    const pushToTalk = useVoiceStore((s) => s.pushToTalk);
    const holding = useVoiceStore((s) => s.holding);
    const standby = useVoiceStore((s) => s.standby);
    const muted = useVoiceStore((s) => s.muted);
    const pausedBy = useVoiceStore((s) => s.pausedBy);
    const offline = useVoiceStore((s) => s.offline);
    const languages = usePhoneLanguages(useSpeech().speech);
    const [sheet, setSheet] = useState<'work' | 'settings' | null>(initialSheet ?? null);
    const level = useSharedValue(0);
    const sheetUp = sheet !== null;
    useLayoutEffect(() => onSheet?.(sheetUp), [onSheet, sheetUp]);

    useEffect(() => {
        if (!backStepRef) return;
        backStepRef.current = () => {
            if (!sheet) return false;
            setSheet(null);
            return true;
        };
        return () => {
            backStepRef.current = null;
        };
    }, [backStepRef, sheet]);

    useEffect(
        () =>
            actions.onLevels((l) => {
                level.value = useVoiceStore.getState().phase === 'speaking' ? l.speech : l.mic;
            }),
        [actions, level],
    );

    const onBodyLayout = (e: LayoutChangeEvent) => {
        setBodyH(Math.floor(e.nativeEvent.layout.height));
        onRelayout?.();
    };

    const failed = !!error;
    const prompting = !!prompt && !failed;
    const approving = prompting && typeof prompt === 'function';
    const room: PromptRoom = bodyH > 0 ? { maxHeight: bodyH, fit: 'measured' } : { maxHeight: Math.round(windowHeight / 2), fit: 'guess' };
    const shown: VoicePhase = failed ? 'paused' : phase;
    const onHold = waiting && shown === 'thinking';
    // Speech can't answer a question, though the microphone stays on for a stop word.
    const asked = questionOpen && shown === 'listening' && !standby;
    const stateKey: MessageKey = onHold || asked ? 'activity.waiting' : `voice.state.${standby && shown === 'listening' ? 'standby' : shown}`;
    // No offline voice for the language: answers are captioned, not spoken.
    const unspoken = !!status && !status.speaks;
    const pressedAt = useRef(0);
    const [holdHint, setHoldHint] = useState(false);
    useEffect(() => {
        if (!holdHint) return undefined;
        const timer = setTimeout(() => setHoldHint(false), HOLD_HINT_MS);
        return () => clearTimeout(timer);
    }, [holdHint]);
    const holdable = pushToTalk && !failed && (phase === 'ptt_idle' || phase === 'listening');
    const bigLabel = t(`voice.big.${holdable ? 'ptt_idle' : shown}`);
    const bigDisabled = !failed && phase === 'warming';

    return (
        <View style={{ flex: 1, backgroundColor: colors.bgPrimary, paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.md }} testID="voice-screen">
            <ClearOfControls below={space.sm} margin={space.gutter}>
                {/* The buttons drop under the tag where large text leaves no room beside it. */}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.gutter }}>
                    {tag ? (
                        <HeaderTag />
                    ) : (
                        <View style={{ flexDirection: 'row', flexShrink: 1, alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: 999, backgroundColor: colors.bgSecondary }}>
                            <StatusDot tone={failed && error?.code === 'session_lost' ? 'error' : 'success'} label={t(offline ? 'mobileApp.voice.status.onPhone' : 'mobileApp.voice.where')} solid />
                            <Text role="ui" weight="medium" maxScale={TITLE_MAX_FONT_SCALE}>
                                {t(offline ? 'mobileApp.voice.status.onPhone' : 'mobileApp.voice.where')}
                            </Text>
                        </View>
                    )}
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginStart: 'auto' }}>
                        {!pushToTalk ? (
                            <IconButton icon={muted ? MicOff : Mic} label={t(muted ? 'voice.unmute' : 'voice.mute')} onPress={actions.toggleMute} disabled={failed} testID="voice-mute" />
                        ) : null}
                        <Pressable
                            onPress={() => actions.setCaptions(!captions)}
                            disabled={unspoken}
                            accessibilityRole="switch"
                            aria-checked={captions}
                            accessibilityLabel={t('voice.captions')}
                            round
                            testID="voice-captions-toggle"
                        >
                            <View style={{ width: SIDE_BUTTON, height: SIDE_BUTTON, alignItems: 'center', justifyContent: 'center' }}>
                                {/* english: the captions symbol */}
                                <Text role="label" weight="bold" tone={captions ? 'primary' : 'muted'} dir="ltr" compact>
                                    CC
                                </Text>
                            </View>
                        </Pressable>
                        <IconButton icon={SlidersHorizontal} label={t('voice.quick.open')} onPress={() => setSheet('settings')} testID="voice-quick-open" />
                    </View>
                </View>
            </ClearOfControls>

            <View style={{ flex: 1, minHeight: 0 }} onLayout={onBodyLayout} testID="voice-body">
                {/* A prompt takes this room when it needs it: the shape goes first, then the state's word. */}
                <View style={{ flex: 1, minHeight: 0, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', gap: space.md, paddingHorizontal: space.gutter }} onLayout={(e) => setAboveH(Math.round(e.nativeEvent.layout.height))}>
                    <Presence show={!prompting || aboveH >= SHAPE_SIZE + space.md + stateH} kind="fade">
                        <VoiceShape state={onHold ? 'paused' : shapeState(phase, failed)} level={level} />
                    </Presence>
                    <Presence show={!prompting || aboveH >= stateH} kind="fade">
                        <View onLayout={(e) => setStateH(Math.round(e.nativeEvent.layout.height))}>
                            <Text role="title" weight="semibold" tone={shown === 'paused' ? 'secondary' : 'primary'} align="center" testID="voice-state">
                                {t.bare(stateKey)}
                            </Text>
                        </View>
                    </Presence>
                    {shown === 'paused' && pausedBy === 'standby' && !failed ? (
                        <Text role="ui" tone="muted" align="center" testID="voice-standby-paused">
                            {t('mobileApp.voice.standbyPaused')}
                        </Text>
                    ) : null}
                </View>
                {prompting && typeof prompt === 'function' ? <Stack paddingX="gutter">{prompt(room)}</Stack> : null}
                <Presence show={prompting && !approving} kind="fade">
                    <Stack paddingX="gutter">
                        <VScrollFade maxHeight={room.maxHeight} background={colors.bgPrimary}>
                            {typeof prompt === 'function' ? null : prompt}
                        </VScrollFade>
                    </Stack>
                </Presence>
            </View>

            <View style={{ height: space.md }} />
            <Stack paddingX="gutter" gap="md">
                {unspoken && status && !failed ? (
                    <Text role="ui" tone="muted" align="center" testID="voice-no-voice">
                        {t('mobileApp.voice.noVoice.title', { language: keepTogether(languageName(status.language, languages.data)) })}
                    </Text>
                ) : null}
                {failed ? <VoiceErrorCard actions={actions} /> : prompting ? null : <Captions />}
                {hasLog ? (
                    <Row justify="center">
                        <Pressable onPress={() => setSheet('work')} aria-expanded={sheet === 'work'} aria-haspopup="dialog" shape={{ radius: 999 }} testID="voice-work-open">
                            <View
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: space.sm,
                                    minHeight: SIDE_BUTTON,
                                    paddingHorizontal: space.lg,
                                    borderRadius: 999,
                                    borderWidth: 1,
                                    borderColor: colors.border,
                                    backgroundColor: colors.bgSecondary,
                                }}
                            >
                                <Icon icon={List} size="sm" tone="secondary" />
                                <Text role="ui" weight="medium">
                                    {t('voice.did')}
                                </Text>
                            </View>
                        </Pressable>
                    </Row>
                ) : null}
                <Row align="center" justify="between">
                    <SideButton icon={Keyboard} label={t('voice.toChat')} onPress={onBackToChat} testID="voice-to-chat" />
                    <NativePressable
                        onPress={holdable ? undefined : actions.primaryAction}
                        onPressIn={
                            holdable
                                ? () => {
                                      pressedAt.current = Date.now();
                                      actions.holdStart();
                                  }
                                : undefined
                        }
                        onPressOut={
                            holdable
                                ? () => {
                                      // A tap is not speech: drop it and show how to talk.
                                      if (Date.now() - pressedAt.current < QUICK_PRESS_MS) {
                                          actions.holdCancel();
                                          setHoldHint(true);
                                      } else actions.holdEnd();
                                  }
                                : undefined
                        }
                        disabled={bigDisabled}
                        accessibilityRole="button"
                        accessibilityLabel={bigLabel}
                        accessibilityHint={holdable ? t('mobileApp.voice.holdHint') : undefined}
                        aria-disabled={bigDisabled}
                        aria-selected={holdable && holding}
                        testID="voice-big"
                        style={({ pressed }) => ({
                            width: BIG_BUTTON,
                            height: BIG_BUTTON,
                            borderRadius: BIG_BUTTON / 2,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: colors.actionFill,
                            opacity: bigDisabled ? 0.5 : pressed || (holdable && holding) ? 0.8 : 1,
                            transform: [{ scale: holdable && holding ? 1.08 : 1 }],
                        })}
                    >
                        <BigIcon shown={holdable ? 'ptt_idle' : shown} />
                    </NativePressable>
                    <SideButton icon={X} label={t('voice.close')} onPress={onClose} testID="voice-close" />
                </Row>
                <HoldHint show={holdHint && holdable} approving={approving} />
            </Stack>

            <VoiceWorkSheet open={sheet === 'work'} onClose={() => setSheet(null)} />
            <VoiceQuickSettings open={sheet === 'settings'} onClose={() => setSheet(null)} actions={actions} />
        </View>
    );
}

/**
 * How to talk, under the big button. What is above it slides as it comes and goes, except over an approval
 * (`approving`): each step of a slide would start that card's wait again, so there it takes its room at once.
 */
function HoldHint({ show, approving }: { show: boolean; approving: boolean }) {
    const t = useT();
    const { space } = useTheme();
    const line = (
        <Text role="caption" tone="secondary" align="center" testID="voice-hold-hint">
            {t('mobileApp.voice.holdHint')}
        </Text>
    );
    if (approving) return <Presence show={show}>{line}</Presence>;
    return (
        <Collapse show={show} gap={space.md}>
            {line}
        </Collapse>
    );
}

function SideButton({ icon, label, onPress, testID }: { icon: typeof X; label: string; onPress: () => void; testID: string }) {
    const { colors } = useTheme();
    return (
        <Pressable onPress={onPress} accessibilityLabel={label} round testID={testID}>
            <View
                style={{
                    width: SIDE_BUTTON,
                    height: SIDE_BUTTON,
                    borderRadius: SIDE_BUTTON / 2,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.bgSecondary,
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            >
                <Icon icon={icon} size="md" tone="primary" />
            </View>
        </Pressable>
    );
}
