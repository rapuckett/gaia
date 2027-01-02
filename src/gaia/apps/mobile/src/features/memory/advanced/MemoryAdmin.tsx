// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import type { MessageKey } from '@webui/i18n/registry';

import type { MemorySettings } from '@/api/client.types';
import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { useClearAllMemory, useCountMemories, useReinitializeMemory, useUpdateMemorySettings } from '@/data';
import { offlineEngineAvailable } from '@/features/offline/offlineStore';
import { plainFailureText, useT } from '@/i18n/useT';
import { Badge, Button, Card, Notice, Presence, Row, Sheet, Stack, Switch, Text } from '@/ui';
import { Shield } from '@/ui/icons';

import { DISCOVERY_CONFIRM } from '../discoveryConfirm';
import type { MemoryNotice } from '../useMemoryNotice';
import { SectionTitle } from './SectionTitle';
import { useNeedsPc } from '@/features/states/useNeedsPc';

type Beta = 'memory' | 'mcp' | 'discovery';
type Danger = 'reinit' | 'delete';
/** What the confirm sheet asks; kept while it closes. `changed`: the PC's total moved, so this is a second ask. */
type Ask = { kind: 'reinit' } | { kind: 'delete'; count: number; changed: boolean };

/** The new total when the PC refused a delete because it no longer matches `confirmed`. */
function changedTotal(error: unknown, confirmed: number): number | null {
    if (!(error instanceof GaiaApiError) || error.status !== 409 || error.body?.status !== 'memory_count_changed') return null;
    const count = error.body.current_count;
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count !== confirmed ? count : null;
}

const BETA: Record<Beta, { title: MessageKey; description: MessageKey; bullets: MessageKey[]; confirm: MessageKey; setting: keyof MemorySettings }> = {
    memory: {
        title: 'mem.beta.memory.title',
        description: 'mem.beta.memory.desc',
        bullets: ['mobileApp.mem.beta.memory.local', 'mem.beta.memory.lost', 'mem.beta.memory.disable'],
        confirm: 'mem.beta.memory.confirm',
        setting: 'memory_enabled',
    },
    mcp: {
        title: 'mem.beta.mcp.title',
        description: 'mem.beta.mcp.desc',
        bullets: ['mem.beta.mcp.read', 'mem.beta.mcp.restart', 'mem.beta.mcp.debug'],
        confirm: 'mem.beta.mcp.confirm',
        setting: 'mcp_memory_enabled',
    },
    discovery: {
        ...DISCOVERY_CONFIRM,
        confirm: 'mem.beta.discovery.confirm',
        setting: 'system_discovery_consent',
    },
};

const DANGER: Record<Danger, { title: MessageKey; description: MessageKey; button: MessageKey; confirm: MessageKey }> = {
    reinit: { title: 'mem.settings.reinit', description: 'mem.settings.reinitDesc', button: 'mem.settings.reinitButton', confirm: 'mem.settings.reinitConfirm' },
    delete: { title: 'mem.settings.deleteAll', description: 'mem.settings.deleteAllDesc', button: 'mem.settings.deleteButton', confirm: 'mem.settings.deleteConfirm' },
};

/** The Advanced tab's Settings: the three switches (each ON asks first), then the two wipes, each behind a confirm sheet. */
export function MemoryAdmin({ settings, notify }: { settings: MemorySettings; notify: (notice: MemoryNotice) => void }) {
    const pc = useNeedsPc();
    const t = useT();
    const update = useUpdateMemorySettings();
    const clear = useClearAllMemory();
    const reinit = useReinitializeMemory();
    const count = useCountMemories();
    const [beta, setBeta] = useState<Beta | null>(null);
    const [ask, setAsk] = useState<Ask>({ kind: 'reinit' });
    const [asking, setAsking] = useState(false);
    // Turning consent on is a PUT of the settings; the PC lets an allowed device do it and answers 403 to the rest.
    const scanRefused = useDeviceRefused('PUT', ENDPOINTS.memorySettings);
    const [notAllowed, setNotAllowed] = useState(false);
    const scanRefusedHere = scanRefused || notAllowed;
    const reinitRefused = useDeviceRefused('POST', ENDPOINTS.memoryReinitialize);
    const busy = update.isPending || clear.isPending || reinit.isPending || count.isPending;

    const fail = (key: MessageKey, error: unknown) => notify({ tone: 'danger', text: plainFailureText(t, key, {}, error) });

    const turnOff = (kind: Beta) => update.mutate({ [BETA[kind].setting]: false }, { onError: (e) => fail('mem.toast.settingFailed', e) });

    const turnOn = async (kind: Beta) => {
        try {
            const updated = await update.mutateAsync({ [BETA[kind].setting]: true });
            if (kind === 'memory') notify({ tone: 'info', text: t('mem.toast.memoryEnabled') });
            else if (kind === 'mcp') notify({ tone: 'info', text: t('mem.toast.mcpEnabled') });
            else if (updated.system_context_error) notify({ tone: 'danger', text: t('mem.toast.discoveryScanFailed', { error: updated.system_context_error }) });
            else notify({ tone: 'info', text: t('mem.toast.discoveryEnabled', { n: updated.system_context_refresh?.stored ?? 0 }) });
        } catch (error) {
            if (kind === 'discovery' && error instanceof GaiaApiError && error.status === 403) {
                setNotAllowed(true);
                notify({ tone: 'info', text: t('mobileApp.settings.pcOnly') });
            } else fail('mem.toast.settingFailed', error);
        } finally {
            setBeta(null);
        }
    };

    const askFor = async (kind: Danger) => {
        if (kind === 'reinit') {
            setAsk({ kind });
            setAsking(true);
            return;
        }
        try {
            setAsk({ kind, count: await count.mutateAsync(), changed: false });
            setAsking(true);
        } catch (error) {
            fail('mem.toast.clearFailed', error);
        }
    };

    const wipe = async () => {
        const { kind } = ask;
        try {
            if (ask.kind === 'reinit') {
                const result = await reinit.mutateAsync();
                notify(
                    result.system_context.error
                        ? { tone: 'danger', text: t('mem.toast.server', { message: result.system_context.error }) }
                        : { tone: 'info', text: t('mem.toast.reinitialized', { cleared: result.cleared.knowledge, stored: result.system_context.stored }) },
                );
            } else {
                const result = await clear.mutateAsync(ask.count);
                notify({ tone: 'info', text: t('mem.toast.cleared', { knowledge: result.knowledge, conversations: result.conversations }) });
            }
            setAsking(false);
        } catch (error) {
            const total = ask.kind === 'delete' ? changedTotal(error, ask.count) : null;
            // Nothing was deleted: the sheet stays up with the new total, for a fresh yes.
            if (total !== null) return setAsk({ kind: 'delete', count: total, changed: true });
            fail(kind === 'reinit' ? 'mem.toast.reinitFailed' : 'mem.toast.clearFailed', error);
            setAsking(false);
        }
    };

    // Only builds with the on-phone engine (TestFlight) call memory a beta; the store build never does.
    const showBeta = offlineEngineAvailable();
    const toggle = (kind: Beta, on: boolean) => (on ? turnOff(kind) : setBeta(kind));
    const betaConfig = beta ? BETA[beta] : null;
    const history = ask.kind === 'delete' && ask.count === 0;
    const askTitle = ask.kind === 'reinit' ? t(DANGER.reinit.title) : history ? t('mem.settings.deleteHistory') : t.plural('mem.settings.deleteAsk', ask.count);
    const askConfirm: MessageKey = history ? 'mem.settings.deleteHistoryConfirm' : DANGER[ask.kind].confirm;

    return (
        <Stack gap="md" testID="memory-admin">
            <Row gap="sm" wrap>
                <SectionTitle icon={Shield} title={t('mem.settings.title')} />
                {showBeta ? <Badge label={t.bare('mem.beta')} accessibilityLabel={t('mem.beta')} tone="warning" /> : null}
            </Row>
            <Card>
                <Stack gap="md">
                    <Switch locked={pc}
                        label={t('mem.settings.memory')}
                        description={t('mem.settings.memoryDesc')}
                        value={settings.memory_enabled}
                        onValueChange={() => toggle('memory', settings.memory_enabled)}
                        disabled={busy}
                        testID="memory-switch-memory"
                    />
                    <Switch locked={pc}
                        label={t('mem.settings.mcp')}
                        description={t('mem.settings.mcpDesc')}
                        value={settings.mcp_memory_enabled}
                        onValueChange={() => toggle('mcp', settings.mcp_memory_enabled)}
                        disabled={busy}
                        testID="memory-switch-mcp"
                    />
                    <Switch locked={pc}
                        label={t('mem.settings.discovery')}
                        description={t('mem.settings.discoveryDesc')}
                        value={settings.system_discovery_consent}
                        onValueChange={() => toggle('discovery', settings.system_discovery_consent)}
                        disabled={busy || (scanRefusedHere && !settings.system_discovery_consent)}
                        testID="memory-switch-discovery"
                    />
                    {scanRefusedHere && !settings.system_discovery_consent ? (
                        <Text role="caption" tone="muted" testID="memory-discovery-pc-only">{t('mobileApp.mem.admin.pcOnly')}</Text>
                    ) : null}
                </Stack>
            </Card>
            {(['reinit', 'delete'] as const).map((kind) => (
                <Card key={kind}>
                    <Stack gap="md">
                        <Text role="ui" weight="semibold" accessibilityRole="header">{t(DANGER[kind].title)}</Text>
                        <Text role="label" tone="muted">{t(DANGER[kind].description)}</Text>
                        {kind === 'reinit' && reinitRefused ? (
                            <Text role="caption" tone="muted" testID="memory-reinit-pc-only">{t('mobileApp.mem.admin.pcOnly')}</Text>
                        ) : null}
                        <Button locked={pc}
                            variant="danger"
                            full
                            label={t(DANGER[kind].button)}
                            busy={kind === 'delete' && count.isPending}
                            disabled={busy || (kind === 'reinit' && reinitRefused)}
                            onPress={() => void askFor(kind)}
                            testID={`memory-${kind}`}
                        />
                    </Stack>
                </Card>
            ))}

            <Sheet
                open={beta !== null}
                onClose={() => setBeta(null)}
                title={t(betaConfig?.title ?? 'mem.beta.memory.title')}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc}
                            variant="primary"
                            full
                            label={t(betaConfig?.confirm ?? 'mem.beta.memory.confirm')}
                            busy={update.isPending}
                            onPress={() => beta && void turnOn(beta)}
                            testID="memory-beta-confirm"
                        />
                        <Button variant="secondary" full label={t('mem.cancel')} onPress={() => setBeta(null)} />
                    </Stack>
                }
            >
                <Stack gap="sm">
                    {showBeta ? <Row><Badge label={t.bare('mem.beta')} accessibilityLabel={t('mem.beta')} tone="warning" /></Row> : null}
                    <Text role="body">{t(betaConfig?.description ?? 'mem.beta.memory.desc')}</Text>
                    {betaConfig?.bullets.map((key) => (
                        <Text key={key} role="body" tone="secondary">{`• ${t(key)}`}</Text>
                    ))}
                </Stack>
            </Sheet>

            <Sheet
                open={asking}
                onClose={() => setAsking(false)}
                title={askTitle}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc}
                            variant="danger"
                            full
                            label={t(askConfirm)}
                            busy={clear.isPending || reinit.isPending}
                            onPress={() => void wipe()}
                            testID="memory-wipe-confirm"
                        />
                        <Button variant="secondary" full label={t('mem.cancel')} onPress={() => setAsking(false)} />
                    </Stack>
                }
            >
                <Stack gap="sm">
                    <Presence show={ask.kind === 'delete' && ask.changed} kind="height">
                        <Notice tone="warning" message={t('mem.settings.deleteChanged')} />
                    </Presence>
                    <Text role="body">{t(DANGER[ask.kind].description)}</Text>
                </Stack>
            </Sheet>
        </Stack>
    );
}
