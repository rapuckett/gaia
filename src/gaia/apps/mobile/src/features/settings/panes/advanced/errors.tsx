// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isServerDown } from '@webui/utils/serverDown';

import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { DemoRefusal } from '@/features/demo/refusal';
import { describeError, technicalDetail, useT } from '@/i18n/useT';
import { Button, Disclosure, Ltr, Notice, Sheet, Stack, Text } from '@/ui';
import { isolate } from '@webui/i18n/registry';
import { tEn } from '@webui/i18n/translator';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** A raw error or log line, one tap away and kept left to right. */
export function RawDetails({ text }: { text: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Disclosure title={t('settings.errors.details')} open={open} onToggle={() => setOpen((v) => !v)}>
            <Text role="caption" tone="muted" selectable><Ltr>{text}</Ltr></Text>
        </Disclosure>
    );
}

/** An action's failure in plain words; a refusal from the PC says to do it there, and the raw text stays behind Details. */
export function ActionError({ error, title }: { error: unknown; title?: string }) {
    const t = useT();
    if (error instanceof GaiaApiError && error.status === 403) {
        return <Notice tone="info" message={t('mobileApp.settings.pcOnly')} testID="advanced-pc-only" />;
    }
    if (error instanceof DemoRefusal) return <Notice tone="info" message={describeError(error, t)} testID="advanced-needs-pc" />;
    const raw = describeError(error, tEn);
    return (
        <Stack gap="sm">
            <Notice tone="danger" title={title} message={isServerDown(raw) ? t('settings.errors.serverDown') : t('mobileApp.settings.modelActionFailed')} />
            {/* A request nothing answered has only its address to add. */}
            {error instanceof GaiaNetworkError ? null : <RawDetails text={technicalDetail(error)} />}
        </Stack>
    );
}

/**
 * A failed switch to your own server. The PC answers a phone one generic message for every failed check of the
 * server, so the sentence is ours and no probe detail shows; a second try within 10 s is refused (429).
 */
export function SwitchError({ error }: { error: unknown }) {
    const t = useT();
    if (error instanceof GaiaApiError && error.status === 429) {
        return <Notice tone="warning" message={t('mobileApp.approveOnPc.tooSoon')} testID="advanced-server-too-soon" />;
    }
    if (error instanceof GaiaApiError && error.status === 422 && error.body?.code === 'server_needs_key') {
        return <Notice tone="danger" title={t('settings.server.needsKey')} message={t('mobileApp.settings.serverNeedsKeyBody')} testID="advanced-server-needs-key" />;
    }
    if (error instanceof GaiaApiError && error.status === 422) {
        return <Notice tone="danger" title={t('settings.server.notSwitched')} message={t('mobileApp.settings.serverProbeFailed')} testID="advanced-server-probe-failed" />;
    }
    return <ActionError error={error} title={t('settings.server.notSwitched')} />;
}

/** Asks before a load that competes with chats that are answering; "Load anyway" sends it forced. */
export function LoadAnywaySheet({ open, name, onClose, onConfirm }: { open: boolean; name: string; onClose: () => void; onConfirm: () => void }) {
    const pc = useNeedsPc();
    const t = useT();
    return (
        <Sheet
            open={open}
            onClose={onClose}
            title={t('settings.advanced.load')}
            footer={
                <Stack gap="sm">
                    <Button locked={pc} label={t('mobileApp.settings.loadAnywayButton')} variant="danger" full onPress={onConfirm} />
                    <Button label={t('settings.key.cancel')} variant="secondary" full onPress={onClose} />
                </Stack>
            }
        >
            <Text role="body">{t('mobileApp.settings.loadAnyway', { name: isolate(name, 'ltr') })}</Text>
        </Sheet>
    );
}
