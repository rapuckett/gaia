// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import type { Translate } from '@webui/i18n/translator';

import type { Settings } from '@/api/client.types';
import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { useActiveModel, useLocalModels, useSessions, useSetNetworkPolicy, useSettings, useSystemStatus } from '@/data';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { openLinkFromPress } from '@/platform/openLink';
import { useWaitsForPc } from '@/state/pcReach';
import { Card, Disclosure, Icon, IconButton, ListRow, Ltr, Notice, Row, Stack, Switch, Text, Presence } from '@/ui';
import { Archive, Check, Copy, ExternalLink } from '@/ui/icons';

import { PRIVACY_POLICY_URL } from '@/features/about/privacyPolicy';
import { AllowedProviders } from '@/features/cloud-consent';
import { SaveReportAction } from '@/features/logs/SaveReportAction';
import { useInDemo } from '@/state/demo';
import { groupOfSection } from '../groups';
import { PcOnlyNotice } from '../PcOnlyNotice';
import { modelLabel } from './model/modelText';
import { SettingsAnchor } from '../targets';
import { DeleteChats } from './DeleteChats';
import { PrivacyRetention } from './PrivacyRetention';
import { PrivacyUndo } from './PrivacyUndo';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { joinLines } from '@/ui/text/catalogForms';

type PolicyNotices = NonNullable<Settings['policy_notices']>;

/** The sentence the PC's policy notices add up to, and the raw urls and reasons they carry, kept for Details. */
export function policyText(t: Translate, notices: PolicyNotices, on: boolean, nameOf: (id: string) => string = (id) => modelLabel({ id })): { text: string; details: string[] } {
    if (!notices.length) return { text: t(on ? 'settings.privacy.localOnlyOn' : 'settings.privacy.localOnlyOff'), details: [] };
    const details = notices.flatMap((n) => [n.url, n.reason].filter((x): x is string => !!x));
    const serverDown = (n: PolicyNotices[number]) => n.code === 'saved_models_not_checked' && n.cause === 'model_server_down';
    // The per-model sentence already says the server isn't answering.
    const namedModels = notices.some((n) => serverDown(n) && n.models?.length);
    const sentences = notices.flatMap((notice) => {
        if (notice.code === 'users_server_keeps_keys') return [t('mobileApp.settings.privacy.usersServerKeepsKeys')];
        if (notice.code === 'runtime_keys_not_dropped') return [t('mobileApp.settings.privacy.runtimeKeysNotDropped')];
        if (serverDown(notice) && notice.models?.length) {
            return [t.plural('settings.privacy.savedModelNotCheckedServerDown', notice.models.length, { models: notice.models.map((m) => isolate(nameOf(m), 'ltr')).join(', ') })];
        }
        if (serverDown(notice)) return namedModels ? [] : [t('settings.privacy.modelsNotCheckedServerDown')];
        if (notice.code === 'saved_models_not_checked') return [t.compose((say) => say('mobileApp.settings.privacy.savedModelsNotChecked', { path: `${say(groupOfSection('model').label)} › ${say('settings.section.model')}` }))];
        return [t('settings.privacy.policyNoticeUnknown')];
    });
    const text = joinLines([t('settings.privacy.localOnlyIsOn'), ...sentences], ' ');
    return { text, details };
}

function LocalOnly() {
    const pc = useNeedsPc();
    const t = useT();
    const settings = useSettings();
    const set = useSetNetworkPolicy();
    const localModels = useLocalModels(true);
    const nameOf = (id: string) => modelLabel({ id, display_name: localModels.data?.models.find((m) => m.id === id)?.display_name });
    const [result, setResult] = useState<{ tone: 'success' | 'warning'; text: string; details: string[] } | null>(null);
    const [detailsOpen, setDetailsOpen] = useState(false);
    // Local only is a PUT of the settings; the PC lets an allowed device make it and answers 403 to the rest.
    const pinned = useDeviceRefused('PUT', ENDPOINTS.settings);
    const readError = useReadError(settings.error);
    const error = set.error ?? readError;
    const away = useWaitsForPc();
    const refused = error instanceof GaiaApiError && error.status === 403;
    const on = set.isPending ? set.variables === 'local_ai_only' : settings.data?.network_policy === 'local_ai_only';

    const toggle = (next: boolean) => {
        if (pinned) return;
        setResult(null);
        set.mutate(next ? 'local_ai_only' : 'cloud_allowed', {
            onSuccess: (saved) => {
                const notices = saved.policy_notices ?? [];
                setDetailsOpen(false);
                setResult({
                    tone: notices.some((n) => n.severity === 'warning') ? 'warning' : 'success',
                    ...policyText(t, notices, saved.network_policy === 'local_ai_only', nameOf),
                });
            },
        });
    };

    return (
        <SettingsAnchor name="local-only">
            <Card>
                <Stack gap="sm">
                    {pinned ? (
                        <>
                            <Row gap="sm" justify="between">
                                <Stack gap="xs" flex={1}>
                                    <Text role="label" weight="medium" accessibilityRole="header">
                                        {t('settings.privacy.localOnlyTitle')}
                                    </Text>
                                    <Text role="caption" tone="secondary">
                                        {t('mobileApp.settings.privacy.localOnlyHint')}
                                    </Text>
                                </Stack>
                                <Text role="label" weight="medium" testID="privacy-local-only-state">
                                    {t(on ? 'mobileApp.settings.on' : 'mobileApp.settings.off')}
                                </Text>
                            </Row>
                            <PcOnlyNotice testID="privacy-pc-only" />
                        </>
                    ) : (
                        <Switch locked={pc}
                            label={t('settings.privacy.localOnlyTitle')}
                            description={t('mobileApp.settings.privacy.localOnlyHint')}
                            descriptionBelow
                            value={!!on}
                            disabled={!settings.data || set.isPending}
                            onValueChange={toggle}
                            testID="privacy-local-only"
                        />
                    )}
                    <Presence show={away && !settings.data} kind="height">
                        <WaitsForPc />
                    </Presence>
                    {refused ? (
                        <Presence show kind="height"><Notice tone="info" message={t('mobileApp.settings.pcOnly')} testID="privacy-pc-only" /></Presence>
                    ) : error ? (
                        <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(error, t).text} detail={describeHttpFailure(error, t).detail} testID="privacy-policy-error" /></Presence>
                    ) : result ? (
                        <Stack gap="sm">
                            <Notice tone={result.tone} message={result.text} testID="privacy-policy-result" />
                            {result.details.length ? (
                                <Disclosure title={t('mobileApp.settings.privacy.details')} open={detailsOpen} onToggle={() => setDetailsOpen((o) => !o)}>
                                    <Stack gap="xs">
                                        {result.details.map((d) => (
                                            <Ltr key={d}>{d}</Ltr>
                                        ))}
                                    </Stack>
                                </Disclosure>
                            ) : null}
                        </Stack>
                    ) : null}
                </Stack>
            </Card>
        </SettingsAnchor>
    );
}

/** Where answers are generated: the cloud pick counts at once, else the newest chat's place, else the pick's own. */
function useAnswersFrom(): { state: 'remote'; name: string } | { state: 'local' | 'unknown' } {
    const t = useT();
    const active = useActiveModel().data;
    const chat = useSessions().data?.sessions[0];
    if (active?.remote) return { state: 'remote', name: active.provider_name || t.bare('mobileApp.settings.privacy.cloudProvider') };
    const remote = chat ? chat.inference_remote : active?.inference_remote;
    if (remote === true) return { state: 'remote', name: chat?.inference_provider_name || t.bare('mobileApp.settings.privacy.cloudProvider') };
    return { state: remote === false ? 'local' : 'unknown' };
}

function DataFolder({ path }: { path: string }) {
    const t = useT();
    const [copied, setCopied] = useState<'done' | 'failed' | null>(null);
    const fade = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (fade.current) clearTimeout(fade.current); }, []);

    const copy = () => {
        const settle = (outcome: 'done' | 'failed') => {
            setCopied(outcome);
            if (fade.current) clearTimeout(fade.current);
            fade.current = setTimeout(() => setCopied(null), 2000);
        };
        Clipboard.setStringAsync(path).then(() => settle('done'), () => settle('failed'));
    };

    return (
        <Stack gap="xs">
            <Row gap="sm" stack>
                <Text role="label" tone="secondary">
                    {t('settings.privacy.dataFolder')}
                </Text>
                <Row gap="xs" justify="end" flex={1}>
                    <Ltr chip>{path}</Ltr>
                    <IconButton icon={copied === 'done' ? Check : Copy} scaled label={t('mobileApp.settings.privacy.copyPath')} size="sm" onPress={copy} />
                </Row>
            </Row>
            {copied ? (
                <Text role="caption" tone="secondary">
                    {t(copied === 'done' ? 'setup.found.copied' : 'setup.found.copyFailed')}
                </Text>
            ) : null}
        </Stack>
    );
}

function WhereYourDataIs() {
    const t = useT();
    const answers = useAnswersFrom();
    const away = useWaitsForPc();
    const dataDir = useSystemStatus().data?.data_dir;
    const demo = useInDemo();
    return (
        <Card>
            <Stack gap="sm">
                <Text role="label" weight="medium" accessibilityRole="header">
                    {t('settings.privacy.whereTitle')}
                </Text>
                <Text role="label">{t(demo ? 'mobileApp.demo.bodyShort' : 'mobileApp.settings.privacy.stays')}</Text>
                {/* The page already says the PC is away; a guess about it adds nothing. The demo has none. */}
                <Presence show={!demo && !(away && answers.state === 'unknown')} kind="height">
                    <Text role="label" tone={answers.state === 'remote' ? 'primary' : 'muted'}>
                        {answers.state === 'remote'
                            ? t('settings.privacy.remote', { name: answers.name })
                            : t(answers.state === 'local' ? 'mobileApp.settings.privacy.local' : 'mobileApp.settings.privacy.unknown')}
                    </Text>
                </Presence>
                {dataDir ? <DataFolder path={dataDir} /> : null}
            </Stack>
        </Card>
    );
}

// The report bundles every GAIA log, which only the PC may read: the phone points there.
function TroubleshootingReport() {
    const t = useT();
    return (
        <SettingsAnchor name="report">
            <Card>
                <Stack gap="sm">
                    <Text role="label" weight="medium" accessibilityRole="header">
                        {t('settings.privacy.reportTitle')}
                    </Text>
                    <Text role="caption" tone="secondary">
                        {t('settings.privacy.reportNote')}
                    </Text>
                    <SaveReportAction
                        label={t('setup.logs.report')}
                        icon={Archive}
                        full={false}
                        failedKey="setup.logs.reportFailed"
                        refusedDetail={t('setup.logs.reportOnPc')}
                        testID="privacy-report-pc-only"
                    />
                </Stack>
            </Card>
        </SettingsAnchor>
    );
}

/** Where data lives and goes, and how to delete it. */
export default function Privacy() {
    const t = useT();
    return (
        <>
            <Stack gap="lg" padding="lg">
                <LocalOnly />
                <WhereYourDataIs />
                <AllowedProviders />
                <TroubleshootingReport />
                <PrivacyUndo />
                <PrivacyRetention />
                <DeleteChats />
            </Stack>
            <ListRow
                testID="privacy-policy-link"
                title={t('mobileApp.about.privacy')}
                trailing={<Icon icon={ExternalLink} size="sm" tone="muted" />}
                onPress={() => openLinkFromPress(PRIVACY_POLICY_URL, { inApp: true })}
            />
        </>
    );
}
