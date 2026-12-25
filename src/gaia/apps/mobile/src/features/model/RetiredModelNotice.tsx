// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import { shortModelName } from '@webui/utils/modelList.core';

import { useActiveModel } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';
import { appStorage } from '@/state/appStorage';
import { pcOf, useConnectionStore } from '@/state/connection';
import { Notice, Presence } from '@/ui';

const SEEN_KEY = 'gaia:retired-model-seen';

/**
 * The PC moved the saved model off one its provider is retiring. Closing this is remembered
 * on this phone, per PC and move; the desktop keeps its own.
 */
export function RetiredModelNotice() {
    const t = useT();
    const restore = useActiveModel().data?.restore;
    const pc = useConnectionStore((s) => pcOf(s.connection));
    const from = restore?.moved_from;
    const to = restore?.moved_to;
    const move = from && to ? `${from}>${to}` : null;
    const key = `${SEEN_KEY}:${pc ?? ''}`;
    // What this phone has closed, once read; nothing shows before that, so a closed one never flashes.
    const [seen, setSeen] = useState<{ key: string; move: string | null } | null>(null);
    useEffect(() => {
        if (!move) return;
        let stale = false;
        appStorage
            .getItem(key)
            .catch((err: unknown) => {
                console.warn('Could not read whether the retired model notice was closed', err);
                return null;
            })
            .then((saved) => {
                if (!stale) setSeen({ key, move: saved });
            });
        return () => {
            stale = true;
        };
    }, [key, move]);
    const show = !!move && seen?.key === key && seen.move !== move;
    const dismiss = () => {
        setSeen({ key, move });
        if (move) appStorage.setItem(key, move).catch((err: unknown) => console.warn('Could not remember that the retired model notice was closed', err));
    };

    // The full ids only where the short names can't tell the two apart.
    const short = !!from && !!to && shortModelName(from) !== shortModelName(to);
    const nameOf = (id: string) => isolate(short ? shortModelName(id) : id, 'ltr');

    return (
        <Presence show={show}>
            {show && from && to ? (
                <Notice
                    tone="info"
                    message={t('model.retired.moved', { from: nameOf(from), to: nameOf(to) })}
                    action={{
                        label: t('model.restore.pick'),
                        onPress: () => {
                            dismiss();
                            openSettings('model');
                        },
                    }}
                    onDismiss={dismiss}
                    dismissLabel={t('banner.dismiss')}
                    testID="retired-model-notice"
                />
            ) : null}
        </Presence>
    );
}
