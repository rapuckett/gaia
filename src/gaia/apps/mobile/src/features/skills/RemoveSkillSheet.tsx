// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';

import { useRemoveSkill } from '@/data';
import { plainFailure, useT } from '@/i18n/useT';
import { Button, ErrorState, Sheet, Stack, Text } from '@/ui';

import { SKILLS_HOW_PARAMS } from './skillList';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Asks before deleting a skill the person added; a failure stays in the sheet with Try again. */
export function RemoveSkillSheet({ name, onClose }: { name: string | null; onClose: () => void }) {
    const pc = useNeedsPc();
    const t = useT();
    const remove = useRemoveSkill();
    const shown = name ? isolate(name, 'ltr') : '';
    const close = () => {
        remove.reset();
        onClose();
    };
    const run = () => {
        if (name) remove.mutate(name, { onSuccess: close });
    };
    const failure = remove.error ? plainFailure(t, 'settings.skills.removeFailed', { name: shown }, remove.error) : null;

    return (
        <Sheet open={name !== null} onClose={close} title={name ? t('settings.skills.removeTitle', { name: shown }) : undefined}>
            <Stack gap="md" padding="lg">
                {failure ? (
                    <ErrorState title={failure.text} detail={failure.detail} onRetry={run} />
                ) : (
                    <Text role="body">{t('settings.skills.removeBody', SKILLS_HOW_PARAMS)}</Text>
                )}
                {failure ? null : (
                    <Button locked={pc} variant="danger" full wrap label={t('settings.skills.remove')} busy={remove.isPending} onPress={run} testID="skill-remove-confirm" />
                )}
                <Button full label={t('settings.skills.keep')} disabled={remove.isPending} onPress={close} testID="skill-remove-keep" />
            </Stack>
        </Sheet>
    );
}
