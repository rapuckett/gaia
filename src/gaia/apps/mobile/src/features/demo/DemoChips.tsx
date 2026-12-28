// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { View } from 'react-native';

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
    /** Out of the way for now, though there is something to ask. */
    aside?: boolean;
    /** Told the chip's height, 0 when there is nothing to ask; kept while it is aside. */
    onHeight?(height: number): void;
}

/** Under a sample answer in the demo: what to ask next, sent with one tap. Shows nothing outside the demo. */
export function DemoChips({ sessionId, busy, onSend, aside = false, onHeight }: DemoChipsProps) {
    const demo = useInDemo();
    const text = sampleText(useLocaleCode());
    const count = useMessages(sessionId).data?.messages.length;
    const prompt = sessionId === GARDEN_CHAT ? text.saveChecklist : sessionId === NOTES_CHAT ? text.saveNotes : null;
    const show = demo && prompt !== null && count === 2 && !busy;
    useEffect(() => {
        if (!show) onHeight?.(0);
    }, [show, onHeight]);
    return (
        <Presence show={show && !aside} kind="height">
            {prompt ? (
                <View onLayout={(e) => onHeight?.(e.nativeEvent.layout.height)} testID="demo-chip-room">
                    <Stack paddingX="gutter" paddingY="xs">
                        <Row>
                            <Chip label={prompt} onPress={() => onSend(prompt)} testID="demo-chip" />
                        </Row>
                    </Stack>
                </View>
            ) : null}
        </Presence>
    );
}
