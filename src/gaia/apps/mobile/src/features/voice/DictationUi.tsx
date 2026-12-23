// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Text as RNText, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useDirection, useT } from '@/i18n/useT';
import { Icon, Notice, Presence, Pressable, Spinner, Surface, Text, useTheme } from '@/ui';
import { useSurfaceStyle } from '@/ui/layout/Surface';
import { Mic, Square } from '@/ui/icons';
import { fontFamily } from '@/ui/theme/fonts';
import { contentDir, inputAlign } from '@/ui/text/direction';
import { metrics } from '@/ui/tokens/generated';

import type { DictationControl } from './useDictation';
import type { DictationState } from './dictation';
import { Presence as MotionPresence } from '@/ui/motion';

import { RingFill } from './SendRing';
import { startFailureText } from './voiceFailure';

/** The mic in the composer's toolbar: Dictate, Stop dictation, or busy while it connects or finishes. */
export function DictateButton({ phase, onPress, disabled, autoSend = false }: { phase: DictationState['phase']; onPress(): void; disabled?: boolean; autoSend?: boolean }) {
    const t = useT();
    const { colors, radius } = useTheme();
    const recording = phase === 'listening';
    const busy = phase === 'opening' || phase === 'finishing';
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled || busy}
            dimmed={!!disabled}
            accessibilityRole="button"
            accessibilityLabel={recording || phase === 'finishing' ? t('dictation.stop') : t('dictation.start')}
            accessibilityHint={t(autoSend ? 'mobileApp.dictation.hint' : 'mobileApp.dictation.hint.manual')}
            aria-busy={busy}
            minSize={44}
            round
            testID="composer-dictate"
        >
            <View
                style={{
                    width: 44,
                    height: 44,
                    alignSelf: 'center',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radius.md,
                    backgroundColor: recording || phase === 'finishing' ? colors.dangerDim : 'transparent',
                }}
            >
                {busy ? <Spinner size="sm" tone={phase === 'finishing' ? 'danger' : 'secondary'} /> : <Icon icon={recording ? Square : Mic} tone={recording ? 'danger' : 'secondary'} />}
            </View>
        </Pressable>
    );
}

function useReduceMotion(): boolean {
    const [on, setOn] = useState(false);
    useEffect(() => {
        let live = true;
        AccessibilityInfo.isReduceMotionEnabled().then((v) => live && setOn(v), () => undefined);
        const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setOn);
        return () => {
            live = false;
            sub.remove();
        };
    }, []);
    return on;
}

function RecordingSurface({ children }: { children: ReactNode }) {
    const { colors } = useTheme();
    const style = useSurfaceStyle({ tone: 'card', border: true, radius: 'xl', padding: 'sm' });
    return <View style={{ ...style, borderColor: colors.danger }}>{children}</View>;
}

/** The message box's card; its border turns the danger color while dictating. */
export function DictationSurface({ recording, children }: { recording: boolean; children: ReactNode }) {
    return recording ? (
        <RecordingSurface>{children}</RecordingSurface>
    ) : (
        <Surface tone="card" border radius="xl" padding="sm">
            {children}
        </Surface>
    );
}

const BARS = 9;

/** The live mic level as a row of bars that scroll with the sound; Reduce Motion holds a still shape. */
export function LevelMeter({ level }: { level: DictationControl['level'] }) {
    const { colors } = useTheme();
    const still = useReduceMotion();
    const [history, setHistory] = useState<number[]>(() => Array(BARS).fill(0));
    useEffect(() => level.subscribe(() => setHistory((h) => [...h.slice(1), level.get()])), [level]);
    const bars = still ? Array(BARS).fill(0.35) : history;
    return (
        <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 20 }} testID="dictation-level">
            {bars.map((v, i) => (
                <View key={i} style={{ width: 3, height: 4 + Math.round(Math.min(1, v * 3) * 14), borderRadius: 2, backgroundColor: colors.danger }} />
            ))}
        </View>
    );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function DictationTimer({ startedAt }: { startedAt: number | null }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(timer);
    }, []);
    const seconds = startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
    return (
        <Text role="caption" mono tone="secondary" dir="ltr" tabular testID="dictation-timer">
            {clock(seconds)}
        </Text>
    );
}

/** The box while dictating: the typed text, then the finished words, then the one being recognized in italic, as one paragraph in the input's own metrics. */
export function LiveText({ text, committed, partial, testID = 'dictation-live' }: { text: string; committed: string; partial: string; testID?: string }) {
    const { colors, type } = useTheme();
    const uiRtl = useDirection() === 'rtl';
    const rtl = contentDir(`${text}${committed}${partial}`, uiRtl ? 'rtl' : 'ltr') === 'rtl';
    const size = Math.max(type.body, metrics.inputFontSize);
    const heard = [text, committed].filter(Boolean).join(text && !/\s$/.test(text) ? ' ' : '');
    const gap = heard && partial && !/\s$/.test(heard) ? ' ' : '';
    return (
        <View style={{ paddingStart: 4 }}>
            <RNText
                testID={testID}
                style={{
                    minHeight: 40,
                    paddingVertical: 8,
                    color: colors.textPrimary,
                    fontFamily: fontFamily({ weight: 'regular', mono: false, display: false }),
                    fontSize: size,
                    lineHeight: Math.round(size * (rtl ? metrics.lineHeightAr : 1.4)),
                    textAlign: inputAlign(rtl),
                    writingDirection: rtl ? 'rtl' : 'ltr',
                }}
            >
                {heard}
                {gap}
                <RNText testID="dictation-partial" style={{ fontStyle: 'italic', color: colors.textMuted }}>
                    {partial}
                </RNText>
            </RNText>
        </View>
    );
}

/** One announcement when listening starts and one when it ends, with no chatter in between. */
export function useDictationAnnouncements(phase: DictationState['phase']): void {
    const t = useT();
    const listening = phase === 'listening';
    const was = useRef(false);
    useEffect(() => {
        if (listening === was.current) return;
        was.current = listening;
        AccessibilityInfo.announceForAccessibility(listening ? t('dictation.live') : t('mobileApp.dictation.stopped'));
        // `t` changes with the language only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [listening]);
}

/** A notice that grows in and fades out, never popping, as the dictation messages above the box come and go. */
function shown(notice: ReactNode) {
    return <Presence show kind="height">{notice}</Presence>;
}

/** Why dictation stopped or can't start, above the box; the box keeps its text. Can't-run-on-this-phone reasons are SpeechUnavailableNotice. */
export function DictationNotice({ control, micFailure, onDismissMicFailure, onRetry }: { control: DictationControl; micFailure?: unknown; onDismissMicFailure?(): void; onRetry(): void }) {
    const t = useT();
    const { error, limited } = control.state;
    if (micFailure) {
        const text = startFailureText(micFailure, 'dictation');
        return shown(
            <Notice
                tone="danger"
                title={t(text.title)}
                message={t(text.body)}
                detail={text.detail}
                action={
                    text.retry
                        ? {
                              label: t('voice.retry'),
                              onPress: () => {
                                  onDismissMicFailure?.();
                                  onRetry();
                              },
                          }
                        : undefined
                }
                onDismiss={onDismissMicFailure}
                dismissLabel={t('dictation.dismiss')}
                testID="dictation-mic-failure"
            />
        );
    }
    if (error) {
        return shown(
            <Notice
                tone="danger"
                title={t(error.hung ? 'mobileApp.voice.timeout.title' : 'voice.error.asr_failed')}
                message={t(error.hung ? 'mobileApp.voice.retryHint' : 'mobileApp.voice.error.asr_failed.body')}
                detail={error.detail}
                action={{
                    label: t('voice.retry'),
                    onPress: () => {
                        control.dismissNotice();
                        onRetry();
                    },
                }}
                onDismiss={control.dismissNotice}
                dismissLabel={t('dictation.dismiss')}
                testID="dictation-error"
            />
        );
    }
    if (limited) {
        return shown(<Notice tone="info" message={t('dictation.limit')} onDismiss={control.dismissNotice} dismissLabel={t('dictation.dismiss')} role="status" testID="dictation-limit" />);
    }
    return null;
}

/** Before the first layout: the button's own height, with a Send-sized width. */
const FIRST_BUTTON = { width: 60, height: 44 };

/** A ring tracing the action button's own rounded rect just outside it, at whatever width it has, filling over the pause countdown; it fades in and out. Under Reduce Motion the button dims instead. */
export function SendCountdown({ active, children, hold }: { active: boolean; children: ReactNode; hold?: { fraction: number; reduced: boolean } }) {
    const { colors, radius } = useTheme();
    const system = useReducedMotion();
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    // A held scene shows exactly the version it names, whatever the device's animation setting.
    const reduced = hold ? hold.reduced : system;
    return (
        <View
            style={{ opacity: active && reduced ? 0.6 : 1, alignSelf: 'flex-start' }}
            onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                setSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
            }}
        >
            {children}
            <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, alignItems: 'center', justifyContent: 'center' }}>
                <MotionPresence show={active && !reduced} kind="fade">
                    <RingFill color={colors.actionFill} track={colors.border} button={size ?? FIRST_BUTTON} buttonRadius={radius.md} fraction={hold?.fraction} />
                </MotionPresence>
            </View>
        </View>
    );
}

/** Reduce Motion's stand-in for the ring: a line under the box, announced once as "Sending". */
export function SendingSoonLine({ show, reduced: forced }: { show: boolean; reduced?: boolean }) {
    const t = useT();
    const system = useReducedMotion();
    const reduced = forced ?? system;
    const on = show && reduced;
    const was = useRef(false);
    useEffect(() => {
        if (on && !was.current) AccessibilityInfo.announceForAccessibility(t('mobileApp.dictation.sending'));
        was.current = on;
        // `t` changes with the language only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [on]);
    return (
        <MotionPresence show={on} kind="height">
            <Text role="caption" tone="secondary" testID="dictation-sending-soon">
                {t('mobileApp.dictation.sendingSoon')}
            </Text>
        </MotionPresence>
    );
}
