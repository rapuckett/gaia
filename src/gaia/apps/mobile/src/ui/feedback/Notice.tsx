// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useT } from '@/i18n/useT';
import { Button } from '../controls/Button';
import { Icon } from '../controls/Icon';
import { IconButton } from '../controls/IconButton';
import { PRESSABLE_MIN_SIZE } from '../controls/Pressable';
import type { Locked } from '../controls/locked';
import { Spinner } from '../controls/Spinner';
import { Check, CircleAlert, Info, TriangleAlert, X } from '../icons';
import { Row } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { TITLE_MAX_FONT_SCALE, useAccessibilityText, useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';
import type { Tone } from '../theme/tone';
import { useCalmFailures } from './CalmFailures';

export type NoticeTone = 'info' | 'warning' | 'danger' | 'success';

export interface NoticeProps {
    tone: NoticeTone;
    title?: string;
    message?: string;
    /** A technical reason kept in its own language, under the message. */
    detail?: string;
    /** `busy` shows a spinner in the button while what it asked for is running. */
    action?: { label: string; onPress: () => void; busy?: boolean; locked?: Locked };
    /** Shows a close button at the end. */
    onDismiss?: () => void;
    /** What a screen reader calls the close button; "Dismiss" when not given. */
    dismissLabel?: string;
    /** `note` or `status` marks advice that isn't an alert; a live region stays polite. */
    role?: 'note' | 'status';
    /** `card` is the desktop's `.model-warning`: a toned title and wider padding; both variants share the tinted box with a 25% border. */
    variant?: 'tint' | 'card';
    /** Shows a spinner in place of the tone icon while the thing the notice describes is still going. */
    busy?: boolean;
    /** Extra content under the text, such as a folded "Details". */
    children?: ReactNode;
    testID?: string;
}

const ICONS = { info: Info, warning: TriangleAlert, danger: CircleAlert, success: Check } as const;
const ICON_TONE: Record<NoticeTone, Tone> = { info: 'accent', warning: 'warning', danger: 'danger', success: 'success' };

function withAlpha(hex: string, alpha: number): string {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) throw new Error(`Notice: expected a #rrggbb color, got ${hex}`);
    return `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${alpha})`;
}

// The icon carries the tone with the color, so it never rests on color alone.
export function Notice({ tone, title, message, detail, action, onDismiss, dismissLabel, role, variant = 'tint', busy, children, testID }: NoticeProps) {
    const t = useT();
    const calm = useCalmFailures();
    // Only the color: a failure keeps its icon and is still announced.
    const shade = calm && tone === 'danger' ? 'info' : tone;
    const { colors, radius, space } = useTheme();
    const largeText = useLargeText();
    // The close button's column squeezes the words apart at these sizes, so it shares a row with the icon above them.
    const closeAbove = useAccessibilityText() && !!onDismiss;
    const bar = { info: colors.accentSolid, warning: colors.accentYellow, danger: colors.danger, success: colors.accentGreen }[shade];
    const bg = { info: colors.accentDim2, warning: colors.accentYellowDim, danger: colors.dangerDim, success: colors.accentGreenDim }[shade];
    const card = variant === 'card';
    // On iOS an accessible ancestor swallows its children, so with buttons only the text block is one element.
    const hasControls = !!action || !!onDismiss || children != null;
    const semantics = {
        accessible: true,
        role,
        accessibilityRole: role ? undefined : tone === 'danger' || tone === 'warning' ? ('alert' as const) : undefined,
        accessibilityLiveRegion: !role && (tone === 'danger' || tone === 'warning') ? ('assertive' as const) : ('polite' as const),
    };
    const mark = busy ? <Spinner size="sm" tone={ICON_TONE[shade]} /> : <Icon icon={ICONS[tone]} size="md" tone={ICON_TONE[shade]} />;
    const close = onDismiss ? <IconButton icon={X} size="sm" label={dismissLabel ?? t('banner.dismiss')} onPress={onDismiss} /> : null;
    const words = (
        <View style={{ flex: closeAbove ? undefined : 1, minWidth: 0, gap: space.xs }}>
            <View {...(hasControls ? semantics : {})} style={{ gap: space.xs }}>
                {title ? (
                    <Text role="ui" weight="semibold" tone={card ? ICON_TONE[shade] : undefined} maxScale={TITLE_MAX_FONT_SCALE}>
                        {title}
                    </Text>
                ) : null}
                {message ? (
                    <Text role="label" tone="secondary">
                        {message}
                    </Text>
                ) : null}
                {detail ? (
                    <Text role="caption" tone="muted" dir="ltr">
                        {detail}
                    </Text>
                ) : null}
            </View>
            {children}
            {action ? <Button variant="secondary" label={action.label} onPress={action.onPress} busy={action.busy} locked={action.locked} full={largeText} shrink={false} /> : null}
        </View>
    );
    return (
        <View
            testID={testID}
            {...(hasControls ? {} : semantics)}
            style={{
                backgroundColor: bg,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: withAlpha(bar, 0.25),
                ...(card ? { paddingHorizontal: 14, paddingVertical: space.md } : { padding: space.md }),
            }}
        >
            {closeAbove ? (
                <View style={{ gap: space.xs }}>
                    <View style={{ minHeight: PRESSABLE_MIN_SIZE, alignItems: 'flex-start', justifyContent: 'center' }}>{mark}</View>
                    {words}
                    {/* After the words in the tree, so it is last in reading and Tab order. */}
                    <View style={{ position: 'absolute', top: 0, end: 0 }}>{close}</View>
                </View>
            ) : (
                <Row gap="md" align="start">
                    <FirstLine role={title ? 'ui' : 'label'} maxScale={title ? TITLE_MAX_FONT_SCALE : undefined}>{mark}</FirstLine>
                    {words}
                    {close}
                </Row>
            )}
        </View>
    );
}
