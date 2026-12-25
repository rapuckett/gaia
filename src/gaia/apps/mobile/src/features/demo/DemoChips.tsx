// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMessages } from '@/data';
import { useLocaleCode } from '@/i18n/useT';
import { useInDemo } from '@/state/demo';
import { Chip, Presence, Row, Stack } from '@/ui';

import { GARDEN_CHAT, NOTES_CHAT, sampleText } from './sample';

interface DemoChipsProps {
    sessionId: string;
    /** A reply is running or waiting, so nothing new can be asked yet. */
    busy: boolean;
    onSend: (message: string) => void;
}

/** Under a sample answer in the demo: what to ask next, sent with one tap. Shows nothing outside the demo. */
export function DemoChips({ sessionId, busy, onSend }: DemoChipsProps) {
    const demo = useInDemo();
    const text = sampleText(useLocaleCode());
    const count = useMessages(sessionId).data?.messages.length;
    const prompt = sessionId === GARDEN_CHAT ? text.saveChecklist : sessionId === NOTES_CHAT ? text.saveNotes : null;
    const show = demo && prompt !== null && count === 2 && !busy;
    return (
        <Presence show={show} kind="height">
            {prompt ? (
                <Stack paddingX="gutter" paddingY="xs">
                    <Row>
                        <Chip label={prompt} onPress={() => onSend(prompt)} testID="demo-chip" />
                    </Row>
                </Stack>
            ) : null}
        </Presence>
    );
}
