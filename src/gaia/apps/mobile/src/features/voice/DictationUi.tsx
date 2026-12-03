// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Text as RNText, View } from 'react-native';

import { VOICE_ERROR_TEXT } from '@webui/voice/errors';
import type { VoiceFailure } from '@webui/voice/protocol';
import type { MessageKey } from '@webui/i18n/registry';

import { useDownloadVoiceModel } from '@/data/voice';
import { useDirection, useT } from '@/i18n/useT';
import { Icon, Notice, Pressable, Row, Spinner, Stack, Surface, Text, useTheme } from '@/ui';
import { useSurfaceStyle } from '@/ui/layout/Surface';
import { Mic, Square } from '@/ui/icons';
import { fontFamily } from '@/ui/theme/fonts';
import { contentDir, inputAlign } from '@/ui/text/direction';
import { metrics } from '@/ui/tokens/generated';

import type { DictationControl } from './useDictation';
import type { DictationState } from './dictation';

/** The mic in the composer's toolbar: Dictate, Stop dictation, or busy while it connects or finishes. */
export function DictateButton({ phase, onPress, disabled }: { phase: DictationState['phase']; onPress(): void; disabled?: boolean }) {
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
            accessibilityHint={t('mobileApp.dictation.hint')}
            aria-selected={recording}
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

type Texts = { title: MessageKey; body: MessageKey };

/** The PC's voice.error.* words, with the phone's own where the PC's would name the wrong device. */
export function dictationErrorTexts(code: VoiceFailure['code']): Texts {
    if (code === 'mic_missing') return { title: 'voice.error.mic_missing', body: 'mobileApp.voice.error.mic_missing.body' };
    if (code === 'mic_busy') return { title: 'mobileApp.voice.error.mic_busy', body: 'mobileApp.voice.error.mic_busy.body' };
    if (code === 'session_lost') return { title: 'mobileApp.voice.error.session_lost', body: 'voice.error.session_lost.body' };
    if (code === 'mic_denied') {
        return { title: 'voice.error.mic_denied', body: Platform.OS === 'android' ? 'mobileApp.mic.deniedAndroid' : 'mobileApp.mic.deniedIos' };
    }
    const text = VOICE_ERROR_TEXT[code];
    return { title: text.title, body: text.body };
}

function DownloadModel({ model, onDone }: { model: string; onDone(): void }) {
    const t = useT();
    const download = useDownloadVoiceModel();
    return (
        <Stack gap="xs">
            <Row gap="sm" align="center" wrap>
                <Pressable
                    onPress={() => download.mutate(model, { onSuccess: onDone })}
                    disabled={download.isPending}
                    accessibilityRole="button"
                    accessibilityLabel={download.isPending ? t('voice.downloading') : t('voice.download')}
                    inline
                    testID="dictation-download"
                >
                    <Text role="label" weight="semibold" tone="accent">
                        {download.isPending ? t('voice.downloading') : t('voice.download')}
                    </Text>
                </Pressable>
            </Row>
            {download.isError ? (
                <Text role="caption" tone="danger">
                    {t('mobileApp.plain.voice.downloadFailed')}
                </Text>
            ) : null}
        </Stack>
    );
}

/** Why dictation stopped or can't start, above the box; the box keeps its text. */
export function DictationNotice({ control, onPair, micFailure, onDismissMicFailure }: { control: DictationControl; onPair(): void; micFailure?: unknown; onDismissMicFailure?(): void }) {
    const t = useT();
    const { error, limited, block } = control.state;
    if (micFailure) {
        return (
            <Notice
                tone="danger"
                title={t('voice.error.bad_request')}
                message={t('voice.error.bad_request.body')}
                detail={micFailure instanceof Error ? micFailure.message : String(micFailure)}
                onDismiss={onDismissMicFailure}
                dismissLabel={t('dictation.dismiss')}
                testID="dictation-mic-failure"
            />
        );
    }
    if (block === 'needs_paired_pc') {
        return (
            <Notice
                tone="warning"
                title={t('mobileApp.voice.needsPairedPc')}
                message={t('mobileApp.voice.needsPairedPc.body')}
                action={{ label: t('mobileApp.voice.pairPc'), onPress: onPair }}
                onDismiss={control.dismissNotice}
                dismissLabel={t('dictation.dismiss')}
                testID="dictation-needs-pc"
            />
        );
    }
    if (error) {
        const text = dictationErrorTexts(error.code);
        const action = VOICE_ERROR_TEXT[error.code].action;
        const missing = error.code === 'model_missing' && error.detail;
        return (
            <Notice
                tone="danger"
                title={t(text.title)}
                message={t(text.body)}
                detail={error.code === 'model_missing' ? undefined : error.detail}
                action={action === 'retry' ? { label: t('voice.retry'), onPress: () => { control.dismissNotice(); control.start(); } } : undefined}
                onDismiss={control.dismissNotice}
                dismissLabel={t('dictation.dismiss')}
                testID="dictation-error"
            >
                {missing ? (
                    <DownloadModel
                        model={error.detail!}
                        onDone={() => {
                            control.dismissNotice();
                            control.start();
                        }}
                    />
                ) : null}
            </Notice>
        );
    }
    if (limited) {
        return <Notice tone="info" message={t('dictation.limit')} onDismiss={control.dismissNotice} dismissLabel={t('dictation.dismiss')} role="status" testID="dictation-limit" />;
    }
    return null;
}
