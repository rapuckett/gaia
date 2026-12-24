// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { useChatRetention, useSetChatRetention } from '@/data';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useWaitsForPc } from '@/state/pcReach';
import { Button, Disclosure, Notice, Sheet, Stack, Switch, Text, TextField, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const MIN_DAYS = 1;
const MAX_DAYS = 3650;
const FIRST_DAYS = '30';

function isWholeInRange(value: string): boolean {
    if (!/^\d+$/.test(value.trim())) return false;
    const n = Number(value);
    return n >= MIN_DAYS && n <= MAX_DAYS;
}

/** When GAIA deletes old chats. A paired phone the PC allows can change it; otherwise it shows the PC's setting only. */
export function PrivacyRetention({ initialOpen = false }: { initialOpen?: boolean }) {
    const pc = useNeedsPc();
    const t = useT();
    const [open, setOpen] = useState(initialOpen);
    const retention = useChatRetention();
    const save = useSetChatRetention();
    const refused = useDeviceRefused('PUT', ENDPOINTS.settingsChatRetention);
    const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null);
    const [daysDraft, setDaysDraft] = useState<string | null>(null);
    const [rejected, setRejected] = useState(false);
    const [result, setResult] = useState<string | null>(null);
    // The days the person is being asked about; set only for a save that can delete chats.
    const [asking, setAsking] = useState<number | null>(null);

    const readError = useReadError(retention.error);
    const away = useWaitsForPc();
    const failure = readError && !isPcRefusal(readError) ? describeHttpFailure(readError, t) : null;
    const saved = retention.data?.days;
    const enabled = enabledDraft ?? (saved !== undefined && saved > 0);
    const daysText = daysDraft ?? (saved !== undefined && saved > 0 ? String(saved) : FIRST_DAYS);
    const daysInvalid = enabled && (!isWholeInRange(daysText) || rejected);
    const wanted = enabled ? Number(daysText) : 0;
    const dirty = saved !== undefined && !daysInvalid && wanted !== saved;
    const writeRefused = isPcRefusal(save.error);

    const send = () => {
        setAsking(null);
        setResult(null);
        save.mutate(wanted, {
            onSuccess: (r) => {
                setEnabledDraft(null);
                setDaysDraft(null);
                if (r.days === 0) setResult(t('settings.retention.savedOff'));
                else if (r.deleted > 0) setResult(t.plural('settings.retention.deleted', r.deleted, { days: r.days }));
                else setResult(t('settings.retention.savedNone', { days: r.days }));
            },
            onError: (error) => {
                if (isPcRefusal(error)) {
                    setEnabledDraft(null);
                    setDaysDraft(null);
                } else setRejected(error instanceof GaiaApiError && error.status === 422);
            },
        });
    };

    const submit = () => {
        if (daysInvalid || saved === undefined) return;
        if (wanted > 0 && (saved === 0 || wanted < saved)) setAsking(wanted);
        else send();
    };

    return (
        <SettingsAnchor name="retention" onTarget={() => setOpen(true)}>
            <Disclosure boxed title={t('settings.privacy.retention')} open={open} onToggle={() => setOpen((o) => !o)} headerTestID="privacy-retention-toggle">
                <Stack gap="md">
                    <Text role="label" tone="muted">
                        {t('settings.retention.hint')}
                    </Text>
                    {isPcRefusal(retention.error) || writeRefused || refused ? (
                        <PcOnlyNotice testID="retention-pc-only" />
                    ) : failure ? (
                        <Presence show kind="height"><Notice tone="danger" message={failure.text} detail={failure.detail} testID="retention-read-error" /></Presence>
                    ) : null}
                    <Presence show={away && saved === undefined} kind="height">
                        <WaitsForPc />
                    </Presence>
                    {saved === undefined ? null : refused ? (
                        <Text role="body" weight="medium" testID="retention-value">
                            {saved > 0 ? `${t('settings.retention.enable')} ${isolate(`${saved} ${t('settings.retention.daysUnit')}`, 'ltr')}` : t('mobileApp.settings.off')}
                        </Text>
                    ) : (
                        <>
                            <Switch locked={pc}
                                label={t('settings.retention.enable')}
                                value={enabled}
                                onValueChange={(on) => {
                                    setEnabledDraft(on);
                                    setRejected(false);
                                    setResult(null);
                                }}
                                testID="retention-enabled"
                            />
                            <TextField locked={pc}
                                label={t('settings.retention.days')}
                                value={daysText}
                                onChangeText={(v) => {
                                    setDaysDraft(v);
                                    setRejected(false);
                                    setResult(null);
                                }}
                                keyboardType="number-pad"
                                trailing={
                                    <Stack paddingX="md">
                                        <Text role="label" tone="muted">
                                            {t('settings.retention.daysUnit')}
                                        </Text>
                                    </Stack>
                                }
                                disabled={!enabled}
                                error={daysInvalid ? t('settings.retention.daysError') : undefined}
                                errorTone="warning"
                                testID="retention-days"
                            />
                            <Text role="label" tone="muted" testID="retention-save-hint">
                                {t('settings.retention.saveHint')}
                            </Text>
                            <Button locked={pc}
                                variant="primary"
                                full
                                label={save.isPending ? t('settings.models.applying') : t('settings.advanced.save')}
                                disabled={!dirty || save.isPending}
                                onPress={submit}
                                testID="retention-save"
                            />
                        </>
                    )}
                    {result ? <Presence show kind="height"><Notice tone="success" message={result} testID="retention-saved" /></Presence> : null}
                    {rejected ? <Presence show kind="height"><Notice tone="danger" message={t('settings.retention.fix')} testID="retention-rejected" /></Presence> : null}
                    {save.error && !rejected && !writeRefused ? <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(save.error, t).text} detail={describeHttpFailure(save.error, t).detail} testID="retention-error" /></Presence> : null}
                </Stack>
            </Disclosure>
            <Sheet
                open={asking !== null}
                onClose={() => setAsking(null)}
                title={t('settings.retention.confirmTitle', { days: isolate(String(asking ?? 0), 'ltr') })}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc} variant="danger" full label={t('settings.retention.confirmYes')} onPress={send} testID="retention-confirm" />
                        <Button variant="secondary" full label={t('settings.privacy.deleteCancel')} onPress={() => setAsking(null)} testID="retention-cancel" />
                    </Stack>
                }
            >
                <Text role="body">{t('settings.retention.confirmBody', { days: isolate(String(asking ?? 0), 'ltr') })}</Text>
            </Sheet>
        </SettingsAnchor>
    );
}
