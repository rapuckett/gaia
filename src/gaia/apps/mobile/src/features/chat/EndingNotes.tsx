// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatCutOffTools, type CutOff } from '@webui/utils/turnEnding.core';

import type { GaiaError } from '@/api/errors';
import { useT, type Translate } from '@/i18n/useT';
import { Icon, Row, Stack, Text, FirstLine } from '@/ui';
import { Square } from '@/ui/icons';

import { requestFailureServerText, requestFailureText } from './chatErrors';

export interface Stop {
    state: 'stopped' | 'unconfirmed';
    error?: GaiaError;
}

function stopText(stop: Stop, t: Translate): { text: string; detail?: string } {
    if (stop.state === 'unconfirmed') return { text: t('msg.stoppedUnconfirmed') };
    if (!stop.error) return { text: t('msg.stopped') };
    const detail = requestFailureServerText(stop.error);
    return detail
        ? { text: t('mobileApp.chat.stoppedErrorShort'), detail }
        : { text: t('msg.stoppedError', { error: requestFailureText(stop.error, t) }) };
}

export function StoppedNote({ stop }: { stop: Stop }) {
    const t = useT();
    const { text, detail } = stopText(stop, t);
    return (
        <Row gap="sm" align="start" accessibilityRole="text" testID="stopped-note">
            <FirstLine role="label">
                <Icon icon={Square} size="sm" tone="secondary" />
            </FirstLine>
            <Stack flex={1}>
                <Text role="label" tone="secondary">
                    {text}
                </Text>
                {detail ? (
                    <Text role="caption" tone="muted" dir="ltr" align="ltr" testID="stopped-note-detail">
                        {detail}
                    </Text>
                ) : null}
            </Stack>
        </Row>
    );
}

/** The notice the server closed a cut-off reply with, in the app's language. */
export function CutOffNote({ cutOff, continueShown = false }: { cutOff: CutOff; continueShown?: boolean }) {
    const t = useT();
    return (
        <Text role="label" tone="secondary">
            {t.compose((say) =>
                [
                    cutOff.tools ? say('msg.cutOff.toolsRan', { tools: formatCutOffTools(cutOff.tools, say) }) : '',
                    say(cutOff.notice),
                    // It names the buttons, so only beside them.
                    cutOff.ranCommands && continueShown ? say('msg.cutOff.ranCommands') : '',
                ]
                    .filter(Boolean)
                    .join(' '),
            )}
        </Text>
    );
}
