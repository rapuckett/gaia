// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useT } from '@/i18n/useT';
import { useDemoStore, useInDemo } from '@/state/demo';
import { Icon, ListRow } from '@/ui';
import { X } from '@/ui/icons';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

/** "Leave the demo", first in Settings while the demo runs. */
export function LeaveDemoRow() {
    return useInDemo() ? <LeaveRow /> : null;
}

function LeaveRow() {
    const t = useT();
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);
    return (
        <>
            <ListRow
                title={t('mobileApp.demo.leave')}
                titleMaxScale={TITLE_MAX_FONT_SCALE}
                leading={<Icon icon={X} tone="secondary" />}
                onPress={() => (useDemoStore.getState().changed ? setConfirming(true) : leave(false))}
                testID="demo-leave"
            />
            <LeaveDemoSheet open={confirming} onClose={() => setConfirming(false)} start="leave" pairNext={false} />
        </>
    );
}
