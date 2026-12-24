// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useT } from '@/i18n/useT';
import { useDemoStore, useInDemo } from '@/state/demo';
import { Notice, Presence, Stack } from '@/ui';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

/** At the top of the first chat the demo opens: what this is. Closed once, it stays closed until GAIA starts again. */
export function DemoIntro() {
    return useInDemo() ? <Intro /> : null;
}

function Intro() {
    const t = useT();
    const seen = useDemoStore((s) => s.introSeen);
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);
    return (
        <>
            <Presence show={!seen} kind="height">
                <Stack paddingX="lg" paddingY="xs">
                    <Notice
                        tone="info"
                        message={t('mobileApp.demo.body')}
                        action={{ label: t('mobileApp.demo.pair'), onPress: () => (useDemoStore.getState().changed ? setConfirming(true) : leave(true)) }}
                        onDismiss={() => useDemoStore.setState({ introSeen: true })}
                        testID="demo-intro"
                    />
                </Stack>
            </Presence>
            <LeaveDemoSheet open={confirming} onClose={() => setConfirming(false)} start="leave" pairNext />
        </>
    );
}
