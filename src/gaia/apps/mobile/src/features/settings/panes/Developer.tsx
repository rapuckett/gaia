// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';

import type { MessageKey } from '@webui/i18n/registry';
import { isolate } from '@webui/i18n/registry';
import { shortModelName } from '@webui/utils/modelList.core';
import type { Settings } from '@webui/types';

import { useMcpStatus, useSettings, useUpdateSettings } from '@/data';
import { technicalDetail, useT } from '@/i18n/useT';
import { Badge, Card, Ltr, Notice, Row, Spinner, Stack, Switch, Text, SmallButton, Sheet } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { openSettings } from '../openSettings';
import { SettingsAnchor } from '../targets';
import { ActionError, RawDetails } from './advanced/errors';

const TIER_LABEL: Record<Settings['feature_tier'], MessageKey> = {
    '': 'settings.developer.tierAuto',
    full: 'settings.developer.tierFull',
    compact: 'settings.developer.tierCompact',
};

/** Settings > Developer: developer mode, fixes and tool set are the PC's to change; Dynamic tools and MCP servers live here too. */
export default function Developer() {
    const t = useT();
    const settings = useSettings();
    const data = settings.data;
    return (
        <SettingsAnchor name="pane">
            <Stack gap="lg" paddingX="lg" paddingY="md">
                {data ? (
                    <>
                        <ModeCard settings={data} />
                        <CoderCard settings={data} />
                        <TierCard settings={data} />
                    </>
                ) : settings.isPending ? (
                    <Spinner />
                ) : isPcRefusal(settings.error) ? (
                    <PcOnlyNotice testID="developer-pc-only" />
                ) : (
                    <Stack gap="sm">
                        <Notice
                            tone="warning"
                            message={t('settings.developer.loadFailed', { reason: technicalDetail(settings.error) })}
                            action={{ label: t('settings.key.checkAgain'), onPress: () => void settings.refetch() }}
                            testID="developer-load-failed"
                        />
                    </Stack>
                )}
                <DynamicToolsCard />
                <McpCard />
            </Stack>
        </SettingsAnchor>
    );
}

/** The PC-only note, or the line saying an environment variable holds the value. */
function LockLine({ locked, lockedKey, testID }: { locked: boolean; lockedKey: MessageKey; testID: string }) {
    const t = useT();
    return locked ? <Text role="caption" tone="muted" testID={testID}>{t(lockedKey)}</Text> : <PcOnlyNotice testID={testID} />;
}

function ModeCard({ settings }: { settings: Settings }) {
    const t = useT();
    const [aboutOpen, setAboutOpen] = useState(false);
    const on = settings.developer_mode;
    const blockedBy = settings.developer_mode_blocked_by;
    const chatModel = settings.developer_mode_chat_model;
    return (
        <Card padding="lg" testID="developer-mode">
            <Stack gap="md">
                <Switch
                    value={on}
                    label={t('settings.developer.modeTitle')}
                    description={t('settings.developer.modeHint')}
                    descriptionBelow
                    disabled
                    onValueChange={() => undefined}
                    testID="developer-mode-switch"
                />
                <Row>
                    <SmallButton label={t('settings.developer.modeAbout')} onPress={() => setAboutOpen(true)} testID="developer-about" />
                </Row>
                {on && !blockedBy ? <Text role="caption" tone="success" testID="developer-running">{t('settings.developer.running')}</Text> : null}
                {on && blockedBy === 'model' ? (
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
                ) : null}
                {on && blockedBy === 'harness' ? (
                    <Notice
                        tone="warning"
                        message={t('settings.developer.blockedHarness')}
                        action={{ label: t('settings.developer.chooseAgent'), onPress: () => openSettings('model', undefined, 'developer') }}
                        testID="developer-blocked-harness"
                    />
                ) : null}
                {settings.developer_settings_error ? <Text role="caption" tone="danger"><Ltr>{settings.developer_settings_error}</Ltr></Text> : null}
                <LockLine locked={settings.developer_mode_locked} lockedKey="settings.developer.locked" testID="developer-mode-note" />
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
    return (
        <Row gap="md" align="start">
            <Text role="label">{label}</Text>
            <Stack flex={1} align="end">
                <Text role="label" weight="semibold" mono align="end">{children}</Text>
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
    return (
        <Card padding="lg" testID="developer-coder">
            <Stack gap="md">
                <ValueRow label={t('settings.developer.coderTitle')}>
                    {claude ? t.bare('settings.developer.coderClaudeCode') : t.bare('settings.developer.coderGaia')}
                </ValueRow>
                <Text role="caption" tone="muted">{hint}</Text>
                {!claude ? (
                    <>
                        <ValueRow label={t('settings.developer.coderModel')}>
                            {settings.developer_coder_model ? <Ltr>{shortModelName(settings.developer_coder_model)}</Ltr> : null}
                        </ValueRow>
                        <Text role="caption" tone="muted">{t('settings.developer.coderModelHint')}</Text>
                    </>
                ) : null}
                <PcOnlyNotice testID="developer-coder-note" />
            </Stack>
        </Card>
    );
}

function TierCard({ settings }: { settings: Settings }) {
    const t = useT();
    const on = settings.developer_mode;
    return (
        <Card padding="lg" testID="developer-tier">
            <Stack gap="md">
                <ValueRow label={t('settings.developer.tierTitle')}>{t.bare(TIER_LABEL[settings.feature_tier])}</ValueRow>
                <Text role="caption" tone="muted">{t(on ? 'settings.developer.tierHint' : 'settings.developer.tierNeedsMode')}</Text>
                {on && settings.feature_tier === 'full' ? (
                    <Text role="caption" tone="warning">{t('settings.developer.tierFullWarning')}</Text>
                ) : null}
                <LockLine locked={settings.feature_tier_locked} lockedKey="settings.developer.tierLocked" testID="developer-tier-note" />
            </Stack>
        </Card>
    );
}

function DynamicToolsCard() {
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
                    disabled={!data || update.isPending || locked}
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
