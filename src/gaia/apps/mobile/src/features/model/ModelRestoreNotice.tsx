// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';

import { isMessageKey, isolate, keepTogether } from '@webui/i18n/registry';
import { restoreFailedText } from '@webui/utils/restoreNotice';

import { useActiveModel } from '@/data';
import { useRunModeSheet } from '@/features/composer/RunModeChip';
import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';
import { Notice, Presence, Text } from '@/ui';

import { isLost, LostModelNotice } from './LostModelNotice';

/** How long a restore that worked stays up, and how often a pending or retrying one is read again. */
const RESTORED_NOTICE_MS = 6000;
const RECHECK_MS = 5000;
const RECHECKS = 24;
/** Warnings the person dismissed this launch; a re-read of the same failure must not bring one back. */
const dismissedThisLaunch = new Set<string>();

/** What the PC said (`holdOk` keeps the success notice up, for the dev gallery's scene). about putting the saved model back: news for a moment when it worked, a way to pick another when it did not. */
export function ModelRestoreNotice({
    onPick = () => openSettings('model'),
    holdOk = false,
    then,
}: {
    onPick?: () => void;
    holdOk?: boolean;
    /** What follows, told whether this notice is up. */
    then?: (shown: boolean) => ReactNode;
}) {
    const t = useT();
    const active = useActiveModel();
    const restore = active.data?.restore;
    const lost = isLost(active.data) ? active.data : null;
    const menu = useRunModeSheet();
    const [dismissed, setDismissed] = useState<string | null>(null);
    const [rechecks, setRechecks] = useState(0);
    const ok = !lost && restore?.status === 'restored';
    // A lost model says more than a failed restore, and shows with nothing to restore.
    const message = lost ? lost.lost.message : restore && restore.status !== 'none' ? restore.message : null;
    const name = active.data?.display_name ?? active.data?.label;
    // The PC's own words stay off our sentence: only why, when it sends that apart, else its whole line.
    const failed = restore?.status === 'failed';
    const sentence = failed ? t('mobileApp.model.restoreFailed') : ok && name ? t('mobileApp.model.restored', { name: keepTogether(name) }) : message;
    const why = failed && restore?.reason_code !== 'config_error' ? restore?.reason : undefined;
    // Our own sentence for a code we know; the desktop's reason words are written to sit inside a longer one.
    const reasonKey = `mobileApp.model.restoreReason.${restore?.reason_code}`;
    const worded = why && isMessageKey(reasonKey) ? t(reasonKey) : null;
    const detail = why
        ? worded ? undefined : isolate(why, 'ltr')
        : failed && message ? restoreFailedText(t, { message, reason: restore?.reason, reasonCode: restore?.reason_code }) : undefined;
    const recheck = restore?.status === 'pending' || (restore?.status === 'failed' && !!restore.retry);
    const { refetch } = active;

    useEffect(() => {
        if (!recheck || rechecks >= RECHECKS) return;
        const timer = setTimeout(() => {
            setRechecks((n) => n + 1);
            void refetch();
        }, RECHECK_MS);
        return () => clearTimeout(timer);
    }, [recheck, rechecks, refetch]);

    useEffect(() => {
        if (!ok || !message || holdOk) return;
        const timer = setTimeout(() => setDismissed(message), RESTORED_NOTICE_MS);
        return () => clearTimeout(timer);
    }, [ok, message, holdOk]);

    const dismiss = () => {
        dismissedThisLaunch.add(message ?? '');
        setDismissed(message);
    };
    const show = !!message && dismissed !== message && !dismissedThisLaunch.has(message);
    return (
        <>
        <Presence show={show} kind="height">
            {show && lost ? (
                <LostModelNotice active={lost} onPick={() => menu.setOpen(true)} onDismiss={dismiss} testID="model-restore-notice" />
            ) : show ? (
                <Notice
                    tone={ok ? 'info' : 'warning'}
                    message={sentence ?? message}
                    detail={detail}
                    action={ok ? undefined : { label: t('startup.pickModel'), onPress: () => { dismiss(); onPick(); } }}
                    onDismiss={dismiss}
                    dismissLabel={t('banner.dismiss')}
                    role="status"
                    testID="model-restore-notice"
                >
                    {worded ? (
                        <Text role="caption" tone="muted">
                            {worded}
                        </Text>
                    ) : null}
                </Notice>
            ) : null}
        </Presence>
        {then?.(show)}
        {menu.sheet}
        </>
    );
}
