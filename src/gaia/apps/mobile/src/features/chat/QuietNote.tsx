// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';

import { Chip, Stack, Text } from '@/ui';

export interface QuietNoteProps {
    icon: LucideIcon;
    label: string;
    /** The full sentence the chip stands for; said as the hint and shown once opened. */
    text: string;
    /** More detail under the sentence once opened. */
    children?: ReactNode;
    testID?: string;
}

/** A caveat as a short chip instead of a sentence under every turn; a tap opens the full text and any list beneath it. */
export function QuietNote({ icon, label, text, children, testID }: QuietNoteProps) {
    const [open, setOpen] = useState(false);
    return (
        <Stack gap="xs" testID={testID}>
            <Chip icon={icon} label={label} hint={open ? undefined : text} onPress={() => setOpen((v) => !v)} testID={testID ? `${testID}-chip` : undefined} />
            {open ? (
                <Stack gap="xs" testID={testID ? `${testID}-detail` : undefined}>
                    <Text role="caption" tone="secondary" dir="auto">
                        {text}
                    </Text>
                    {children}
                </Stack>
            ) : null}
        </Stack>
    );
}
