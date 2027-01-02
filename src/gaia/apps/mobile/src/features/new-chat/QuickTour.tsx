// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { useT } from '@/i18n/useT';
import { Button, Collapse, Icon, IconButton, Pressable, Row, Stack, Surface, Swap, Text, useTheme } from '@/ui';
import { ChevronRight, X } from '@/ui/icons';

import { endQuickTour, loadQuickTour, useQuickTourStore } from './quickTour';

const STEPS = [
    { title: 'tour.prompt.title', hint: 'tour.prompt.hint' },
    { title: 'tour.files.title', hint: 'mobileApp.tour.files' },
    { title: 'tour.privacy.title', hint: 'tour.privacy.hint' },
] as const;

interface QuickTourProps {
    /** Everything the tour describes is on screen: a PC that answers, where attaching, Cloud and Private work. */
    available: boolean;
    /** Puts the example in the message box; it never sends. */
    onExample: (example: string) => void;
}

/** The first new chat's short guide: one card in the page, never over a control. */
export function QuickTour({ available, onExample }: QuickTourProps) {
    const t = useT();
    const { space } = useTheme();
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
    const close = <IconButton icon={X} size="sm" label={t('tour.close')} onPress={endQuickTour} testID="quick-tour-close" />;
    return (
        <Collapse show={available && status === 'due'} gap={space.lg}>
            <Surface tone="card" radius="lg" padding="md" border testID="quick-tour" accessibilityLabel={t('tour.title')}>
                <Stack gap="md">
                    <View accessibilityLiveRegion="polite">
                        <Swap keyed={step}>
                            {current === undefined ? (
                                <Row gap="sm" align="start">
                                    <View style={{ flex: 1 }}>
                                        <Pressable accessibilityLabel={`${t('tour.title')}. ${t('mobileApp.tour.invite')}`} onPress={() => go(1)} testID="quick-tour-open">
                                            <Row gap="sm" align="center">
                                                <Stack gap="xs" flex={1}>
                                                    <Text role="ui" weight="semibold">
                                                        {t('tour.title')}
                                                    </Text>
                                                    <Text role="label" tone="secondary">
                                                        {t('mobileApp.tour.invite')}
                                                    </Text>
                                                </Stack>
                                                <Icon icon={ChevronRight} size="sm" tone="muted" />
                                            </Row>
                                        </Pressable>
                                    </View>
                                    {close}
                                </Row>
                            ) : (
                                <Stack gap="xs">
                                    <Row gap="sm" align="start">
                                        <Stack gap="xs" flex={1}>
                                            <Text role="caption" tone="muted">
                                                {isolate(`${step} / ${STEPS.length}`, 'ltr')}
                                            </Text>
                                            <Text role="ui" weight="semibold" accessibilityRole="header">
                                                {t(current.title)}
                                            </Text>
                                        </Stack>
                                        {close}
                                    </Row>
                                    <Text role="label" tone="secondary">
                                        {t(current.hint)}
                                    </Text>
                                </Stack>
                            )}
                        </Swap>
                    </View>
                    {current === undefined ? null : (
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
                    )}
                </Stack>
            </Surface>
        </Collapse>
    );
}
