// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatWindow } from '@webui/components/modelMeta';

import { useContextCap, useSetContextCap } from '@/data';
import { useT } from '@/i18n/useT';
import { Notice, Row, Select, Spinner, Stack, Text, FirstLine, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { SettingsAnchor } from '../../targets';
import { errorText, isolate } from './modelText';

const NO_CAP = 'none';

/** The largest window GAIA gives any model, local or cloud. No cap by default. */
export function ContextCap({ model }: { model: string | null }) {
    const t = useT();
    const query = useContextCap(model);
    const save = useSetContextCap();
    const view = query.data;

    if (!view) {
        return isPcRefusal(query.error) ? (
            <PcOnlyNotice testID="ctx-cap-pc-only" />
        ) : query.error ? (
            <Presence show kind="height"><Notice tone="danger" message={errorText(query.error, t)} testID="ctx-cap-error" /></Presence>
        ) : null;
    }

    const cap = view.max_context_tokens;
    // A cap set by hand or with `gaia config set` may not be one of the steps.
    const steps = cap != null && !view.options.includes(cap) ? [...view.options, cap].sort((a, b) => a - b) : view.options;
    const options = [
        { value: NO_CAP, label: t.bare('settings.cap.none') },
        ...steps.map((o) => ({ value: String(o), label: t.bare('settings.ctx.tokens', { size: isolate(formatWindow(o)) }) })),
    ];

    return (
        <SettingsAnchor name="ctx-cap">
            <Stack gap="sm">
                <Select
                    label={t('settings.cap.label')}
                    value={cap != null ? String(cap) : NO_CAP}
                    options={options}
                    onChange={(value) => {
                        save.reset();
                        save.mutate({ maxContextTokens: value === NO_CAP ? null : Number(value), model });
                    }}
                    disabled={save.isPending}
                    testID="ctx-cap"
                />
                <Text role="caption" tone="muted">{t('settings.cap.hint')}</Text>
                {view.note ? <Text role="caption" tone="muted">{isolate(view.note)}</Text> : null}
                {save.isPending ? (
                    <Row align="start" gap="sm">
                        <FirstLine role="caption">
                            <Spinner />
                        </FirstLine>
                        <Text role="caption" tone="muted">{t('settings.ctx.applying')}</Text>
                    </Row>
                ) : null}
                <Presence show={!!save.isSuccess} kind="height">{save.isSuccess ? <Notice tone="success" message={t('settings.cap.saved')} testID="ctx-cap-saved" /> : null}</Presence>
                {isPcRefusal(save.error) ? <PcOnlyNotice testID="ctx-cap-pc-only" /> : null}
                <Presence show={!(isPcRefusal(save.error)) && !!save.error} kind="height">{!(isPcRefusal(save.error)) && save.error ? <Notice tone="danger" message={errorText(save.error, t)} testID="ctx-cap-error" /> : null}</Presence>
            </Stack>
        </SettingsAnchor>
    );
}
