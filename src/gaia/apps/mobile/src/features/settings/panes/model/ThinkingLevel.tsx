// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import type { MessageKey } from '@webui/i18n/registry';
import { isServerDown } from '@webui/utils/serverDown';

import { useSetThinkingChoice, useThinkingChoice } from '@/data';
import { useT } from '@/i18n/useT';
import { Disclosure, Notice, Row, Select, Spinner, Stack, Text, FirstLine, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { SettingsAnchor } from '../../targets';
import { AUTOMATIC, errorText, isolate } from './modelText';

const LEVEL_LABEL: Record<string, MessageKey> = {
    low: 'settings.think.level.low',
    medium: 'settings.think.level.medium',
    high: 'settings.think.level.high',
    xhigh: 'settings.think.level.xhigh',
};

/** How hard one local model thinks before it answers. Renders nothing for a model with no levels. */
export function ThinkingLevel({ model }: { model: string }) {
    const t = useT();
    const choice = useThinkingChoice(model, true);
    const save = useSetThinkingChoice();
    const [aboutOpen, setAboutOpen] = useState(false);
    const view = choice.data;

    const apply = (value: string) => save.mutate({ model, level: value === AUTOMATIC ? null : value });

    if (!view) {
        if (isPcRefusal(choice.error)) return <PcOnlyNotice testID="thinking-pc-only" />;
        if (!choice.error || isServerDown(errorText(choice.error, t))) return null;
        return <Notice tone="danger" message={errorText(choice.error, t)} testID="thinking-error" />;
    }
    if (view.options.length === 0 && !view.stale) return null;

    return (
        <SettingsAnchor name="thinking-level">
            <Stack gap="sm">
                <Presence show={!!view.stale} kind="height">
                    {view.stale ? (
                        <Notice
                            tone="danger"
                            message={t('settings.think.stale', { name: isolate(view.display_name), level: view.stale })}
                            action={{ label: t.bare('settings.think.reset'), onPress: () => apply(AUTOMATIC) }}
                            testID="thinking-stale"
                        />
                    ) : null}
                </Presence>
                {view.options.length > 0 ? (
                    <>
                        <Select
                            label={t('settings.think.label')}
                            value={view.chosen ?? AUTOMATIC}
                            options={[
                                { value: AUTOMATIC, label: t.bare('settings.think.automatic') },
                                ...view.options.map((o) => ({ value: o, label: LEVEL_LABEL[o] ? t.bare(LEVEL_LABEL[o]) : o })),
                            ]}
                            onChange={apply}
                            disabled={save.isPending}
                            testID="thinking-level"
                        />
                        <Disclosure title={t('settings.think.about')} open={aboutOpen} onToggle={() => setAboutOpen((o) => !o)}>
                            <Text role="caption" tone="muted">{t('settings.think.explain', { name: isolate(view.display_name) })}</Text>
                        </Disclosure>
                    </>
                ) : null}
                {save.isPending ? (
                    <Row align="start" gap="sm">
                        <FirstLine role="caption">
                            <Spinner />
                        </FirstLine>
                        <Text role="caption" tone="muted">{t('settings.ctx.applying')}</Text>
                    </Row>
                ) : null}
                <Presence show={!!save.isSuccess} kind="height">{save.isSuccess ? <Notice tone="success" message={t('settings.think.saved')} testID="thinking-saved" /> : null}</Presence>
                {isPcRefusal(save.error) ? <PcOnlyNotice testID="thinking-pc-only" /> : null}
                <Presence show={!(isPcRefusal(save.error)) && !!save.error} kind="height">{!(isPcRefusal(save.error)) && save.error ? <Notice tone="danger" message={errorText(save.error, t)} testID="thinking-save-error" /> : null}</Presence>
            </Stack>
        </SettingsAnchor>
    );
}
