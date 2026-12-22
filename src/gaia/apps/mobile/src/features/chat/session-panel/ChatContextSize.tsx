// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import { formatWindow } from '@webui/components/modelMeta';
import { formatTokens } from '@webui/utils/format';

import type { ChatCompacted, ContextFit } from '@/api/client.types';
import { useCheckContextFit, useCompactChat, useContextChoice, useContextFit, useSetContextChoice, useSetHistoryCompaction } from '@/data';
import { useT } from '@/i18n/useT';
import { Button, Notice, Row, Select, Spinner, Stack, Text, FirstLine } from '@/ui';

import { useSessionPanelStore } from './panelStore';
import { AUTOMATIC, contextNotice, errorText, type NoticeTone } from '../../settings/panes/model/modelText';

type LocalFit = Extract<ContextFit, { local: true }>;
type Fit = NonNullable<LocalFit['fit']>;

/** A smaller size this chat's history doesn't fit, waiting on the person's choice. */
interface Pending {
    value: string;
    fit: Fit;
}

const BLOCKER_KEYS = {
    harness: 'ctx.size.blocked.harness',
    locked: 'ctx.size.blocked.locked',
    off: 'ctx.size.blocked.off',
} as const;

/** How often, and for how long, the phone checks whether a reload has finished (the desktop's 2 s, 90 times). */
export const RELOAD_POLL_MS = 2000;
export const RELOAD_WAIT_MS = 180_000;

const ltr = (text: string) => isolate(text, 'ltr');

/** Dev gallery: the warning for a smaller size, as the picker raises it. */
function seededWarning(size: number, local: LocalFit): Pending {
    return { value: String(size), fit: { ctx_size: size, history_budget: Math.floor(size * (local.history_budget / local.window)), fits: false, turns_hidden: 6 } };
}

/**
 * The chat's context size, changed from the chat itself. Growing applies at once; shrinking below what the
 * chat's history needs asks first, and where summaries run, folds the older turns before the switch.
 */
export function ChatContextSize({ sessionId, live }: { sessionId: string; live: boolean }) {
    const t = useT();
    const fitQuery = useContextFit(sessionId, { enabled: true, live });
    const chat = fitQuery.data;
    const local = chat?.local ? chat : null;
    const [reloadStarted, setReloadStarted] = useState<number | null>(null);
    const [seedUsed, setSeedUsed] = useState(false);
    const seed = useSessionPanelStore((s) => (seedUsed ? null : s.contextSeed));
    const reloadTarget = reloadStarted ?? (seed?.phase === 'reloading' ? seed.size : null);
    const choice = useContextChoice(local?.model ?? '', local !== null, reloadTarget != null ? RELOAD_POLL_MS : undefined);
    const save = useSetContextChoice();
    const check = useCheckContextFit();
    const compact = useCompactChat();
    const summaries = useSetHistoryCompaction();
    const [picked, setPicked] = useState<Pending | null>(null);
    const [working, setWorking] = useState<'checking' | 'summarizing' | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [compacted, setCompacted] = useState<ChatCompacted | null>(null);
    const [note, setNote] = useState<{ text: string; reload: boolean; noticeTone: NoticeTone } | null>(null);
    const view = choice.data;
    const pending = picked ?? (seed?.phase === 'warn' && local ? seededWarning(seed.size, local) : null);
    // The model is back at the size it reloaded to once it reports it.
    const reloading = reloadTarget != null && view?.loaded_ctx !== reloadTarget;

    useEffect(() => {
        if (reloadTarget == null || !view) return undefined;
        const name = view.display_name;
        const size = ltr(formatWindow(reloadTarget));
        const timer = setTimeout(() => {
            setReloadStarted(null);
            setSeedUsed(true);
            setNote({ text: t('settings.ctx.reloadUnconfirmed', { name, size }), reload: false, noticeTone: 'info' });
        }, RELOAD_WAIT_MS);
        return () => clearTimeout(timer);
        // The wait runs from when the reload started, not from each re-read of the sizes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reloadTarget]);

    const switchTo = async (value: string) => {
        setPicked(null);
        setSeedUsed(true);
        setNote(null);
        try {
            const next = await save.mutateAsync({ model: local!.model, ctxSize: value === AUTOMATIC ? null : Number(value) });
            const started = next.reload?.started === true;
            setNote({ ...contextNotice(next, t), reload: started });
            if (started) setReloadStarted(next.chosen ?? next.automatic);
            void fitQuery.refetch();
        } catch { // tap-feedback: save.error is shown below.
        }
    };

    const pick = async (value: string) => {
        if (!view || !local) return;
        setSeedUsed(true);
        setFailure(null);
        setCompacted(null);
        const target = value === AUTOMATIC ? view.automatic : Number(value);
        const now = view.loaded_ctx ?? view.chosen ?? view.automatic ?? local.window;
        if (target == null || target >= now) {
            await switchTo(value);
            return;
        }
        setWorking('checking');
        try {
            const checked = await check.mutateAsync({ sessionId, ctxSize: target });
            if (checked.local && checked.fit && !checked.fit.fits) {
                setPicked({ value, fit: checked.fit });
                return;
            }
        } catch (err) {
            setFailure(errorText(err, t));
            return;
        } finally {
            setWorking(null);
        }
        await switchTo(value);
    };

    const summarizeThenSwitch = async () => {
        if (!pending) return;
        setFailure(null);
        setWorking('summarizing');
        let done: ChatCompacted;
        try {
            done = await compact.mutateAsync({ sessionId, ctxSize: pending.fit.ctx_size });
        } catch (err) {
            // The size stays as it was: a failed summary never switches.
            setFailure(errorText(err, t));
            return;
        } finally {
            setWorking(null);
        }
        setCompacted(done);
        if (!done.fits) {
            setFailure(t('ctx.size.stillTooBig', { size: ltr(formatWindow(pending.fit.ctx_size)) }));
            setPicked(null);
            return;
        }
        await switchTo(pending.value);
    };

    const turnOnSummaries = async () => {
        setFailure(null);
        try {
            await summaries.mutateAsync(true);
        } catch (err) {
            setFailure(errorText(err, t));
            return;
        }
        if (pending) {
            const value = pending.value;
            setPicked(null);
            await pick(value);
        } else {
            void fitQuery.refetch();
        }
    };

    if (fitQuery.error && !chat) return <Notice tone="danger" message={errorText(fitQuery.error, t)} testID="ctx-size-error" />;
    if (!chat) return null;
    if (!local) return <Text role="caption" tone="muted">{t('ctx.size.cloud')}</Text>;
    if (choice.error && !view) return <Notice tone="danger" message={errorText(choice.error, t)} testID="ctx-size-error" />;
    if (!view) {
        return (
            <Row align="start" gap="sm">
                <FirstLine role="caption">
                    <Spinner />
                </FirstLine>
                <Text role="caption" tone="muted">{t('settings.ctx.checking')}</Text>
            </Row>
        );
    }

    const blocker = local.summaries.blocker;
    const reloadNote = reloading
        ? (note?.reload ? note.text : t('settings.ctx.reloading', { name: view.display_name, size: ltr(formatWindow(reloadTarget)) }))
        : null;
    const busy = save.isPending || working !== null;
    const options = [
        {
            value: AUTOMATIC,
            label: view.automatic
                ? t.bare('settings.ctx.automaticAt', { size: ltr(formatWindow(view.automatic)) })
                : t.bare('settings.ctx.automatic'),
        },
        ...view.options.map((o) => ({ value: String(o), label: t.bare('settings.ctx.tokens', { size: ltr(formatWindow(o)) }) })),
    ];
    const loadedDiffers = view.loaded_ctx != null && view.loaded_ctx !== (view.chosen ?? view.automatic);
    const error = failure ?? (save.error ? errorText(save.error, t) : null);

    return (
        <Stack gap="sm" testID="ctx-size">
            <Select
                label={t('settings.ctx.label')}
                value={view.chosen != null ? String(view.chosen) : AUTOMATIC}
                options={options}
                onChange={(value) => void pick(value)}
                disabled={busy || view.options.length === 0}
                testID="ctx-size-select"
            />
            <Text role="caption" tone="muted">
                {t('ctx.size.uses', { history: ltr(formatTokens(local.history_tokens)), budget: ltr(formatTokens(local.history_budget)) })}
            </Text>
            {view.loaded_ctx != null && loadedDiffers ? (
                <Text role="caption" tone="muted">{t('settings.ctx.loadedAt', { size: ltr(formatWindow(view.loaded_ctx)) })}</Text>
            ) : null}
            {!local.overhead_measured ? <Text role="caption" tone="muted">{t('ctx.size.estimated')}</Text> : null}
            {view.note ? <Text role="caption" tone="muted">{view.note}</Text> : null}

            {pending ? (
                <Notice
                    tone="warning"
                    message={t('ctx.size.tooSmall', {
                        history: ltr(formatTokens(local.history_tokens)),
                        size: ltr(formatWindow(pending.fit.ctx_size)),
                        budget: ltr(formatTokens(pending.fit.history_budget)),
                    })}
                    testID="ctx-size-warning"
                >
                    <Stack gap="sm">
                        {local.summaries.available ? (
                            <Text role="caption" tone="secondary">{t('ctx.size.summarizeHint')}</Text>
                        ) : (
                            <>
                                {blocker ? <Text role="caption" tone="secondary">{t(BLOCKER_KEYS[blocker])}</Text> : null}
                                {/* gaiacpp summarizes what no longer fits itself, so nothing is hidden. */}
                                {blocker !== 'harness' ? (
                                    <Text role="caption" tone="secondary">
                                        {pending.fit.turns_hidden > 0 ? t.plural('ctx.size.hides', pending.fit.turns_hidden) : t('ctx.size.clips')}
                                    </Text>
                                ) : null}
                            </>
                        )}
                        <Row wrap gap="sm">
                            {local.summaries.available ? (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    wrap
                                    label={t('ctx.size.summarizeFirst')}
                                    busy={working === 'summarizing'}
                                    disabled={working !== null}
                                    onPress={() => void summarizeThenSwitch()}
                                    testID="ctx-size-summarize"
                                />
                            ) : (
                                <>
                                    {blocker === 'off' ? (
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            wrap
                                            label={t('ctx.size.turnOn')}
                                            busy={summaries.isPending}
                                            onPress={() => void turnOnSummaries()}
                                            testID="ctx-size-turn-on"
                                        />
                                    ) : null}
                                    <Button
                                        size="sm"
                                        wrap
                                        label={t('ctx.size.switchAnyway')}
                                        disabled={save.isPending}
                                        onPress={() => void switchTo(pending.value)}
                                        testID="ctx-size-switch-anyway"
                                    />
                                </>
                            )}
                            <Button
                                variant="ghost"
                                size="sm"
                                label={t('sp.cancel')}
                                disabled={working === 'summarizing'}
                                onPress={() => {
                                    setPicked(null);
                                    setSeedUsed(true);
                                }}
                                testID="ctx-size-cancel"
                            />
                        </Row>
                    </Stack>
                </Notice>
            ) : null}

            {working === 'checking' ? (
                <Row align="start" gap="sm">
                    <FirstLine role="caption">
                        <Spinner />
                    </FirstLine>
                    <Text role="caption" tone="muted">{t('settings.ctx.checking')}</Text>
                </Row>
            ) : null}
            {working === 'summarizing' ? <Text role="caption" tone="muted">{t('ctx.size.summarizing')}</Text> : null}
            {save.isPending ? (
                <Row align="start" gap="sm">
                    <FirstLine role="caption">
                        <Spinner />
                    </FirstLine>
                    <Text role="caption" tone="muted">{t('settings.ctx.applying')}</Text>
                </Row>
            ) : null}
            {compacted && compacted.turns_folded > 0 ? (
                <Text role="caption" tone="muted">
                    {t.plural('ctx.size.summarized', compacted.turns_folded, {
                        before: ltr(formatTokens(compacted.tokens_before)),
                        after: ltr(formatTokens(compacted.tokens_after)),
                    })}
                </Text>
            ) : null}
            {reloadNote ? <Notice tone="info" busy message={reloadNote} testID="ctx-size-notice" /> : null}
            {note && !note.reload ? <Notice tone={note.noticeTone === 'ok' ? 'success' : 'info'} message={note.text} testID="ctx-size-notice" /> : null}
            {error ? <Notice tone="danger" message={error} testID="ctx-size-failure" /> : null}
        </Stack>
    );
}
