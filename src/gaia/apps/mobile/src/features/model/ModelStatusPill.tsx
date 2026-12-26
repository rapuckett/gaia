// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { lostModelShort } from '@webui/utils/lostModel';
import { isolate } from '@webui/i18n/registry';

import { useActiveModel, useLocalModelStatus } from '@/data';
import { useT } from '@/i18n/useT';
import { View } from 'react-native';

import { FirstLine, Icon, Pressable, useTheme, Row, Stack, StatusDot, Text, type StatusTone } from '@/ui';
import { CircleHelp, Cloud, Cpu } from '@/ui/icons';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { ModelStatusSheet } from './ModelStatusSheet';
import { pillText, type ModelDot } from './modelStatusText';

const DOT_TONE: Record<ModelDot, StatusTone> = {
    loaded: 'success',
    warming: 'running',
    idle: 'idle',
    stopped: 'error',
};

export interface ModelStatusPillProps {
    /** Opens the app's model settings; the sheet shows a link only when this is given. */
    onOpenSettings?: () => void;
    /** One 44 pt bordered button with the short name, truncated, for the drawer's one-row footer. */
    compact?: boolean;
}

/** The model and its state at a glance; opens the status sheet. Mount it in the chat list's footer. */
export function ModelStatusPill({ onOpenSettings, compact }: ModelStatusPillProps) {
    const t = useT();
    const { colors, radius } = useTheme();
    const [open, setOpen] = useState(false);
    const { data } = useLocalModelStatus(open);
    const status = pillText(data, t);
    const active = useActiveModel().data;
    const lost = active?.lost;
    // The server's status can't place a lost model, so it must not read as one on the PC.
    const pill = lost
        ? { ...status, name: null, text: `${lostModelShort(t, lost)} · ${isolate(lost.name, 'ltr')}`, aria: `${lostModelShort(t, lost)} · ${isolate(lost.name, 'ltr')}`, remote: active.place === 'cloud' }
        : status;
    const place = !lost && !pill.remote && pill.name ? t('mobileApp.model.onYourPc') : null;
    const icon = lost && active.place !== 'cloud' ? CircleHelp : pill.remote ? Cloud : Cpu;
    const dot = data && !pill.remote && !lost ? data : null;
    const firstRole = place ? 'caption' : 'label';
    if (compact) {
        return (
            <>
                <Pressable accessibilityLabel={pill.aria} aria-haspopup="dialog" onPress={() => setOpen(true)} minSize={44} testID="model-status-pill">
                    <View style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bgTertiary }}>
                        <Row gap="sm">
                            <Icon icon={icon} size="sm" tone={lost ? 'warning' : 'secondary'} />
                            <Stack flex={1}>
                                <Text role="label" tone="secondary" numberOfLines={1} ellipsize="tail" maxScale={TITLE_MAX_FONT_SCALE} dir={pill.name ? 'ltr' : 'auto'}>
                                    {pill.name ?? pill.text}
                                </Text>
                            </Stack>
                            {dot ? <StatusDot solid tone={DOT_TONE[dot.state]} label={t(`modelStatus.state.${dot.state}`)} /> : null}
                        </Row>
                    </View>
                </Pressable>
                <ModelStatusSheet open={open} onClose={() => setOpen(false)} onOpenSettings={onOpenSettings} />
            </>
        );
    }
    return (
        <>
            <Stack paddingX="lg" paddingY="sm">
                <Pressable accessibilityLabel={pill.aria} aria-haspopup="dialog" onPress={() => setOpen(true)} testID="model-status-pill">
                    <Row gap="sm" align="start">
                        <FirstLine role={firstRole}>
                            <Icon icon={icon} size="sm" tone={lost ? 'warning' : 'secondary'} />
                        </FirstLine>
                        <Stack flex={1}>
                            {place ? <Text role="caption" tone="muted" numberOfLines={1}>{place}</Text> : null}
                            <Text role="label" tone="secondary" numberOfLines={1} dir={pill.name ? 'ltr' : 'auto'}>
                                {pill.name ?? pill.text}
                            </Text>
                        </Stack>
                        {dot ? (
                            <FirstLine role={firstRole}>
                                <StatusDot solid tone={DOT_TONE[dot.state]} label={t(`modelStatus.state.${dot.state}`)} />
                            </FirstLine>
                        ) : null}
                    </Row>
                </Pressable>
            </Stack>
            <ModelStatusSheet open={open} onClose={() => setOpen(false)} onOpenSettings={onOpenSettings} />
        </>
    );
}
