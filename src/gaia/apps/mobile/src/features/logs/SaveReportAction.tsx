// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useSaveSetupReport } from '@/data';
import { describeError, useT } from '@/i18n/useT';
import { Button, Notice, Stack, Text } from '@/ui';
import type { LucideIcon } from '@/ui/icons';
import { isolate } from '@webui/i18n/registry';
import { formatSize } from '@webui/utils/format';

import { PcOnlyAction } from './PcOnlyAction';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** The web's report button: the PC writes the report and the phone shows its file name; a PC that refuses the route keeps the PC-only button. */
export function SaveReportAction({ label, icon, note, failedKey, testID, full = true, refusedDetail }: {
    label: string;
    icon: LucideIcon;
    note?: string;
    failedKey: 'setup.logs.reportFailed' | 'logs.saveAllFailed';
    testID: string;
    full?: boolean;
    /** The line shown when the route refuses a phone. */
    refusedDetail: string;
}) {
    const pc = useNeedsPc();
    const t = useT();
    const refused = useDeviceRefused('POST', ENDPOINTS.setupReport);
    const save = useSaveSetupReport();
    if (refused) {
        return <PcOnlyAction label={label} icon={icon} note={note} detail={refusedDetail} full={full} testID={testID} />;
    }
    return (
        <Stack gap="sm">
            <Button locked={pc}
                full={full}
                wrap
                label={label}
                icon={icon}
                busy={save.isPending}
                onPress={() => {
                    save.reset();
                    save.mutate();
                }}
                testID={testID}
            />
            {note ? <Text role="caption" tone="muted">{note}</Text> : null}
            {save.data ? (
                <Notice
                    tone="success"
                    message={t('mobileApp.logs.reportSaved', { name: isolate(save.data.name, 'ltr'), size: isolate(formatSize(save.data.size_bytes), 'ltr') })}
                    testID={`${testID}-saved`}
                />
            ) : null}
            {save.error ? (
                <Notice tone="danger" message={t(failedKey, { error: describeError(save.error, t) })} testID={`${testID}-failed`} />
            ) : null}
        </Stack>
    );
}
