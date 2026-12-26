// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Share, useWindowDimensions } from 'react-native';

import type { MessageKey } from '@webui/i18n/registry';

import { isProblem, useLogRead, type LogSource, type LogState } from '@/data';
import type { LogLineInfo } from '@/api/client.types';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { useWaitsForPc } from '@/state/pcReach';
import { serverText, useT } from '@/i18n/useT';
import { whileSystemPanel } from '@/platform/systemPanels';
import { Button, Chip, ErrorState, IconButton, LoadingState, LockGroup, Notice, Row, ScrollBox, Stack, Text, Swap } from '@/ui';
import { Check, Copy, RotateCw, Share2 } from '@/ui/icons';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const REASONS: Record<string, MessageKey> = {
    no_file: 'logs.reason.noFile',
    unreadable: 'logs.reason.unreadable',
    not_running: 'logs.reason.notRunning',
    remote: 'logs.reason.remote',
    no_stream: 'logs.reason.noStream',
    stream_failed: 'logs.reason.streamFailed',
};

export const SOURCE_LABELS: Record<LogSource, MessageKey> = {
    model_server: 'logs.source.modelServer',
    gaia: 'logs.source.gaia',
    service: 'logs.source.service',
    agent: 'logs.source.agent',
    desktop: 'logs.source.desktop',
    other: 'logs.source.other',
};

export const SOURCE_HINTS: Record<LogSource, MessageKey> = {
    model_server: 'logs.hint.modelServer',
    gaia: 'logs.hint.gaia',
    service: 'logs.hint.service',
    agent: 'logs.hint.agent',
    desktop: 'logs.hint.desktop',
    other: 'logs.hint.other',
};

const LOG_BOX_HEIGHT = 420;
/** Lines per text element. A screen reader moves through the log one element at a time, and XCUITest leaves out a text element of a few hundred lines. */
export const LINES_PER_BLOCK = 20;

/** The lines in blocks of up to LINES_PER_BLOCK, cut from the start of each page read back and of the rest, so a block keeps its key as lines come in and the view can hold the line being read while a page goes in above it. */
function logBlocks(state: LogState, keep: (line: LogLineInfo) => boolean): { key: string; lines: LogLineInfo[] }[] {
    const blocks: { key: string; lines: LogLineInfo[] }[] = [];
    let at = 0;
    state.pages.forEach((size, i) => {
        const end = Math.min(at + size, state.lines.length);
        blocks.push({ key: `page${state.pages.length - i}`, lines: state.lines.slice(at, end).filter(keep) });
        at = end;
    });
    blocks.push({ key: 'rest', lines: state.lines.slice(at).filter(keep) });
    return blocks.flatMap((block) =>
        Array.from({ length: Math.ceil(block.lines.length / LINES_PER_BLOCK) }, (_, i) => ({
            key: `${block.key}.${i}`,
            lines: block.lines.slice(i * LINES_PER_BLOCK, (i + 1) * LINES_PER_BLOCK),
        })),
    );
}

/** One log, newest line at the bottom, followed live. The PC redacts the lines; they are shown as sent, in an LTR mono block, never translated. */
export function LogView({ source, file, active, initialFollow = true, initialProblemsOnly = false }: {
    source: LogSource;
    file: string | null;
    /** False while the screen is not in front: no reads then. */
    active: boolean;
    initialFollow?: boolean;
    initialProblemsOnly?: boolean;
}) {
    const pc = useNeedsPc();
    const t = useT();
    const narrow = useWindowDimensions().width < 360;
    const [follow, setFollow] = useState(initialFollow);
    const [problemsOnly, setProblemsOnly] = useState(initialProblemsOnly);
    const [notice, setNotice] = useState<{ ok: boolean; info?: boolean; text: string; detail?: string } | null>(null);
    const log = useLogRead(source, file, { follow, active });
    const readError = useReadError(log.error);
    const earlierError = useReadError(log.earlierError);
    const away = useWaitsForPc();
    const state = log.data;
    const read = state?.read;
    const keep = (line: LogLineInfo) => !problemsOnly || isProblem(line);
    const blocks = state ? logBlocks(state, keep) : [];
    const shown = blocks.flatMap((block) => block.lines);
    const text = shown.map((line) => line.text).join('\n');

    const nothing = () => setNotice({ ok: false, info: true, text: t('mobileApp.logs.nothingYet') });
    const copy = () => {
        if (!text) return nothing();
        Clipboard.setStringAsync(text).then(
            () => setNotice({ ok: true, text: t('logs.copied') }),
            (err: unknown) => setNotice({ ok: false, text: t('mobileApp.logs.copyFailed'), detail: serverText(err) }),
        );
    };
    // The text goes straight to the share sheet; no file is written.
    const share = () => {
        if (!text) return nothing();
        whileSystemPanel(() => Share.share({ message: text })).then(
            () => setNotice(null),
            (err: unknown) => setNotice({ ok: false, text: t('mobileApp.logs.shareFailed'), detail: serverText(err) }),
        );
    };

    if (!state && away && !readError) return <Swap keyed="away"><WaitsForPc /></Swap>;
    if (log.isPending && !state && !log.isError) return <LoadingState title={t('logs.loading')} />;
    if (!state) {
        return <ErrorState title={t('mobileApp.logs.readFailed')} detail={serverText(readError)} onRetry={() => void log.refresh()} />;
    }

    // The line earns its place only when it adds to the picked file name, as a full path does.
    const showPath = read?.source === 'file' && !!read.log_path && read.log_path !== file && !(file === null && !/[\\/]/.test(read.log_path));
    const reason = !read?.available && read?.reason
        ? t(source !== 'model_server' && read.reason === 'no_file' ? 'logs.reason.notWritten' : (REASONS[read.reason] ?? 'mobileApp.logs.readFailed'))
        : undefined;
    const chips = (
        <>
            <Chip
                label={t('logs.follow')}
                role="checkbox"
                selected={follow}
                onPress={() => {
                    setFollow(!follow);
                    // Back on, it follows from the newest line, not from a page read back.
                    if (!follow) void log.refresh();
                }}
                testID="log-follow"
            />
            <Chip label={t('logs.problemsOnly')} role="checkbox" selected={problemsOnly} onPress={() => setProblemsOnly(!problemsOnly)} testID="log-problems-only" />
        </>
    );
    const actions = (
        <LockGroup locked={pc}>
        <Row gap="xs">
            <IconButton locked={pc} icon={RotateCw} variant="outlined" label={t('logs.refresh')} onPress={() => void log.refresh()} disabled={log.isFetching} testID="log-refresh" />
            <IconButton icon={notice?.ok ? Check : Copy} scaled variant="outlined" label={t('logs.copy')} onPress={copy} testID="log-copy" />
            <IconButton icon={Share2} variant="outlined" label={t('mobileApp.logs.share')} onPress={share} testID="log-share" />
        </Row>
        </LockGroup>
    );
    return (
        <Stack gap="md">
            <Stack gap="xs">
                <Text role="caption" tone="muted">{t(SOURCE_HINTS[source])}</Text>
                <Text role="caption" tone="muted">{t('logs.privacy')}</Text>
            </Stack>
            {showPath ? <Text role="caption" tone="secondary">{t('logs.fromFile')}</Text> : null}
            {showPath ? <Text role="caption" mono dir="ltr" align="ltr" selectable>{read?.log_path}</Text> : null}
            {read?.source === 'stream' ? <Text role="caption" tone="secondary">{t('logs.fromStream')}</Text> : null}
            {read?.source === 'stream' && read.base_url ? <Text role="caption" mono dir="ltr" align="ltr" selectable>{read.base_url}</Text> : null}
            {source === 'model_server' && read?.source === 'file' && read.server_answering === false ? (
                <Notice tone="warning" message={t('logs.notAnswering')} />
            ) : null}
            {reason ? <Notice tone="warning" message={reason} detail={read?.detail ?? undefined} testID="log-reason" /> : null}
            {read?.available && read.detail ? <Notice tone="info" role="note" message={read.detail} /> : null}
            {readError ? (
                <Notice tone="danger" message={t('mobileApp.logs.updateFailed')} detail={serverText(readError)} testID="log-update-failed" />
            ) : null}

            {/* The chips share the row with the icon buttons while there is room; below 360 pt the buttons drop under them, never a chip cut short. */}
            <Stack gap="xs">
                <Row gap="sm" align="center">
                    <Stack gap="xs" flex={1}>{chips}</Stack>
                    {narrow ? null : actions}
                </Row>
                {narrow ? <Row justify="end">{actions}</Row> : null}
            </Stack>
            {notice ? (
                <Notice tone={notice.ok ? 'success' : notice.info ? 'info' : 'danger'} message={notice.text} detail={notice.detail} testID="log-notice" />
            ) : null}

            {earlierError ? (
                <Notice tone="danger" message={t('mobileApp.logs.earlierFailed')} detail={serverText(earlierError)} testID="log-earlier-failed" />
            ) : null}
            {read?.available && state.moreBefore ? (
                <Button locked={pc}
                    label={t('mobileApp.logs.showEarlier')}
                    variant="ghost"
                    full
                    busy={log.loadingEarlier}
                    onPress={() => {
                        setFollow(false);
                        void log.loadEarlier();
                    }}
                    testID="log-show-earlier"
                />
            ) : null}

            {read?.available && shown.length === 0 ? (
                <Text role="ui" tone="secondary" testID="log-empty">
                    {problemsOnly && (state.lines.length > 0) ? t('logs.noProblems') : t('logs.empty')}
                </Text>
            ) : shown.length > 0 ? (
                <ScrollBox maxHeight={LOG_BOX_HEIGHT} stickToEnd anchorKey={state.pages.length} testID="log-lines">
                    {blocks.map((block) => (
                        <Text key={block.key} role="caption" mono dir="ltr" align="ltr" selectable testID="log-block">
                            {block.lines.map((line, i) => (
                                <Text key={i} mono tone={line.severity === 'error' ? 'danger' : line.severity === 'warning' ? 'warning' : undefined}>
                                    {i > 0 ? '\n' : null}
                                    {line.text}
                                </Text>
                            ))}
                        </Text>
                    ))}
                </ScrollBox>
            ) : null}
            {(read?.dropped ?? 0) > 0 ? <Text role="caption" tone="muted">{t('logs.older')}</Text> : null}
        </Stack>
    );
}
