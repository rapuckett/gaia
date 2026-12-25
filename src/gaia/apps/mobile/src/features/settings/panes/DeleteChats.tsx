// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useDeleteAllChats, useSessions } from '@/data';
import { describeDetail, describeHttpFailure, ltr, useT, type Translate } from '@/i18n/useT';
import { useAnnounce } from '@/platform/useAnnounce';
import { Button, Card, Notice, Sheet, Stack, Text, Presence } from '@/ui';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const DETAIL_LINES = 5;

/** The chats that failed, as "title: reason" lines with the PC's reason kept left to right, capped with a "+ N more" line. */
export function failedChatsDetail(t: Translate, failed: readonly { title: string; error: unknown }[]): string {
    const lines = failed.slice(0, DETAIL_LINES).map((f) => `${f.title}: ${ltr(describeDetail(f.error, t))}`);
    if (failed.length > DETAIL_LINES) lines.push(t('newChat.docs.hidden', { n: failed.length - DETAIL_LINES }));
    return lines.join('\n');
}

/** Deletes every chat after a confirmation sheet; one failing chat doesn't stop the rest. */
export function DeleteChats() {
    const pc = useNeedsPc();
    const t = useT();
    const sessions = useSessions().data?.sessions ?? [];
    const deleteAll = useDeleteAllChats();
    // The count is read when the sheet opens, so the buttons say what the person agreed to.
    const [asking, setAsking] = useState<number | null>(null);
    const [result, setResult] = useState<{ ok: boolean; text: string; detail?: string } | null>(null);

    useAnnounce(result?.text);

    const confirm = async () => {
        setAsking(null);
        setResult(null);
        try {
            const { failed } = await deleteAll.mutateAsync(sessions.map((s) => ({ id: s.id, title: s.title })));
            setResult(
                failed.length
                    ? { ok: false, text: t('mobileApp.plain.settings.privacy.deleteFailed', { n: failed.length }), detail: failedChatsDetail(t, failed) }
                    : { ok: true, text: t('settings.privacy.deleted') },
            );
        } catch (error) {
            setResult({ ok: false, ...describeHttpFailure(error, t) });
        }
    };

    return (
        <Card>
            <Stack gap="md">
                <Text role="label" weight="medium" accessibilityRole="header">
                    {t('settings.privacy.deleteTitle')}
                </Text>
                <Text role="label" tone="muted">
                    {sessions.length === 0 ? t('settings.privacy.nothingToDelete') : t('settings.privacy.deleteWarning')}
                </Text>
                <Button locked={pc}
                    variant="danger"
                    label={t('settings.privacy.delete')}
                    busy={deleteAll.isPending}
                    disabled={sessions.length === 0}
                    onPress={() => setAsking(sessions.length)}
                    testID="privacy-delete-all"
                />
                {result ? <Presence show kind="height"><Notice tone={result.ok ? 'success' : 'danger'} message={result.text} detail={result.detail} testID="privacy-delete-result" /></Presence> : null}
            </Stack>
            <Sheet
                open={asking !== null}
                onClose={() => setAsking(null)}
                title={t.plural('mobileApp.settings.privacy.deleteAsk', asking ?? 0)}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc} variant="danger" full label={t.plural('mobileApp.settings.privacy.deleteYes', asking ?? 0)} onPress={() => void confirm()} testID="privacy-delete-confirm" />
                        <Button variant="secondary" full label={t('setup.cancel')} onPress={() => setAsking(null)} />
                    </Stack>
                }
            >
                <Stack gap="sm">
                    <Text role="body">{t('settings.privacy.deleteWarning')}</Text>
                    <Text role="body" weight="medium">
                        {t('mobileApp.settings.privacy.deleteFinal')}
                    </Text>
                </Stack>
            </Sheet>
        </Card>
    );
}
