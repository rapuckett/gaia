// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { describeFailedTurn, failedTurnBodyKey, failedTurnDetails, type FailedTurn } from '@webui/utils/failedTurn';

import { GaiaApiError } from '@/api/errors';
import { useActiveModel, useClearCustomModel } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { openSettings } from '@/features/settings/openSettings';
import { sectionPath } from '@/features/settings/sectionPath';
import { isSectionId, SETTINGS_SECTIONS } from '@/features/settings/sections';
import { Button, Disclosure, Ltr, Notice, Presence, Stack, Text } from '@/ui';
import { Settings, Trash2 } from '@/ui/icons';

/** The desktop's `[data-settings-target="x"]` selector, as the phone's anchor name. */
export const targetName = (selector: string | undefined): string | undefined => selector?.match(/data-settings-target="([^"]+)"/)?.[1];

/** How a failed reply's saved text is classified, with the same rules as the desktop card. */
export function failedTurnOf(content: string): FailedTurn {
    return describeFailedTurn(content);
}

/** The banner title for a cause; null for an unclassified failure, which keeps "Something went wrong". */
export function causeTitleKey(turn: FailedTurn) {
    return turn.kind === 'unknown' ? null : (`failedTurn.${turn.kind}.title` as const);
}

/** What a failed reply says in place of the server's text: the cause in plain words, the server's words under Details. */
export function FailedLead({ turn, content, retryable }: { turn: FailedTurn; content: string; retryable: boolean }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Stack gap="xs" testID="failed-lead">
            <Text role="body">{t(failedTurnBodyKey(turn.kind, retryable))}</Text>
            <Disclosure title={t('failedTurn.details')} open={open} onToggle={() => setOpen((v) => !v)} headerTestID="failed-details-toggle">
                <Text role="caption" tone="muted" selectable testID="failed-details-text">
                    <Ltr>{failedTurnDetails(content)}</Ltr>
                </Text>
            </Disclosure>
        </Stack>
    );
}

/** One "Open Settings › {tab}" button per tab the fix lives on. */
export function OpenSettingsButtons({ turn }: { turn: FailedTurn }) {
    const t = useT();
    // The PC's text means the PC's page; the phone's own page of that name has no fix.
    const sections = turn.sections.flatMap((s) => (isSectionId(s) && !SETTINGS_SECTIONS[s].local ? [s] : []));
    if (sections.length === 0) return null;
    return (
        <Stack gap="sm" align="start">
            {sections.map((section) => (
                <Button
                    key={section}
                    size="sm"
                    variant="secondary"
                    icon={Settings}
                    label={t.compose((say) => say('failedTurn.openSettings', { tab: section === 'skills' ? sectionPath(section, say) : say(`settings.section.${section}`) }))}
                    onPress={() => openSettings(section, targetName(turn.targets[section]))}
                    testID={`open-settings-${section}`}
                />
            ))}
        </Stack>
    );
}

/** Under a reply that failed on the custom model ID still set: clears that ID and no other. */
export function ClearCustomModel({ model }: { model: string }) {
    const t = useT();
    const active = useActiveModel().data;
    const clear = useClearCustomModel();
    const matches = !!active?.is_custom && active.model === model;
    if (!matches && !clear.isSuccess && !clear.error) return null;
    const refusal = clear.error instanceof GaiaApiError ? clear.error : null;
    const status = refusal?.body?.status;
    // A PC that can't guard the clear for a phone refuses it; it is never sent unguarded.
    const pcOnly = refusal?.status === 403;
    const failure = !clear.error
        ? null
        : status === 'custom_model_changed'
          ? { text: t('failedTurn.customModelChanged') }
          : status === 'custom_model_needs_pick'
            ? { text: t('failedTurn.customModelNeedsPick') }
            : pcOnly
              ? { text: t('mobileApp.settings.pcOnly') }
              : describeHttpFailure(clear.error, t);
    return (
        <Stack gap="sm" align="start">
            <Presence show={matches && !clear.isSuccess && !pcOnly} kind="height">
                <Button size="sm" variant="secondary" icon={Trash2} label={t('failedTurn.clearCustomModel')} busy={clear.isPending} onPress={() => clear.mutate(model)} testID="clear-custom-model" />
            </Presence>
            <Presence show={clear.isSuccess} kind="height">
                <Notice tone="success" role="status" message={t('failedTurn.customModelCleared')} testID="custom-model-cleared" />
            </Presence>
            <Presence show={!!failure} kind="height">
                {failure ? <Notice tone={pcOnly ? 'info' : 'danger'} message={failure.text} detail={failure.detail} testID="custom-model-refused" /> : null}
            </Presence>
        </Stack>
    );
}
