// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useWindowDimensions } from 'react-native';

import { useT } from '@/i18n/useT';
import { FileName, Notice, Text, useTheme, VScrollFade } from '@/ui';

import type { Attachment } from './useAttachments';

/** How much of the screen the notice may take before it scrolls. */
const SCREEN_SHARE = 0.25;

/** Which attached files hold Send and what to do about them, one name to a line. */
export function RefusedNotice({ files, inScroll }: { files: Attachment[]; /** It sits in a list that already scrolls. */ inScroll?: boolean }) {
    const t = useT();
    const { colors } = useTheme();
    const { height } = useWindowDimensions();
    const unreadable = files.filter((a) => !a.retryable);
    const interrupted = files.filter((a) => a.retryable);
    const groups = [
        ...(unreadable.length ? [{ say: t.plural('mobileApp.composer.removeListed', unreadable.length), files: unreadable }] : []),
        ...(interrupted.length ? [{ say: t.plural('mobileApp.composer.retryListed', interrupted.length), files: interrupted }] : []),
    ];
    const names = (of: Attachment[]) => of.map((a) => (
        <FileName key={a.id} role="label" compact>
            {a.name}
        </FileName>
    ));
    const [first, second] = groups;
    if (!first) return null;
    const notice = (
        <Notice tone="danger" message={first.say} testID="composer-refused">
            {names(first.files)}
            {second ? (
                <>
                    <Text role="label" tone="secondary">
                        {second.say}
                    </Text>
                    {names(second.files)}
                </>
            ) : null}
        </Notice>
    );
    if (inScroll) return notice;
    return (
        <VScrollFade maxHeight={Math.round(height * SCREEN_SHARE)} background={colors.bgPrimary} keyboardShouldPersistTaps="handled">
            {notice}
        </VScrollFade>
    );
}
