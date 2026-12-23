// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useState } from 'react';

import { isServerDown } from '@webui/utils/serverDown';

import { useContextChoice, useSetContextChoice } from '@/data';
import { useT } from '@/i18n/useT';
import { Disclosure, Notice, Row, Select, Spinner, Stack, Text, FirstLine, Presence } from '@/ui';

import { RELOAD_POLL_MS, RELOAD_WAIT_MS } from '../../../chat/session-panel/ChatContextSize';
import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { SettingsAnchor } from '../../targets';
import { AUTOMATIC, contextNotice, ctxLabel, errorText, isolate, type NoticeTone } from './modelText';

/** Dev scenes only: opens as a reload to this size left it after GAIA stopped waiting for the model to report back. */
export const SeedReloadUnconfirmed = createContext<number | null>(null);

/** Context size for one local model: Automatic, or a size up to the most that fits this PC. */
export function ContextSize({ model }: { model: string }) {
    const t = useT();
    const [reloadTarget, setReloadTarget] = useState<number | null>(null);
    const choice = useContextChoice(model, true, reloadTarget != null ? RELOAD_POLL_MS : undefined);
    const save = useSetContextChoice();
    const [notice, setNotice] = useState<{ text: string; noticeTone: NoticeTone } | null>(null);
    const seededReload = useContext(SeedReloadUnconfirmed);
    const [seedUsed, setSeedUsed] = useState(false);
    const [aboutOpen, setAboutOpen] = useState(false);
    const view = choice.data;
    const reloading = reloadTarget != null && view?.loaded_ctx !== reloadTarget;

    useEffect(() => {
        if (!reloading) return undefined;
        const name = view?.display_name ?? model;
        const size = isolate(ctxLabel(reloadTarget));
        const timer = setTimeout(() => {
            setReloadTarget(null);
            setNotice({ text: t('settings.ctx.reloadUnconfirmed', { name, size }), noticeTone: 'info' });
        }, RELOAD_WAIT_MS);
        return () => clearTimeout(timer);
        // The wait runs from when the reload started, not from each re-read of the sizes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reloading]);

    const apply = (value: string) => {
        setSeedUsed(true);
        setNotice(null);
        setReloadTarget(null);
        save.mutate(
            { model, ctxSize: value === AUTOMATIC ? null : Number(value) },
            {
                onSuccess: (next) => {
                    setNotice(contextNotice(next, t));
                    if (next.reload?.started) setReloadTarget(next.chosen ?? next.automatic);
                },
            },
        );
    };

    if (!view) {
        const down = choice.error && isServerDown(errorText(choice.error, t));
        return (
            <SettingsAnchor name="ctx-size">
                {isPcRefusal(choice.error) ? (
                    <PcOnlyNotice testID="ctx-size-pc-only" />
                ) : choice.error ? (
                    down ? (
                        <Text role="caption" tone="muted">{t('settings.ctx.serverDown')}</Text>
                    ) : (
                        <Notice tone="danger" message={errorText(choice.error, t)} />
                    )
                ) : (
                    <Row align="start" gap="sm">
                        <FirstLine role="caption">
                            <Spinner />
                        </FirstLine>
                        <Text role="caption" tone="muted">{t('settings.ctx.checking')}</Text>
                    </Row>
                )}
            </SettingsAnchor>
        );
    }

    const options = [
        {
            value: AUTOMATIC,
            label: view.automatic
                ? t.bare('settings.ctx.automaticAt', { size: isolate(ctxLabel(view.automatic)) })
                : t.bare('settings.ctx.automatic'),
        },
        ...view.options.map((o) => ({ value: String(o), label: t.bare('settings.ctx.tokens', { size: isolate(ctxLabel(o)) }) })),
    ];
    const shownNotice = notice ?? (seededReload != null && !seedUsed ? { text: t('settings.ctx.reloadUnconfirmed', { name: view.display_name, size: isolate(ctxLabel(seededReload)) }), noticeTone: 'info' as const } : null);
    const loadedDiffers = view.chosen != null && view.loaded_ctx != null && view.loaded_ctx !== view.chosen;

    return (
        <SettingsAnchor name="ctx-size">
            <Stack gap="sm">
                <Select
                    label={t('settings.ctx.label')}
                    value={view.chosen != null ? String(view.chosen) : AUTOMATIC}
                    options={options}
                    onChange={apply}
                    disabled={save.isPending || view.options.length === 0}
                    testID="ctx-size-select"
                />
                {view.note ? <Text role="caption" tone="muted">{view.note}</Text> : null}
                {!view.note && view.max_fit ? (
                    <Disclosure title={t('settings.ctx.about')} open={aboutOpen} onToggle={() => setAboutOpen((o) => !o)}>
                        <Text role="caption" tone="muted">
                            {t('mobileApp.settings.ctx.explain', {
                                size: isolate(ctxLabel(view.max_fit)),
                                name: view.display_name,
                                memory: view.memory_source,
                            })}
                        </Text>
                    </Disclosure>
                ) : null}
                {loadedDiffers ? (
                    <Text role="caption" tone="muted">{t('settings.ctx.loadedAt', { size: isolate(ctxLabel(view.loaded_ctx)) })}</Text>
                ) : null}
                {save.isPending ? (
                    <Row align="start" gap="sm">
                        <FirstLine role="caption">
                            <Spinner />
                        </FirstLine>
                        <Text role="caption" tone="muted">{t('settings.ctx.applying')}</Text>
                    </Row>
                ) : null}
                <Presence show={!!shownNotice} kind="height">{shownNotice ? <Notice tone={shownNotice.noticeTone === 'ok' ? 'success' : 'info'} message={shownNotice.text} testID="ctx-size-notice" /> : null}</Presence>
                {isPcRefusal(save.error) ? <PcOnlyNotice testID="ctx-size-pc-only" /> : null}
                <Presence show={!(isPcRefusal(save.error)) && !!save.error} kind="height">{!(isPcRefusal(save.error)) && save.error ? <Notice tone="danger" message={errorText(save.error, t)} /> : null}</Presence>
            </Stack>
        </SettingsAnchor>
    );
}
