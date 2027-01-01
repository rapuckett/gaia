// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { isolate, isolateUnit } from '@webui/i18n/registry';

import { Icon, Pressable, Row, Swap, Text, useTheme } from '@/ui';
import { ChevronDown } from '@/ui/icons';

import { ChipMeasure, useChipCollapsed, useFolderRoom, useModelRoom } from './ChipFitContext';
import { ICON_ONLY_WIDTH, type ChipId } from './chipRoom';

export interface ControlChipProps {
    label: string;
    icon: LucideIcon;
    onPress?: () => void;
    /** A chevron after the label marks a chip that opens a menu. */
    menu?: boolean;
    /** The menu is open now; a menu chip reports it. */
    expanded?: boolean;
    warning?: boolean;
    /** The icon's own color, e.g. the place hue; a warning's tone wins over it. */
    iconColor?: string;
    /** A setting that is on: the accent-dim fill and accent glyph of the desktop's `is-on` chip. */
    active?: boolean;
    /** `active` is a switch's on state, not a menu's: read as a switch that is on or off. */
    toggle?: boolean;
    /** Which chip this is, so the row can drop its label when space runs out; the model's never goes. */
    chip: ChipId;
    /** The label is a value, not UI copy: a model id stays `ltr`, a folder name follows its own script (`auto`). */
    value?: 'ltr' | 'auto';
    /** How many more the chip stands for ("+2"), after its label; a long label is cut before it. */
    count?: string;
    disabled?: boolean;
    /** A long model name is cut with "…" to the room the other chips leave, instead of scrolling the row. */
    truncate?: boolean;
    /** Where the model runs ("Local" or the provider), after its name when the row has room: "Gemma 4 E4B · Local". */
    place?: string | null;
    /** A shorter label the row falls back to, after every other chip has given way, rather than losing the words. */
    shortLabel?: string;
    /** Names the state the face shows: when it changes, the old face fades into the new one. The button itself stays, with its press and screen-reader focus. */
    faceKey?: string;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    testID?: string;
}

const MODEL_CHIP_MIN = 44;
const TRUNCATED_MIN = 64;
/** A folder's name is cut past this, as the desktop caps its folder chip. */
const FOLDER_NAME_MAX = 140;

/** A flat control in the message box's bottom row, as the desktop's composer chips: an icon, a short label and a chevron. */
export function ControlChip({ label, icon, onPress, menu, expanded, warning, iconColor, active, toggle, chip, disabled, place, shortLabel, faceKey, accessibilityLabel, accessibilityHint, testID, value, truncate, count }: ControlChipProps) {
    const { colors, radius } = useTheme();
    const tone = warning ? 'warning' : active ? 'accent' : 'secondary';
    const collapsed = useChipCollapsed(chip);
    const room = useModelRoom();
    const folderCap = useFolderRoom();
    // Icon, two or three letters, "…" and the chevron.
    const cap = truncate && room !== undefined ? Math.max(TRUNCATED_MIN, Math.floor(room)) : undefined;
    const placeHidden = useChipCollapsed('place');
    const shortened = useChipCollapsed('internetOffShort') && shortLabel !== undefined;
    // One line, so an ellipsis cuts the place before the name; each stays one island in Arabic.
    const text = (placed: boolean, of: string) => (placed && place ? [value === 'ltr' ? isolate(of, 'ltr') : of, isolateUnit(place)].join(' · ') : of);
    const faceOf = (content: ReactNode) => {
        const face = active ? (
            <View style={{ backgroundColor: colors.accentDim, borderRadius: radius.md, paddingHorizontal: 6, marginHorizontal: -6, paddingVertical: 4 }}>{content}</View>
        ) : (
            content
        );
        return faceKey === undefined ? face : <Swap keyed={faceKey}>{face}</Swap>;
    };
    const content = (compact: boolean, placed = false, of = label) => (
        <Row gap="xs">
            <View style={{ flexShrink: 0 }}>
                <Icon icon={icon} size="sm" tone={tone} color={warning || active ? undefined : iconColor} />
            </View>
            {compact ? null : (
                <View style={chip === 'folder' ? { flexShrink: 1, maxWidth: FOLDER_NAME_MAX } : { flexShrink: chip === 'model' ? 1 : 0 }}>
                    <Text role="label" tone={tone} numberOfLines={1} compact dir={placed && place ? undefined : value} ellipsize={chip === 'folder' ? 'middle' : undefined}>
                        {text(placed, of)}
                    </Text>
                </View>
            )}
            {count && !compact ? (
                <View style={{ flexShrink: 0 }}>
                    <Text role="label" tone={tone} compact dir="ltr" testID={testID ? `${testID}-count` : undefined}>
                        {count}
                    </Text>
                </View>
            ) : null}
            {menu && !compact ? (
                <View style={{ flexShrink: 0 }}>
                    <Icon icon={ChevronDown} size="sm" tone="muted" />
                </View>
            ) : null}
        </Row>
    );
    return (
        <View style={{ flexShrink: chip === 'model' ? 1 : 0, minWidth: chip === 'model' ? MODEL_CHIP_MIN : 0, maxWidth: cap ?? (chip === 'folder' && folderCap !== undefined ? folderCap : '100%') }}>
            <ChipMeasure id={chip}>{content(false)}</ChipMeasure>
            {shortLabel !== undefined ? <ChipMeasure id="internetOffShort">{content(false, false, shortLabel)}</ChipMeasure> : null}
            {place ? <ChipMeasure id="place">{content(false, true)}</ChipMeasure> : null}
            <Pressable
                accessibilityRole={toggle ? 'switch' : undefined}
                aria-checked={toggle ? !!active : undefined}
                onPress={onPress}
                disabled={disabled}
                accessibilityLabel={accessibilityLabel ?? label}
                accessibilityHint={accessibilityHint}
                aria-expanded={menu ? !!expanded : undefined}
                aria-haspopup={menu ? 'menu' : undefined}
                minSize={44}
                inline={collapsed}
                testID={testID}
            >
                {faceOf(
                    collapsed ? (
                        // Narrower than its touch target, which hit slop keeps at 44: the room goes to the model's name.
                        <View style={{ width: ICON_ONLY_WIDTH, alignItems: 'center' }}>{content(true)}</View>
                    ) : (
                        content(false, !placeHidden, (shortened && shortLabel) || label)
                    ),
                )}
            </Pressable>
        </View>
    );
}
