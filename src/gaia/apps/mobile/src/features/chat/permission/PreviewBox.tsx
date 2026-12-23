// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { useDirection, useT } from '@/i18n/useT';
import { Surface, Text, useTheme, VScrollFade } from '@/ui';
import { lineHeightOf } from '@/ui/text/Text';

/** The least the box shows of a longer text, in lines. */
const MIN_LINES = 3;

/** The preview's sizes at the person's text size: a line of its code, and the least height it is worth showing at. */
export function usePreviewSizes(maxScale: number): { line: number; min: number } {
    const { type, space } = useTheme();
    const { fontScale } = useWindowDimensions();
    const rtl = useDirection() === 'rtl';
    const line = lineHeightOf(type.caption, 'caption', rtl) * Math.min(fontScale, maxScale);
    // Its lines, the count under them, the padding and the border.
    return { line, min: Math.ceil((MIN_LINES + 1) * line + 2 * space.sm + 2) };
}

/**
 * What the call does, wrapped, scrolling inside `maxHeight` with a count of the lines still below. The count has its own
 * strip under the text, kept while the text overflows, so reaching the end moves nothing. `undrawn` lines count as below.
 */
export function PreviewBox({ maxHeight, line, maxScale, undrawn = 0, onContent, children }: { maxHeight: number; line: number; maxScale: number; undrawn?: number; onContent?(height: number): void; children: ReactNode }) {
    const t = useT();
    const { colors, space } = useTheme();
    const [seen, setSeen] = useState({ content: 0, below: 0 });
    const onHidden = useCallback(
        (content: number, below: number) => {
            setSeen({ content, below });
            onContent?.(content + 2);
        },
        [onContent],
    );
    const inner = maxHeight - 2;
    const overflows = undrawn > 0 || seen.content > inner + 1;
    const strip = Math.ceil(line) + space.xs;
    // The bottom padding isn't a line.
    const lines = overflows ? Math.max(0, Math.ceil((seen.below - space.sm) / line)) + undrawn : 0;
    return (
        <Surface tone="recessed" radius="sm" border testID="perm-preview-box">
            <VScrollFade maxHeight={overflows ? inner - strip : inner} background={colors.bgRecessed} onHidden={onHidden} testID="perm-preview">
                <View style={{ padding: space.sm }}>{children}</View>
            </VScrollFade>
            {overflows ? (
                <View style={{ height: strip, paddingHorizontal: space.sm }} testID="perm-preview-more">
                    {lines > 0 ? (
                        <Text role="caption" tone="secondary" weight="medium" maxScale={maxScale} numberOfLines={1}>
                            {t.bare(lines === 1 ? 'msg.moreLines.one' : 'msg.moreLines.other', { n: lines })}
                        </Text>
                    ) : null}
                </View>
            ) : null}
        </Surface>
    );
}
