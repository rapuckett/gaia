// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { useVoiceStore, type VoiceLogRow } from '@/state/voice';
import { FirstLine, Icon, Row, Sheet, Stack, Surface, Text } from '@/ui';
import { space } from '@/ui/tokens/space';
import { Check, Info, Mic, ShieldQuestion, Volume2, Wrench, X } from '@/ui/icons';

import { keepStepNames } from '../chat/activity/stepNames';
import { Markdown } from '../chat/markdown/Markdown';

function LogRow({ row }: { row: VoiceLogRow }) {
    const t = useT();
    const waiting = useVoiceStore((s) => s.waiting) && row.kind === 'tool' && !row.done;
    const label = waiting ? t('activity.waiting') : row.label;
    // Your own no is not a failure: the sentence says it all.
    const declined = !!row.step?.declined;
    if (row.kind === 'answer') {
        return (
            <Surface tone="card" radius="lg" padding="md">
                <Markdown text={row.text} />
            </Surface>
        );
    }
    const icon = row.kind === 'user' ? Mic : row.kind === 'status' ? Volume2 : row.kind === 'tool' ? Wrench : Info;
    return (
        <Row gap="md" align="start" testID={`voice-log-${row.kind}`}>
            <FirstLine role={row.kind === 'tool' ? 'ui' : 'body'} inset={row.kind === 'tool' ? space.sm : 0}>
                <Icon icon={icon} size="sm" tone={row.kind === 'user' ? 'accent' : 'muted'} />
            </FirstLine>
            {row.kind === 'tool' ? (
                <Surface tone="card" radius="lg" padding="sm">
                    <Stack gap="xs">
                        <Row gap="xs" align="center">
                            {row.done ? <Icon icon={row.ok === false ? X : Check} size="sm" tone={declined ? 'muted' : row.ok === false ? 'danger' : 'success'} /> : null}
                            {waiting ? <Icon icon={ShieldQuestion} size="sm" tone="muted" /> : null}
                            <Text role="ui" mono dir="ltr">
                                {row.tool ?? ''}
                            </Text>
                        </Row>
                        {label ? (
                            <Text role="caption" tone="muted" dir="auto">
                                {keepStepNames(label, row.step)}
                            </Text>
                        ) : null}
                        {row.result && !declined ? (
                            <Text role="caption" tone={row.ok === false ? 'danger' : 'success'} dir="auto">
                                {row.result}
                            </Text>
                        ) : null}
                    </Stack>
                </Surface>
            ) : (
                <Stack flex={1}>
                    <Text role="body" dir="auto">
                        {row.text}
                    </Text>
                </Stack>
            )}
        </Row>
    );
}

/** "What GAIA did": what you said, what she said while working, her tool calls and the full answer. */
export function VoiceWorkSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
    const t = useT();
    const log = useVoiceStore((s) => s.log);
    return (
        <Sheet open={open} onClose={onClose} title={t('voice.did')} scrollToEnd scrollTestID="voice-work-sheet">
            <Stack gap="md">
                {log.map((row) => (
                    <LogRow key={row.id} row={row} />
                ))}
            </Stack>
        </Sheet>
    );
}
