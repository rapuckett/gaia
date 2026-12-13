// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useMemo, useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import { formatSize } from '@webui/utils/format';

import { useT, type Translate } from '@/i18n/useT';
import { Button, Card, IconButton, Ltr, Notice, Row, Screen, SmallButton, Stack, Text, TextField } from '@/ui';
import { Check, Copy } from '@/ui/icons';

import type { OfflineModelStatus, OfflineRunRecord } from '../../../optional-modules/gaia-offline-engine';
import { SettingsHeader } from '../settings/SettingsHeader';
import { OFFLINE_MODEL } from './engineConfig';
import { useOfflineStore, type OfflineMessage } from './offlineStore';
import { WhereChip } from './WhereChip';

/** What the engine needs in a model folder before it can load. */
function missingFiles(status: OfflineModelStatus): string[] {
    return [
        ...(status.hasConfig ? [] : ['config.json']),
        ...(status.hasTokenizer ? [] : ['tokenizer.json']),
        ...(status.hasChatTemplate ? [] : ['chat_template.jinja']),
        ...(status.shards > 0 ? [] : ['*.safetensors']),
    ];
}

function folderLine(t: Translate, status: OfflineModelStatus): { text: string; ready: boolean } {
    if (!status.exists) return { text: t('mobileApp.offline.folder.missing', { model: isolate(OFFLINE_MODEL.folderName, 'ltr') }), ready: false };
    const missing = missingFiles(status);
    if (missing.length > 0) return { text: t('mobileApp.offline.folder.incomplete', { files: isolate(missing.join(', '), 'ltr') }), ready: false };
    return {
        text: t('mobileApp.offline.folder.ready', { n: isolate(String(status.shards), 'ltr'), size: isolate(formatSize(status.bytes), 'ltr') }),
        ready: true,
    };
}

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
            <IconButton icon={copied === 'ok' ? Check : Copy} label={copied === 'ok' ? t('msg.copiedAria') : t('msg.copy')} size="sm" onPress={() => void copy()} testID="offline-copy" />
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
export function OfflineChatScreen({ onBack }: { onBack: () => void }) {
    const t = useT();
    const phase = useOfflineStore((s) => s.phase);
    const error = useOfflineStore((s) => s.error);
    const messages = useOfflineStore((s) => s.messages);
    const lastRun = useOfflineStore((s) => s.lastRun);
    const folderOverride = useOfflineStore((s) => s.folderOverride);
    const store = useOfflineStore.getState;
    const [draft, setDraft] = useState('');
    const [folderDraft, setFolderDraft] = useState(folderOverride ?? '');

    // A folder listing per render would run per streamed token; a load or a folder change reads it again.
    const folder = useMemo(() => {
        try {
            const status = store().modelStatus();
            return { status, line: folderLine(t, status), failure: null };
        } catch (err) {
            return { status: null, line: null, failure: err instanceof Error ? err.message : String(err) };
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [folderOverride, phase, t]);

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
            header={
                <Stack>
                    <SettingsHeader title={t('mobileApp.offline.title')} backLabel={t('setup.back')} onBack={onBack} />
                    <Stack paddingX="lg" paddingY="xs">
                        <WhereChip />
                    </Stack>
                </Stack>
            }
            footer={
                phase === 'ready' || replying ? (
                    <Stack paddingX="gutter" paddingY="sm">
                        <Row gap="sm" align="end">
                            <Stack flex={1}>
                                <TextField
                                    value={draft}
                                    onChangeText={setDraft}
                                    accessibilityLabel={t('mobileApp.offline.composer')}
                                    placeholder={t.bare('mobileApp.offline.composer')}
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
                {messages.length === 0 ? <Notice tone="info" message={t('mobileApp.offline.lede')} role="note" testID="offline-lede" /> : null}
                <Card padding="lg" testID="offline-folder">
                    <Stack gap="sm">
                        <Text role="label" weight="semibold">{t('mobileApp.offline.folderTitle')}</Text>
                        {folder.status ? <Text role="caption" mono dir="ltr" align="ltr" selectable><Ltr>{folder.status.path}</Ltr></Text> : null}
                        {folder.line ? <Text role="caption" tone={folder.line.ready ? 'success' : 'warning'} testID="offline-folder-status">{folder.line.text}</Text> : null}
                        {folder.failure ? <Notice tone="danger" message={t('mobileApp.offline.failed', { reason: isolate(folder.failure, 'ltr') })} testID="offline-folder-failed" /> : null}
                        {phase === 'closed' ? (
                            <Stack gap="sm">
                                <TextField label={t('mobileApp.offline.folder.other')} value={folderDraft} onChangeText={setFolderDraft} literal testID="offline-folder-input" />
                                <Row gap="sm" wrap>
                                    <SmallButton label={t('mobileApp.offline.folder.use')} onPress={() => store().setFolderOverride(folderDraft)} testID="offline-folder-use" />
                                    {folderOverride ? (
                                        <SmallButton
                                            label={t('mobileApp.offline.folder.useDefault')}
                                            onPress={() => {
                                                setFolderDraft('');
                                                store().setFolderOverride(null);
                                            }}
                                            testID="offline-folder-default"
                                        />
                                    ) : null}
                                </Row>
                            </Stack>
                        ) : null}
                    </Stack>
                </Card>
                <Row gap="sm" wrap>
                    {phase === 'closed' || phase === 'loading' ? (
                        <Button label={t('mobileApp.offline.load')} onPress={() => void store().load()} busy={phase === 'loading'} disabled={!folder.line?.ready} testID="offline-load" />
                    ) : (
                        <>
                            <Button label={t('mobileApp.offline.unload')} variant="secondary" onPress={() => void store().close()} busy={phase === 'closing'} disabled={replying} testID="offline-unload" />
                            <Button label={t('mobileApp.offline.newChat')} variant="ghost" onPress={() => void store().reset()} disabled={phase !== 'ready' || messages.length === 0} testID="offline-reset" />
                        </>
                    )}
                </Row>
                {error ? <Notice tone="danger" message={t('mobileApp.offline.failed', { reason: isolate(error, 'ltr') })} testID="offline-error" /> : null}
                {messages.length === 0 ? (
                    <Text role="caption" tone="muted" testID="offline-empty">{t(phase === 'ready' ? 'mobileApp.offline.readyEmpty' : 'mobileApp.offline.empty')}</Text>
                ) : (
                    <Stack gap="md">
                        {messages.map((m, i) => <MessageRow key={m.id} message={m} streaming={replying && i === messages.length - 1} />)}
                    </Stack>
                )}
                {lastRun ? <Text role="caption" tone="muted" testID="offline-last-run">{runLine(t, lastRun)}</Text> : null}
            </Stack>
        </Screen>
    );
}
