// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';

import type { MessageKey } from '@webui/i18n/registry';
import { isolate } from '@webui/i18n/registry';
import { shortModelName } from '@webui/utils/modelList.core';
import type { Settings } from '@webui/types';

import { useAgentLineup, useAgentLineupFailed, useMcpStatus, useSettings, useUpdateSettings } from '@/data';
import { DiagnosticsCard } from '@/features/diagnostics/DiagnosticsCard';
import { OfflineEngineCard, OfflineEvalRow, offlineEngineAvailable } from '@/features/offline';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { describeError, useT } from '@/i18n/useT';
import { Badge, Card, Ltr, Notice, Row, Stack, Switch, Text, SmallButton, Sheet, Presence, Swap } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { openSettings } from '../openSettings';
import { SettingsAnchor } from '../targets';
import { ActionError, RawDetails } from './advanced/errors';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Settings > Developer: developer mode, fixes and tool set are the PC's to change; Dynamic tools and MCP servers live here too. */
export default function Developer() {
    const t = useT();
    const settings = useSettings();
    const data = settings.data;
    const loadError = useReadError(settings.error);
    return (
        <SettingsAnchor name="pane">
            <Stack gap="lg" paddingX="lg" paddingY="md">
                {data ? (
                    <>
                        <Notice tone="info" message={t('mobileApp.settings.developer.pcOnly')} testID="developer-pc-only-note" />
                        <ModeCard settings={data} />
                        <CoderCard settings={data} />
                    </>
                ) : !loadError ? (
                    <PcLoading label={t('settings.loading')} />
                ) : isPcRefusal(loadError) ? (
                    <PcOnlyNotice testID="developer-pc-only" />
                ) : (
                    <Stack gap="sm">
                        <Notice
                            tone="warning"
                            message={t('settings.developer.loadFailed', { reason: describeError(loadError, t) })}
                            action={{ label: t('settings.key.checkAgain'), onPress: () => void settings.refetch() }}
                            testID="developer-load-failed"
                        />
                    </Stack>
                )}
                <DynamicToolsCard />
                <McpCard />
                <DiagnosticsCard />
                {offlineEngineAvailable() ? (
                    <>
                        <OfflineEngineCard />
                        <OfflineEvalRow />
                    </>
                ) : null}
            </Stack>
        </SettingsAnchor>
    );
}

/** The line saying an environment variable holds the value, shown under the row it locks. */
function LockLine({ locked, lockedKey }: { locked: boolean; lockedKey: MessageKey }) {
    const t = useT();
    return locked ? <Text role="caption" tone="muted">{t(lockedKey)}</Text> : null;
}

const BLOCKED_TEXT = {
    two: 'mobileApp.settings.developer.needsFull',
    one: 'settings.developer.blockedHarness',
    unknown: 'mobileApp.settings.developer.blockedUnknown',
} as const satisfies Record<string, MessageKey>;

function ModeCard({ settings }: { settings: Settings }) {
    const t = useT();
    const [aboutOpen, setAboutOpen] = useState(false);
    const on = settings.developer_mode;
    const blockedBy = settings.developer_mode_blocked_by;
    const lineup = useAgentLineup(on && blockedBy === 'harness');
    const lineupFailed = useAgentLineupFailed();
    // Which agents the PC has decides the reason. Without its list, gaiacpp may be the one agent or an older PC's second.
    const reason = lineup !== 'unknown' ? lineup : !lineupFailed ? null : settings.flagship_agent === 'gaiacpp' ? 'unknown' : 'one';
    const chatModel = settings.developer_mode_chat_model;
    return (
        <Card padding="lg" testID="developer-mode">
            <Stack gap="md">
                <Switch
                    value={on}
                    label={t('settings.developer.modeTitle')}
                    description={t('settings.developer.modeHint')}
                    descriptionBelow
                    disabled={!settings.developer_mode_locked}
                    locked={settings.developer_mode_locked ? { reason: t('settings.developer.locked') } : undefined}
                    dimSwitchOnly
                    accessibilityHint={t('mobileApp.settings.developer.pcOnly')}
                    onValueChange={() => undefined}
                    testID="developer-mode-switch"
                />
                <Row>
                    <SmallButton label={t('settings.developer.modeAbout')} onPress={() => setAboutOpen(true)} testID="developer-about" />
                </Row>
                {on && !blockedBy ? <Text role="caption" tone="success" testID="developer-running">{t('settings.developer.running')}</Text> : null}
                {on && blockedBy === 'model' ? (
                    <Presence show kind="height">
                        <Notice
                            tone="warning"
                            message={
                                chatModel
                                    ? t('settings.developer.blockedModel', { model: isolate(shortModelName(chatModel), 'ltr') })
                                    : t('settings.developer.blockedNoModel')
                            }
                            action={{ label: t('settings.developer.chooseModel'), onPress: () => openSettings('model', undefined, 'developer') }}
                            testID="developer-blocked-model"
                        />
                    </Presence>
                ) : null}
                {on && blockedBy === 'harness' && reason ? (
                    <Presence show kind="height">
                        <Swap keyed={reason}>
                            <Notice
                                tone="warning"
                                message={t(BLOCKED_TEXT[reason])}
                                action={reason === 'two' ? { label: t('settings.developer.chooseAgent'), onPress: () => openSettings('model', undefined, 'developer') } : undefined}
                                testID="developer-blocked-harness"
                            />
                        </Swap>
                    </Presence>
                ) : null}
                {settings.developer_settings_error ? <Text role="caption" tone="danger"><Ltr>{settings.developer_settings_error}</Ltr></Text> : null}
                <LockLine locked={settings.developer_mode_locked} lockedKey="settings.developer.locked" />
            </Stack>
            <Sheet open={aboutOpen} onClose={() => setAboutOpen(false)} title={t('settings.developer.aboutTitle')}>
                <Stack gap="md">
                    <Text role="body">{t('settings.developer.aboutWork')}</Text>
                    <Text role="body">{t('settings.developer.aboutConsent')}</Text>
                    <Text role="body">{t('settings.developer.aboutModel')}</Text>
                    <Text role="body">{t('settings.developer.aboutCost')}</Text>
                </Stack>
            </Sheet>
        </Card>
    );
}

function ValueRow({ label, children }: { label: string; children: ReactNode }) {
    // At large text the value goes under its label instead of over it.
    const side = useLargeText() ? 'start' : 'end';
    return (
        <Row gap="md" align="start" stack>
            <Text role="label">{label}</Text>
            <Stack flex={1} align={side}>
                <Text role="label" weight="semibold" align={side}>{children}</Text>
            </Stack>
        </Row>
    );
}

function CoderCard({ settings }: { settings: Settings }) {
    const t = useT();
    const claude = settings.developer_coder === 'claude-code';
    const hint = !settings.developer_coder_claude_code_installed
        ? t(claude ? 'settings.developer.coderClaudeGone' : 'settings.developer.coderClaudeMissing')
        : claude
          ? t('settings.developer.coderClaudeNote')
          : t('settings.developer.coderHint');
    // Unset, the PC picks its recommended model.
    const model = settings.developer_coder_model || settings.developer_mode_recommended_model || settings.developer_coder_models[0] || '';
    return (
        <Card padding="lg" testID="developer-coder">
            <Stack gap="md">
                <ValueRow label={t('settings.developer.coderTitle')}>
                    {claude ? t.bare('settings.developer.coderClaudeCode') : t.bare('settings.developer.coderGaia')}
                </ValueRow>
                <Text role="caption" tone="muted">{hint}</Text>
                {!claude && model ? (
                    <Stack gap="xs">
                        <Text role="label">{t('settings.developer.coderModel')}</Text>
                        <Text role="label" weight="semibold" mono dir="ltr" align="ltr" testID="developer-coder-model">{shortModelName(model)}</Text>
                        <Text role="caption" tone="muted">{t('settings.developer.coderModelHint')}</Text>
                    </Stack>
                ) : null}
            </Stack>
        </Card>
    );
}

function DynamicToolsCard() {
    const pc = useNeedsPc();
    const t = useT();
    const settings = useSettings();
    const update = useUpdateSettings();
    const data = settings.data;
    const locked = data?.dynamic_tools_locked ?? false;
    // The flip shows at once; a failure puts the saved value back.
    const on = update.isPending && update.variables?.dynamic_tools !== undefined ? update.variables.dynamic_tools : (data?.dynamic_tools ?? false);
    return (
        <Card padding="lg" testID="developer-dynamic">
            <Stack gap="sm">
                <Switch
                    value={on}
                    label={t('settings.advanced.dynamicTitle')}
                    description={t('settings.advanced.dynamicDesc')}
                    descriptionBelow
                    disabled={!data || update.isPending}
                    locked={locked ? { reason: t('settings.advanced.dynamicLocked') } : pc}
                    onValueChange={(next) => update.mutate({ dynamic_tools: next })}
                    testID="developer-dynamic-switch"
                />
                {locked ? <Text role="caption" tone="muted">{t('settings.advanced.dynamicLocked')}</Text> : null}
                {update.isError ? <ActionError error={update.error} title={t('settings.advanced.saveFailed')} /> : null}
            </Stack>
        </Card>
    );
}

function McpCard() {
    const t = useT();
    const status = useMcpStatus();
    const servers = status.data?.servers ?? [];
    if (servers.length === 0) return null;
    return (
        <Card padding="lg" testID="developer-mcp">
            <Stack gap="md">
                <Row gap="md">
                    <Stack flex={1}>
                        <Text role="title" accessibilityRole="header">{t('settings.advanced.mcp')}</Text>
                    </Stack>
                    <Badge shape="pill" label={String(servers.length)} />
                </Row>
                {servers.map((s) => (
                    <Stack key={s.name} gap="xs">
                        <Row gap="md">
                            <Stack flex={1}>
                                <Text role="label" tone="secondary"><Ltr>{s.name}</Ltr></Text>
                            </Stack>
                            <Text role="label" weight="medium" tone={s.connected ? 'success' : 'warning'}>
                                {s.connected ? t.plural('settings.advanced.tools', s.tool_count, { n: isolate(String(s.tool_count), 'ltr') }) : t.bare('settings.custom.failed')}
                            </Text>
                        </Row>
                        {!s.connected && s.error ? <RawDetails text={s.error} /> : null}
                    </Stack>
                ))}
            </Stack>
        </Card>
    );
}
