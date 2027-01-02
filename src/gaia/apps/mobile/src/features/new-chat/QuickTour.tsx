// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { useT } from '@/i18n/useT';
import { Button, Collapse, FirstLine, Icon, IconButton, Pressable, PRESSABLE_MIN_SIZE, Row, Stack, Surface, Swap, Text, useTheme } from '@/ui';
import { ChevronRight, X } from '@/ui/icons';

import { endQuickTour, loadQuickTour, useQuickTourStore } from './quickTour';

const STEPS = [
    { title: 'tour.prompt.title', hint: 'tour.prompt.hint' },
    { title: 'tour.files.title', hint: 'mobileApp.tour.files' },
    { title: 'tour.privacy.title', hint: 'tour.privacy.hint' },
] as const;

// Kept free at the end of the first line for the close button over the corner.
const CLOSE_ROOM = 36;

interface QuickTourProps {
    /** Everything the tour describes is on screen: a PC that answers, where attaching, Cloud and Private work. */
    available: boolean;
    /** Puts the example in the message box; it never sends. */
    onExample: (example: string) => void;
}

/** The first new chat's short guide: one card in the page, never over a control. */
export function QuickTour({ available, onExample }: QuickTourProps) {
    const t = useT();
    const { space, radius } = useTheme();
    const status = useQuickTourStore((s) => s.status);
    const step = useQuickTourStore((s) => s.step);
    useEffect(() => {
        if (available && status === 'unread') void loadQuickTour();
    }, [available, status]);
    const go = (next: number) => {
        useQuickTourStore.setState({ step: next });
        // Android and web read the live region below.
        const shown = STEPS[next - 1];
        if (shown && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`${next} / ${STEPS.length}. ${t(shown.title)}. ${t(shown.hint)}`);
    };
    const current = STEPS[step - 1];
    return (
        <Collapse show={available && status === 'due'} gap={space.lg}>
            <View testID="quick-tour" accessibilityLabel={t('tour.title')}>
                <Swap keyed={current === undefined ? 'invite' : 'steps'}>
                    {current === undefined ? (
                        <Pressable accessibilityLabel={t('mobileApp.tour.startLabel')} accessibilityHint={t('mobileApp.tour.invite')} onPress={() => go(1)} shape={{ radius: radius.lg }} testID="quick-tour-open">
                            <Surface tone="card" radius="lg" padding="md" border testID="quick-tour-surface">
                                <Row gap="none" align="end">
                                    <Stack gap="xs" flex={1}>
                                        <View style={{ paddingEnd: CLOSE_ROOM }}>
                                            <Text role="ui" weight="semibold">
                                                {t('tour.title')}
                                            </Text>
                                        </View>
                                        <Text role="label" tone="secondary">
                                            {t('mobileApp.tour.invite')}
                                        </Text>
                                    </Stack>
                                    {/* Centered under the close button, past the card's border and padding. */}
                                    <View testID="quick-tour-arrow" style={{ width: PRESSABLE_MIN_SIZE - 2 * (space.md + 1), alignItems: 'center' }}>
                                        <Icon icon={ChevronRight} size="sm" tone="muted" />
                                    </View>
                                </Row>
                            </Surface>
                        </Pressable>
                    ) : (
                        <Surface tone="card" radius="lg" padding="md" border testID="quick-tour-surface">
                            <Stack gap="md">
                                <View accessibilityLiveRegion="polite">
                                    <Swap keyed={step}>
                                        <Stack gap="xs">
                                            <View style={{ paddingEnd: CLOSE_ROOM }}>
                                                <Stack gap="xs">
                                                    <Text role="caption" tone="muted">
                                                        {isolate(`${step} / ${STEPS.length}`, 'ltr')}
                                                    </Text>
                                                    <Text role="ui" weight="semibold" accessibilityRole="header">
                                                        {t(current.title)}
                                                    </Text>
                                                </Stack>
                                            </View>
                                            <Text role="label" tone="secondary">
                                                {t(current.hint)}
                                            </Text>
                                        </Stack>
                                    </Swap>
                                </View>
                                <Row gap="sm" wrap justify="end">
                                    {step === 1 ? <Button size="sm" variant="ghost" label={t('tour.try')} onPress={() => onExample(t.bare('tour.prompt.example'))} testID="quick-tour-try" /> : null}
                                    {step > 1 ? <Button size="sm" variant="secondary" label={t('setup.back')} onPress={() => go(step - 1)} testID="quick-tour-back" /> : null}
                                    <Button
                                        size="sm"
                                        variant="primary"
                                        label={step === STEPS.length ? t('voice.gotIt') : t('tour.next')}
                                        onPress={step === STEPS.length ? endQuickTour : () => go(step + 1)}
                                        testID="quick-tour-next"
                                    />
                                </Row>
                            </Stack>
                        </Surface>
                    )}
                </Swap>
                {/* Beside the card's button, not inside it, and after its words in reading order. */}
                <View testID="quick-tour-corner" style={{ position: 'absolute', top: space.md + 1, end: 0 }}>
                    <FirstLine role={current === undefined ? 'ui' : 'caption'} markHeight={PRESSABLE_MIN_SIZE}>
                        <IconButton icon={X} size="sm" label={t('tour.close')} onPress={endQuickTour} testID="quick-tour-close" />
                    </FirstLine>
                </View>
            </View>
        </Collapse>
    );
}
