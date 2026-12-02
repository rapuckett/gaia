// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useT } from '@/i18n/useT';
import { Button, Stack, Text } from '@/ui';

// A description longer than this is cut at two lines, with Show more.
const CUT_ABOVE_CHARS = 110;

/** A skill's description, cut at two lines until the reader asks for the rest. */
export function SkillDescription({ text }: { text: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Stack gap="xs" align="start">
            <Text role="label" tone="secondary" numberOfLines={open ? undefined : 2}>{text}</Text>
            {text.length > CUT_ABOVE_CHARS ? (
                <Button variant="secondary" size="sm" label={t(open ? 'settings.skills.less' : 'settings.skills.more')} onPress={() => setOpen(!open)} />
            ) : null}
        </Stack>
    );
}
