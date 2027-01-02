// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import { useWindowDimensions } from 'react-native';
import { useDirection } from '@/i18n/useT';
import { useTheme } from '../theme/ThemeProvider';
import { a11yVisibility } from '../theme/a11y';
import { toneColor, type Tone } from '../theme/tone';

const SIZES = { sm: 16, md: 20, lg: 24, xl: 40 } as const;

/** A `scaled` icon stops growing with the person's text size here. */
export const ICON_MAX_FONT_SCALE = 1.5;

// Icons that point along the reading direction mirror in right-to-left text (as in index.css).
const DIRECTIONAL = new Set([
    'ChevronRight',
    'ChevronLeft',
    'ArrowRight',
    'ArrowLeft',
    'CornerDownRight',
    'PanelLeftClose',
    'PanelLeftOpen',
]);

/** The drawn size in points of an icon of `size`, the same figure `Icon` uses. */
export function useIconPx(size: keyof typeof SIZES, scaled?: boolean, maxScale: number = ICON_MAX_FONT_SCALE): number {
    const { fontScale } = useWindowDimensions();
    return SIZES[size] * (scaled ? Math.min(Math.max(fontScale, 1), ICON_MAX_FONT_SCALE, maxScale) : 1);
}

export interface IconProps {
    icon: LucideIcon;
    size?: keyof typeof SIZES;
    tone?: Tone;
    /** A color that replaces the tone's, e.g. a place hue. */
    color?: string;
    /** With `color`: a faint fill of the same color inside the outline, as the chat icons have. */
    duo?: boolean;
    label?: string;
    /** Points the way it is drawn, in every language (a left-to-right path). */
    fixed?: boolean;
    /** Grows with the person's text size, up to 1.5x: for an icon that goes with words. */
    scaled?: boolean;
    /** Where the words beside a `scaled` icon stop growing, when that is sooner. */
    maxScale?: number;
}

export function Icon({ icon: Glyph, size = 'md', tone = 'secondary', color, duo, label, fixed, scaled, maxScale = ICON_MAX_FONT_SCALE }: IconProps) {
    const { colors } = useTheme();
    const rtl = useDirection() === 'rtl';
    const mirror = rtl && !fixed && DIRECTIONAL.has(Glyph.displayName ?? '');
    const px = useIconPx(size, scaled, maxScale);
    return (
        <Glyph
            size={px}
            color={color ?? toneColor(colors, tone)}
            {...(duo && color ? { fill: `${color}1F` } : null)}
            accessibilityLabel={label}
            {...a11yVisibility({ accessible: !!label, importantForAccessibility: label ? 'yes' : 'no-hide-descendants' })}
            style={mirror ? { transform: [{ scaleX: -1 }] } : undefined}
        />
    );
}
