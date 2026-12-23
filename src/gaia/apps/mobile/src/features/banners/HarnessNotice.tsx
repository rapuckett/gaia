// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ref } from '@webui/i18n/registry';
import { toldParts } from '@webui/utils/harnessParts.core';
import type { HarnessPartId } from '@webui/types';

import type { HarnessView } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { useHarness, useHarnessNoticeSeen, useModelDisplayName, useUpdateHarness } from '@/data';
import { harnessSaveError } from '@/features/settings/panes/Features';
import { isPcRefusal } from '@/features/settings/PcOnlyNotice';
import { openSettings } from '@/features/settings/openSettings';
import { describeHttpFailure, useT, type Translate } from '@/i18n/useT';
import { useScreenFocused } from '@/platform/useScreenFocused';
import { useFeaturesChangedStore } from '@/state/featuresChanged';
import { Notice, Presence, Row, SmallButton, Stack, Text } from '@/ui';

/** Whether the lighter-mode notice (or its failed read) is showing, so a pinned stack can queue its other notices behind it. */
export function useLighterNoticeShown(): boolean {
    const harness = useHarness();
    if (harness.data) return harness.data.notice;
    return !!harness.error && !(harness.error instanceof GaiaNetworkError);
}

/** The parts the agent in use would run under Full but doesn't now. */
function offText(view: HarnessView, t: Translate): string | null {
    const off = view.part_ids.filter((part) => part !== 'full_model_server' && !view.parts[part] && (view.applies_to[part]?.includes(view.harness) ?? false));
    if (off.length === 0) return null;
    return t.compose((say) => say('harnessNotice.off', { parts: off.map((part) => say(`features.part.${part}.name`)).join(say('mem.listSeparator')) }));
}

function partsText(key: 'harnessNotice.on' | 'harnessNotice.off', parts: HarnessPartId[], t: Translate): string {
    return t.compose((say) => say(key, { parts: parts.map((part) => say(`features.part.${part}.name`)).join(say('mem.listSeparator')) }));
}

/** One line after a chat model switch that changed what Automatic runs: which size now, and what went on or off. */
export function FeaturesChangedNotice() {
    const t = useT();
    const changed = useFeaturesChangedStore((s) => s.changed);
    const dismiss = useFeaturesChangedStore((s) => s.dismiss);
    const nameOf = useModelDisplayName();
    // Chat, New chat and Settings › Model can all be mounted at once; only the one showing renders it, and they share one state.
    const focused = useScreenFocused();
    const { on, off } = toldParts(changed);
    const shown = focused && !!changed && (on.length > 0 || off.length > 0);
    return (
        <Presence show={shown} kind="height">
            {changed ? (
                <Notice
                    tone="info"
                    role="status"
                    title={t('harnessNotice.changed', { model: nameOf(changed.model), mode: ref(`features.mode.${changed.mode}.name`) })}
                    message={[on.length ? partsText('harnessNotice.on', on, t) : '', off.length ? partsText('harnessNotice.off', off, t) : ''].filter(Boolean).join(' ')}
                    action={{ label: t('settings.section.features'), onPress: () => openSettings('features') }}
                    onDismiss={dismiss}
                    dismissLabel={t('banner.dismiss')}
                    testID="features-changed-notice"
                />
            ) : null}
        </Presence>
    );
}

// A Stack around it hands its gap on to the Presence inside.
FeaturesChangedNotice.takesStackGap = true;

/** Says once that GAIA picked a lighter Features mode for the PC by itself, with the way back to everything. */
export function HarnessNotice() {
    const t = useT();
    const harness = useHarness();
    const useAll = useUpdateHarness();
    const keep = useHarnessNoticeSeen();
    const view = harness.data;
    const saving = useAll.isPending || keep.isPending;
    const toSettings = (
        <SmallButton label={t('settings.title')} accessibilityLabel={`${t('settings.title')}: ${t('settings.section.features')}`} onPress={() => openSettings('features')} testID="harness-notice-settings" />
    );

    if (!view) {
        // Losing the PC is the connection banner's to say; any other failed read is said here.
        if (!harness.error || harness.error instanceof GaiaNetworkError) return null;
        return (
            <Notice tone="warning" role="status" message={t('harnessNotice.readFailed')} testID="harness-notice-read-failed">
                <Row>{toSettings}</Row>
            </Notice>
        );
    }
    if (!view.notice) return null;

    const failed = useAll.error ?? keep.error;
    const error = !failed
        ? null
        : isPcRefusal(failed)
          ? { text: t('mobileApp.settings.pcOnly') }
          : useAll.error
            ? harnessSaveError(useAll.error, t)
            : failed instanceof GaiaNetworkError
              ? describeHttpFailure(failed, t)
              : { text: t('harnessNotice.keepFailed') };
    const mode = ref(`features.mode.${view.mode}.name`);
    const off = offText(view, t);
    return (
        <Notice tone="info" role="status" title={t('harnessNotice.title', { mode })} message={off ?? undefined} busy={saving} testID="harness-notice">
            <Stack gap="xs">
                {error ? (
                    <Stack gap="xs">
                        <Text role="caption" tone="danger" accessibilityRole="alert">
                            {error.text}
                        </Text>
                        {error.detail ? (
                            <Text role="caption" tone="muted" dir="ltr">
                                {error.detail}
                            </Text>
                        ) : null}
                    </Stack>
                ) : null}
                <Row gap="xs" wrap>
                    <SmallButton
                        label={t('harnessNotice.useAll')}
                        disabled={saving}
                        onPress={() => {
                            keep.reset();
                            useAll.mutate({ mode: 'full', overrides: {} });
                        }}
                        testID="harness-notice-use-all"
                    />
                    <SmallButton
                        label={t('harnessNotice.keep', { mode })}
                        disabled={saving}
                        onPress={() => {
                            useAll.reset();
                            keep.mutate();
                        }}
                        testID="harness-notice-keep"
                    />
                    {toSettings}
                </Row>
            </Stack>
        </Notice>
    );
}
