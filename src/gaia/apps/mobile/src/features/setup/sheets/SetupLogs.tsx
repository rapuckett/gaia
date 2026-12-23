// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useRef, useState, type ComponentRef } from 'react';
import { ScrollView, View } from 'react-native';

import { useT } from '@/i18n/useT';
import { SaveReportAction } from '@/features/logs/SaveReportAction';
import { Button, Disclosure, Notice, Presence, Row, Sheet, Stack, Swap, Text, useTheme } from '@/ui';
import { Archive, Check, Copy, ScrollText } from '@/ui/icons';
import type { SetupLogStage, SetupRunStatus } from '@webui/types';

import { logsByStage } from './logLines';

const LOG_HEIGHT = 220;

/** A log that opens at its newest line and follows it until the reader scrolls up; scrolling back down follows again. */
function FollowLog({ lines }: { lines: string[] }) {
    const { colors, radius, space } = useTheme();
    const box = useRef<ComponentRef<typeof ScrollView>>(null);
    const pinned = useRef(true);
    return (
        <View
            style={{ height: LOG_HEIGHT, backgroundColor: colors.bgCard, borderRadius: radius.md, padding: space.sm }}>
            <ScrollView
                ref={box}
                nestedScrollEnabled
                onContentSizeChange={() => {
                    if (pinned.current) box.current?.scrollToEnd({ animated: false });
                }}
                onScroll={(e) => {
                    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                    pinned.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 8;
                }}
                scrollEventThrottle={64}
            >
                <Text mono role="caption" dir="ltr" align="ltr" selectable>
                    {lines.join('\n')}
                </Text>
            </ScrollView>
        </View>
    );
}

/** One stage's log with its Copy button, which says when it worked or why it didn't. */
function StageLog({ stage, lines }: { stage: SetupLogStage; lines: string[] }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
    const copy = () => Clipboard.setStringAsync(lines.join('\n')).then(() => setCopied('ok'), () => setCopied('failed'));
    return (
        <Disclosure title={t(`setup.logs.${stage}`)} open={open} onToggle={() => setOpen((o) => !o)}>
            <Stack gap="sm">
                <FollowLog lines={lines} />
                <Row justify="end">
                    <Button
                        variant="ghost"
                        size="sm"
                        icon={copied === 'ok' ? Check : Copy}
                        label={t(copied === 'ok' ? 'msg.copied' : 'setup.logs.copy')}
                        onPress={() => void copy()}
                        testID={`setup-log-copy-${stage}`}
                    />
                </Row>
                <Presence show={copied === 'failed'} kind="height">{copied === 'failed' ? <Notice tone="danger" message={t('settings.messaging.copyFailed')} /> : null}</Presence>
            </Stack>
        </Disclosure>
    );
}

/**
 * "Logs and report": a real button under the step rail that opens each stage's log, with Copy, and the troubleshooting report.
 * A failed step turns the button danger-toned (a cross-fade); it never opens the sheet by itself.
 * The report is the PC's to save, so a phone only says so when the PC refuses it.
 */
export function SetupLogsEntry({
    run,
    before,
    failed = false,
}: {
    run: SetupRunStatus | null;
    before?: Partial<Record<SetupLogStage, string[]>>;
    failed?: boolean;
}) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Row justify="end">
                <Swap keyed={failed}>
                    <Button
                        label={t('setup.logs.entry')}
                        icon={ScrollText}
                        variant={failed ? 'danger' : 'secondary'}
                        onPress={() => setOpen(true)}
                        testID="setup-logs-entry"
                    />
                </Swap>
            </Row>
            <Sheet open={open} onClose={() => setOpen(false)} title={t('setup.logs.entry')}>
                <Stack gap="sm" testID="setup-logs">
                    {logsByStage(run, before).map(({ stage, lines }) => (
                        <StageLog key={stage} stage={stage} lines={lines} />
                    ))}
                    <Text role="caption" tone="muted">
                        {t('setup.logs.reportNote')}
                    </Text>
                    <SaveReportAction
                        label={t('setup.logs.report')}
                        icon={Archive}
                        failedKey="setup.logs.reportFailed"
                        refusedDetail={t('setup.logs.reportOnPc')}
                        testID="setup-report-pc-only"
                    />
                </Stack>
            </Sheet>
        </>
    );
}
