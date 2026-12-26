// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';

import { isolate, translateDraw } from '@webui/i18n/registry';
import { formatSize } from '@webui/utils/format';

import { useT, type Translate } from '@/i18n/useT';
import { Button, IconButton, Notice, Presence, Row, Screen, Stack, Text, TextField } from '@/ui';
import { Check, Copy } from '@/ui/icons';

import type { OfflineRunRecord } from '../../../optional-modules/gaia-offline-engine';
import { crashNoteKey } from './crashNote';
import { SettingsHeader } from '../settings/SettingsHeader';
import { OfflineModelCard, OfflineModelPicker } from './OfflineModelCard';
import { SmallWithdrawnNotice } from './SmallWithdrawnNotice';
import { useOfflineStore, type OfflineMessage } from './offlineStore';
import { WhereChip } from './WhereChip';
import { OnPhoneChip } from '../composer/OnPhoneChip';
import { useRunsOn } from '../composer/useRunsOn';

/** The run's speed, time to first token and peak memory, for a quick read on the device; runs.jsonl has the rest. */
export function runLine(t: Translate, run: OfflineRunRecord): string {
    return t('mobileApp.offline.lastRun', {
        speed: isolate(t.bare('usage.rate', { n: run.decodeTokensPerSecond.toFixed(1) }), 'ltr'),
        ttft: isolate(run.ttftSeconds === null ? '–' : t.bare('answer.duration.sec', { n: run.ttftSeconds.toFixed(1) }), 'ltr'),
        peak: isolate(run.runPeakFootprintBytes === null ? '–' : formatSize(run.runPeakFootprintBytes), 'ltr'),
    });
}

/** Copy is a reply's only action: nothing here may reach the PC (no retry there, read aloud or share). */
function CopyReply({ text }: { text: string }) {
    const t = useT();
    const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
    const copy = () => Clipboard.setStringAsync(text).then(() => setCopied('ok'), () => setCopied('failed'));
    return (
        <Row gap="xs">
            <IconButton icon={copied === 'ok' ? Check : Copy} scaled label={copied === 'ok' ? t('msg.copiedAria') : t('msg.copy')} size="sm" onPress={() => void copy()} testID="offline-copy" />
            {copied === 'failed' ? <Text role="caption" tone="danger">{t('msg.copyFailed')}</Text> : null}
        </Row>
    );
}

function MessageRow({ message, streaming }: { message: OfflineMessage; streaming: boolean }) {
    const t = useT();
    const user = message.role === 'user';
    return (
        <Stack gap="xs" align={user ? 'end' : 'start'} testID={`offline-message-${message.role}`}>
            <Text role="body" tone={user ? 'secondary' : undefined}>{message.text}</Text>
            {message.stopped ? <Text role="caption" tone="muted">{t('msg.stopped')}</Text> : null}
            {message.failed ? <Text role="caption" tone="danger">{t('mobileApp.offline.replyFailed', { reason: isolate(message.failed, 'ltr') })}</Text> : null}
            {!user && !streaming && message.text ? <CopyReply text={message.text} /> : null}
        </Stack>
    );
}

/** Chat on this phone with no PC: plain text in, the engine's streamed reply out. No GAIA tools and no PC calls. */
export function OfflineChatScreen({ onBack, initialAsk, resume = false }: {
    onBack: () => void;
    /** Gallery scenes only. */
    initialAsk?: 'cancel';
    /** Keeps the conversation this phone already holds (a chat just started, or reopened from the drawer). */
    resume?: boolean;
}) {
    const t = useT();
    const selected = useOfflineStore((s) => s.selected);
    const runsOn = useRunsOn({ place: { where: 'phone', model: selected } });
    const phase = useOfflineStore((s) => s.phase);
    const error = useOfflineStore((s) => s.error);
    const messages = useOfflineStore((s) => s.messages);
    const lastRun = useOfflineStore((s) => s.lastRun);
    const crash = useOfflineStore((s) => s.crash);
    const downloaded = useOfflineStore((s) => s.models[s.selected].download?.phase === 'ready');
    // A loaded model is on the phone whatever the download last said.
    const onPhone = downloaded || (phase !== 'closed' && phase !== 'loading');
    const store = useOfflineStore.getState;
    const [draft, setDraft] = useState('');
    // Opened plainly, it starts a new conversation; it never carries one over from the PC.
    useEffect(() => {
        if (!resume) void store().newChat();
        store().readCrash();
    }, [store, resume]);

    const send = () => {
        const text = draft;
        setDraft('');
        void store().send(text);
    };

    const replying = phase === 'replying';
    return (
        <Screen
            scroll
            keyboard="avoid"
            // Your PC being away is why you're here; its notice would only offer this screen again.
            banner={null}
            header={
                <Stack>
                    <SettingsHeader title={translateDraw(t.locale, 'mobileApp.offline.title')} backLabel={t('setup.back')} onBack={onBack} />
                    <Stack paddingX="lg" paddingY="xs">
                        <WhereChip />
                    </Stack>
                </Stack>
            }
            footer={
                phase === 'ready' || replying ? (
                    <Stack paddingX="gutter" paddingY="sm" gap="sm">
                        <Row>
                            <OnPhoneChip onPress={runsOn.open} />
                        </Row>
                        <Row gap="sm" align="end">
                            <Stack flex={1}>
                                <TextField
                                    value={draft}
                                    onChangeText={setDraft}
                                    accessibilityLabel={t('composer.message')}
                                    placeholder={t.bare('composer.placeholder')}
                                    multiline
                                    maxLines={4}
                                    disabled={replying}
                                    testID="offline-input"
                                />
                            </Stack>
                            {replying ? (
                                <Button label={t('composer.stop')} variant="secondary" onPress={() => store().stop()} testID="offline-stop" />
                            ) : (
                                <Button label={t('composer.send')} onPress={send} disabled={!draft.trim()} testID="offline-send" />
                            )}
                        </Row>
                    </Stack>
                ) : undefined
            }
        >
            <Stack gap="lg" paddingX="gutter" paddingY="md">
                {/* Until the first send; the chip then carries it. */}
                {messages.length === 0 ? (
                    <Stack gap="sm">
                        <Notice tone="info" message={t('mobileApp.offline.lede')} role="note" testID="offline-lede" />
                        {onPhone ? <Text role="caption" tone="secondary" testID="offline-new-chat-note">{t('mobileApp.offline.newChatNote')}</Text> : null}
                    </Stack>
                ) : null}
                {crash ? (
                    <Text role="caption" tone="secondary" testID="offline-crash-note">
                        {t(crashNoteKey(crash.step))}
                    </Text>
                ) : null}
                {phase === 'closed' || phase === 'loading' ? (
                    <Stack gap="md">
                        <OfflineModelPicker />
                        <SmallWithdrawnNotice manage />
                        <OfflineModelCard initialAsk={initialAsk} />
                    </Stack>
                ) : (
                    <Row gap="sm" wrap>
                        <Button label={t('mobileApp.offline.unload')} variant="secondary" onPress={() => void store().close()} busy={phase === 'closing'} disabled={replying} testID="offline-unload" />
                        <Button label={t('mobileApp.offline.newChat')} variant="ghost" onPress={() => void store().reset()} disabled={phase !== 'ready' || messages.length === 0} testID="offline-reset" />
                    </Row>
                )}
                {error ? (
                    <Presence show kind="height">
                        <Notice tone="danger" message={t('mobileApp.offline.failed', { reason: isolate(error, 'ltr') })} testID="offline-error" />
                    </Presence>
                ) : null}
                {messages.length > 0 ? null : phase === 'ready' ? (
                    <Text role="caption" tone="muted" testID="offline-empty">{t('mobileApp.offline.readyEmpty')}</Text>
                ) : downloaded && phase !== 'closing' ? (
                    // Only a model on the phone can be loaded; the card says where a download stands.
                    <Text role="caption" tone="muted" testID="offline-empty">{t('mobileApp.offline.empty')}</Text>
                ) : null}
                {messages.length === 0 ? null : (
                    <Stack gap="md">
                        {messages.map((m, i) => <MessageRow key={m.id} message={m} streaming={replying && i === messages.length - 1} />)}
                    </Stack>
                )}
                {lastRun ? <Text role="caption" tone="muted" testID="offline-last-run">{runLine(t, lastRun)}</Text> : null}
            </Stack>
            {runsOn.sheet}
        </Screen>
    );
}
