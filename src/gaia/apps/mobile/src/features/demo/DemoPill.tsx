// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { useDemoStore } from '@/state/demo';
import { Button, Pressable, Sheet, Stack, Text, useTheme } from '@/ui';

import { useLeaveDemo } from './useLeaveDemo';

type Step = 'about' | 'confirm';

export interface LeaveDemoSheetProps {
    open: boolean;
    /** `leaving` when it closes because the person chose to leave. */
    onClose: (leaving?: boolean) => void;
    /** `about` explains the demo first; `leave` goes straight to leaving. */
    start: 'about' | 'leave';
    /** Where leaving goes: how to pair, else the welcome. */
    pairNext: boolean;
}

/** What the demo is and how to leave it. Changes made in it are named before they are dropped. */
export function LeaveDemoSheet({ open, onClose, start, pairNext }: LeaveDemoSheetProps) {
    const t = useT();
    const leave = useLeaveDemo();
    const [step, setStep] = useState<Step>(start === 'about' ? 'about' : 'confirm');
    const close = (leaving = false) => {
        onClose(leaving);
        setStep(start === 'about' ? 'about' : 'confirm');
    };
    const go = () => {
        close(true);
        leave(pairNext);
    };
    const confirming = step === 'confirm';
    return (
        <Sheet
            open={open}
            onClose={() => close()}
            tagged={false}
            title={t(confirming ? 'mobileApp.demo.leaveTitle' : 'mobileApp.demo.title')}
            footer={
                confirming ? (
                    <Stack gap="sm">
                        <Button label={t('mobileApp.demo.leaveYes')} variant="primary" full onPress={go} testID="demo-leave-yes" />
                        <Button label={t('mobileApp.demo.stay')} variant="secondary" full onPress={() => close()} testID="demo-stay" />
                    </Stack>
                ) : (
                    <Stack gap="sm">
                        <Button
                            label={t('mobileApp.demo.pair')}
                            variant="primary"
                            full
                            onPress={() => (useDemoStore.getState().changed ? setStep('confirm') : go())}
                            testID="demo-pair"
                        />
                        <Button label={t('mobileApp.demo.keepLooking')} variant="secondary" full onPress={() => close()} testID="demo-keep-looking" />
                    </Stack>
                )
            }
        >
            <Text role="body" tone="secondary">
                {t(confirming ? 'mobileApp.demo.leaveBody' : 'mobileApp.demo.body')}
            </Text>
        </Sheet>
    );
}

const PILL_HEIGHT = 24;
const PILL_PADDING = 8;

/** "Demo", in every header while the demo runs; opens what it is and how to pair. */
export function DemoPill() {
    const t = useT();
    const { colors, radius } = useTheme();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={t('mobileApp.demo.pillLabel')}
                inline
                hugHeight
                shape={{ radius: radius.full, hug: true }}
                testID="demo-pill"
            >
                <View style={{ alignSelf: 'flex-start', justifyContent: 'center', minHeight: PILL_HEIGHT, paddingHorizontal: PILL_PADDING, borderRadius: radius.full, borderWidth: 1, borderColor: colors.accentYellow, backgroundColor: colors.accentYellowDim }}>
                    <Text role="caption" weight="semibold" tone="warning" numberOfLines={1} compact>
                        {t.bare('mobileApp.demo.pill')}
                    </Text>
                </View>
            </Pressable>
            <LeaveDemoSheet open={open} onClose={() => setOpen(false)} start="about" pairNext />
        </>
    );
}
