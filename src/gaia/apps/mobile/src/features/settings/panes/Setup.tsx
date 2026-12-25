// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatSize, ltrIn } from '@webui/components/setup/format';
import { isolate } from '@webui/i18n/registry';
import { tEn } from '@webui/i18n/translator';
import { lostModelShort } from '@webui/utils/lostModel';
import { groupModels, sameModelId } from '@webui/utils/modelList.core';
import { restoreFailedText } from '@webui/utils/restoreNotice';
import { isServerDown } from '@webui/utils/serverDown';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import { useActiveModel, useGpuMemory, useLocalModels, useSetupPlan, useSetupPreflight, useSystemStatus } from '@/data';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { describeError, describeHttpFailure, useT } from '@/i18n/useT';
import { reopenSetup } from '@/features/setup/SetupGate';
import { useInDemo } from '@/state/demo';
import { useWaitsForPc } from '@/state/pcReach';
import { Button, Icon, ListRow, Notice, Sheet, Stack, Surface, Text, Presence, Swap } from '@/ui';
import { ChevronRight } from '@/ui/icons';

import { openSettings } from '../openSettings';
import type { SectionId } from '../sections';
import { SettingsAnchor } from '../targets';
import { chatModelName, detectedLine } from './setup/summary';
import { useNeedsPc } from '@/features/states/useNeedsPc';

interface Line {
    label: string;
    value: string | null;
    /** Where the row's setting lives; a row without one only reports. */
    to?: { section: SectionId; target?: string; provider?: 'local' | 'fireworks' };
    testID: string;
}

/** Everything setup chose, each row jumping to the setting that owns it, and setup again. */
export default function Setup() {
    const pc = useNeedsPc();
    const t = useT();
    const router = useRouter();
    const plan = useSetupPlan();
    const hardware = useSetupPreflight();
    const active = useActiveModel();
    const [asking, setAsking] = useState(false);
    const serverDown = useSystemStatus().data?.lemonade_running === false;
    // A failed restore of the model in use means chat can't answer, whatever else is set up.
    const restore = active.data?.restore;
    const chatUnusable = !serverDown && restore?.status === 'failed' && !!active.data?.model && restore.model_id === active.data.model;
    // The sentence names the model as the person knows it, not by its id.
    const shownName = active.data?.display_name ?? active.data?.label;
    const chatFailure = chatUnusable && restore?.message
        ? (() => {
              const text = restoreFailedText(t, { message: restore.message, model: restore.model, reason: restore.reason, reasonCode: restore.reason_code });
              return restore.model && shownName ? text.split(restore.model).join(shownName) : text;
          })()
        : null;

    const lost = active.data?.lost;
    const chatName = lost ? `${isolate(lost.name, 'ltr')} · ${lostModelShort(t, lost)}` : chatModelName(active.data, plan.data);
    const catalog = plan.data?.catalog;
    // The Models panel's Downloaded group, counted from the same list so the two can't disagree.
    const localModels = useLocalModels(true).data?.models;
    const onThisPc = localModels ? groupModels(localModels, { query: '', provider: 'local', showAll: true, activeModel: active.data?.model }).onThisPc : null;
    const onThisPcGb = (onThisPc ?? []).reduce((sum, m) => sum + (m.size_gb ?? 0), 0);
    // Everything else setup downloaded (search, speech and image models), named so the disk use adds up.
    const others = onThisPc ? (catalog ?? []).filter((e) => e.downloaded && !onThisPc.some((m) => sameModelId(m.id, e.id))) : [];
    const othersGb = others.reduce((sum, e) => sum + (e.full_size_gb ?? 0), 0);
    const planError = useReadError(plan.error);
    const hardwareError = useReadError(hardware.error);
    const error = planError ?? hardwareError;
    const away = useWaitsForPc();
    const local = !!active.data?.model && !lost && !active.data.remote && active.data.downloaded !== false;

    // As on the web: where the split can change, or where reading it failed for a reason Model explains.
    const gpuRead = useGpuMemory();
    const gpuShown = !!gpuRead.data?.applies || (gpuRead.error != null && !isServerDown(describeError(gpuRead.error, tEn)));
    const groups: { title: string; lines: Line[] }[] = [
        {
            title: t('settings.setup.where'),
            lines: [
                { label: t('settings.setup.chatRuns'), value: chatName, to: { section: 'model', target: 'model-in-use' }, testID: 'setup-chat-model' },
                { label: t('settings.setup.cloudKeys'), value: null, to: { section: 'model', target: 'cloud-key', provider: 'fireworks' }, testID: 'setup-cloud-keys' },
            ],
        },
        {
            title: t('mobileApp.setup.pc.step'),
            lines: [
                { label: t('settings.setup.detected'), value: detectedLine(t, plan.data, hardware.data), testID: 'setup-detected' },
                {
                    label: t('settings.setup.server'),
                    value: plan.data ? t(plan.data.lemonade.mode === 'external' ? 'settings.setup.serverYours' : 'settings.setup.serverOwn') : null,
                    to: { section: 'advanced', target: 'model-server' },
                    testID: 'setup-server',
                },
                ...(gpuShown
                    ? [{ label: t('setup.gpu.title'), value: null, to: { section: 'model' as const, target: 'gpu-memory', provider: 'local' as const }, testID: 'setup-gpu' }]
                    : []),
            ],
        },
        {
            title: t('setup.models.step'),
            lines: [
                {
                    label: t('mobileApp.settings.setup.models'),
                    value: onThisPc ? t('settings.setup.modelsValue', { n: String(onThisPc.length), size: ltrIn(t.locale, formatSize(onThisPcGb)) }) : null,
                    to: { section: 'model', target: 'models-on-pc', provider: 'local' },
                    testID: 'setup-models',
                },
                ...(others.length > 0
                    ? [{ label: t('settings.setup.otherModels'), value: t('settings.setup.otherModelsValue', { names: others.map((e) => e.name).join(', '), size: ltrIn(t.locale, formatSize(othersGb)) }), testID: 'setup-other-models' }]
                    : []),
                ...(local ? [{ label: t('settings.setup.context'), value: null, to: { section: 'model' as const, target: 'ctx-size' }, testID: 'setup-context' }] : []),
            ],
        },
        {
            title: t('settings.setup.after'),
            lines: [
                { label: t('settings.section.connectors'), value: null, to: { section: 'connectors' }, testID: 'setup-connectors' },
                { label: t('settings.section.memory'), value: null, to: { section: 'memory' }, testID: 'setup-memory' },
                { label: t('settings.language'), value: null, to: { section: 'general', target: 'ui-language' }, testID: 'setup-language' },
                { label: t('settings.setup.signIn'), value: t('setup.plan.pcOnly'), testID: 'setup-sign-in' },
            ],
        },
    ];

    const demo = useInDemo();
    const [needsPc, setNeedsPc] = useState(false);
    const runAgain = () => {
        setAsking(false);
        router.replace('/');
        reopenSetup();
    };

    // Nothing was read, so nothing may be claimed as set up.
    if (away && !plan.data) {
        return (
            <SettingsAnchor name="pane">
                <Swap keyed="away">
                    <WaitsForPc />
                </Swap>
            </SettingsAnchor>
        );
    }

    return (
        <SettingsAnchor name="pane">
            <Swap keyed="plan">
                <Stack gap="lg" paddingX="lg" paddingY="md">
                    <Text role="body" tone="secondary">{t('settings.setup.lede')}</Text>
                    <Surface radius="lg" border padding="md">
                        <Stack gap="sm">
                            <Stack gap="xs">
                                <Text role="ui" weight="semibold" accessibilityRole="header">{t(serverDown ? 'settings.setup.serverDown' : chatUnusable ? 'settings.setup.chatUnusable' : 'settings.setup.ready')}</Text>
                                {chatFailure ? <Text role="label" tone="muted">{chatFailure}</Text> : null}
                                {chatName && !serverDown && !chatUnusable ? <Text role="label" tone="muted">{t('settings.setup.running', { name: isolate(chatName, 'ltr') })}</Text> : null}
                            </Stack>
                            {chatFailure ? (
                                <Button variant="ghost" size="sm" label={t('model.restore.pick')} onPress={() => openSettings('model', undefined, 'setup', router)} testID="setup-pick-model" />
                            ) : null}
                            <Button locked={pc} variant="secondary" size="sm" label={t('settings.setup.runAgain')} onPress={() => (demo ? setNeedsPc(true) : setAsking(true))} testID="setup-run-again" />
                            <Presence show={needsPc} kind="height">
                                <Notice tone="info" role="status" message={t('mobileApp.noPc.needs')} testID="setup-needs-pc" />
                            </Presence>
                        </Stack>
                    </Surface>
                    {error ? <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(error, t).text} detail={describeHttpFailure(error, t).detail} testID="setup-error" /></Presence> : null}
                    {groups.map((g) => (
                        <Stack key={g.title} gap="xs">
                            <Text role="label" weight="medium" tone="secondary" accessibilityRole="header">{g.title}</Text>
                            {g.lines.map((l) => {
                                const to = l.to;
                                return (
                                    <ListRow
                                        key={l.label}
                                        title={l.label}
                                        subtitle={l.value ?? undefined}
                                        subtitleLines={3}
                                        trailing={to ? <Icon icon={ChevronRight} size="sm" tone="muted" /> : undefined}
                                        onPress={to ? () => openSettings(to.section, to.target, 'setup', router, to.provider) : undefined}
                                        testID={l.testID}
                                    />
                                );
                            })}
                        </Stack>
                    ))}
                </Stack>
            </Swap>
            <Sheet
                open={asking}
                onClose={() => setAsking(false)}
                title={t('settings.setup.confirmTitle')}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc} label={t('settings.setup.confirmYes')} full onPress={runAgain} testID="setup-confirm-run" />
                        <Button label={t('setup.again.notNow')} variant="secondary" full onPress={() => setAsking(false)} />
                    </Stack>
                }
            >
                <Text role="body">{t('settings.setup.confirmBody')}</Text>
            </Sheet>
        </SettingsAnchor>
    );
}
