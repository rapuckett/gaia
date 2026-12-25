// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useUpdateVoiceSettings, useVoiceSettings } from '@/data';
import { plainFailure, useT } from '@/i18n/useT';
import { Notice, SegmentedControl, Stack, Text, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Hands-free or Push to talk, saved on the PC; shared by Settings › Voice and the voice screen's quick settings. */
export function TurnTaking() {
    const pc = useNeedsPc();
    const t = useT();
    const settings = useVoiceSettings();
    const update = useUpdateVoiceSettings();
    const saved = settings.data?.turn_taking ?? 'hands_free';
    // The choice moves at once; a refusal puts the saved one back.
    const value = (update.isPending ? update.variables?.turn_taking : null) ?? saved;
    const failure = update.error && !isPcRefusal(update.error) ? plainFailure(t, 'voice.settings.saveFailed', {}, update.error, 'reason') : null;
    if (!settings.data) return null;
    return (
        <Stack gap="sm">
            <Text role="label" weight="medium" tone="secondary" accessibilityRole="header">
                {t('voice.settings.turnTaking')}
            </Text>
            <SegmentedControl locked={pc}
                accessibilityLabel={t('voice.settings.turnTaking')}
                options={[
                    { value: 'hands_free', label: t.bare('voice.settings.handsFree'), accessibilityLabel: t('voice.settings.handsFree'), disabled: update.isPending },
                    { value: 'push_to_talk', label: t.bare('voice.settings.pushToTalk'), accessibilityLabel: t('voice.settings.pushToTalk'), disabled: update.isPending },
                ]}
                value={value}
                onChange={(turn_taking) => {
                    if (!update.isPending && turn_taking !== saved) update.mutate({ turn_taking: turn_taking as 'hands_free' | 'push_to_talk' });
                }}
                testID="voice-turn-taking"
            />
            <Text role="label" tone="muted">
                {t('mobileApp.voice.pttHint')}
            </Text>
            {update.error && isPcRefusal(update.error) ? <PcOnlyNotice testID="voice-turn-taking-pc-only" /> : null}
            {failure ? <Presence show kind="height"><Notice tone="danger" message={failure.text} detail={failure.detail} testID="voice-turn-taking-error" /></Presence> : null}
        </Stack>
    );
}
