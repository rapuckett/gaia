// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { driveName, formatBytes, formatSize, ltrIn } from '@webui/components/setup/format';
import {
    catalogOf, chatCandidates, installedOnlyRows, isNpu, isVision, mainRows, moreRows, shortfall, totals, type Selection,
} from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupModelProgress, SetupPlan } from '@webui/types';

import { PcVoiceGroup } from '@/features/voice/PcVoiceGroup';
import { useLocaleCode, useT } from '@/i18n/useT';
import { Badge, Card, Disclosure, Notice, ProgressLine, Row, SearchField, Select, Stack, Text } from '@/ui';
import { joinLines } from '@/ui/text/catalogForms';

import { MarkedRow, Warn } from './ModelRows';
import { fitLine, isPcVoice, purposeChips, purposeLine, skipCaveat, statusText, tooBigText } from './modelsView';

const SEARCH_ABOVE = 6;

function Row1({ entry: e, ticked, onToggle, disabled, progress, imagesCovered, remote }: {
    entry: SetupCatalogEntry;
    ticked: boolean;
    onToggle: (on: boolean) => void;
    disabled?: boolean;
    progress?: SetupModelProgress;
    imagesCovered: boolean;
    /** The model server is another PC. */
    remote: boolean;
}) {
    const t = useT();
    const locale = useLocaleCode();
    const big = e.fits === false;
    const downloading = progress?.state === 'downloading' && progress.bytes_total > 0;
    const tight = e.fits === true && !!e.tight;
    const caveat = !ticked ? skipCaveat(e, t, imagesCovered) : null;
    const warning = big ? tooBigText(e, t, locale) : caveat ?? (tight ? t('setup.models.warn.tight') : null);
    const status = downloading
        ? t('setup.models.status.downloading', { done: ltrIn(locale, formatBytes(progress.bytes_done)), total: ltrIn(locale, formatBytes(progress.bytes_total)) })
        : statusText(e, t, locale, remote);
    const note = joinLines([purposeLine(e, t), fitLine(e, t, locale), e.fits === null ? t(e.capacity_gb != null && e.need_gb == null ? 'setup.models.fit.unknownNeed' : 'setup.models.fit.unknown') : null].filter((x): x is string => !!x), ' ');
    return (
        <MarkedRow
            kind="checkbox"
            checked={ticked}
            disabled={disabled}
            label={e.name}
            description={joinLines([status, e.recommended ? t('setup.models.recommended') : null, note, warning].filter((x): x is string => !!x), '. ')}
            onPress={() => onToggle(!ticked)}
            name={<Text role="ui" weight="medium" dir="ltr">{e.name}</Text>}
            chips={
                <>
                    {purposeChips(e, t).map((c) => <Badge key={c} label={c} />)}
                    {isNpu(e) ? <Badge label={t('setup.models.npu')} /> : null}
                    {e.experimental ? <Badge label={t('setup.label.experimental')} tone="warning" /> : null}
                </>
            }
        >
            <Row gap="sm" wrap>
                <Text role="caption" tone="secondary">{status}</Text>
                {e.recommended ? <Badge label={t('setup.models.recommended')} tone="accent" /> : null}
                {e.fits === null ? <Badge label={t('setup.models.fitUnknown')} tone="warning" /> : null}
            </Row>
            <Text role="caption" tone="muted">{note}</Text>
            {downloading ? (
                <ProgressLine value={progress.bytes_done / progress.bytes_total} label={t('setup.progress.rowLabel', { name: e.name, state: t('setup.state.downloading') })} />
            ) : null}
            {warning ? <Warn message={warning} /> : null}
        </MarkedRow>
    );
}

/** Download total against the free space on the model drive, live as the user ticks. */
export function SelectionSummary({ plan, selection }: { plan: SetupPlan; selection: Selection }) {
    const t = useT();
    const locale = useLocaleCode();
    const { downloadGb, freeGb, afterGb } = totals(plan, selection);
    const short = shortfall(plan, selection);
    const drive = driveName(plan.disk?.path ?? null);
    const size = (gb: number) => ltrIn(locale, formatSize(gb));
    const spoken = downloadGb == null
        ? t('setup.summary.spokenUnknown')
        : afterGb != null
            ? t('setup.summary.spoken', { download: size(downloadGb), after: size(Math.max(0, afterGb)) })
            : t('setup.summary.spokenNoDisk', { download: size(downloadGb) });
    const shortArgs = short && {
        need: size(short.needGb), free: size(short.freeGb), drive: drive ? ltrIn(locale, drive) : t('setup.summary.theDrive'), freeUp: size(short.freeUpGb),
    };
    return (
        <Card accessibilityLabel={t('setup.summary.label')}>
            <Stack gap="sm">
                <Row gap="sm" justify="between">
                    <Stack flex={1}>
                        <Text role="label" tone="secondary">{t('setup.summary.download')}</Text>
                    </Stack>
                    <Text role="label" dir="ltr">{downloadGb == null ? t('setup.summary.sizeUnknown') : formatSize(downloadGb)}</Text>
                </Row>
                <Row gap="sm" justify="between">
                    <Stack flex={1}>
                        <Text role="label" tone="secondary">{drive ? `${t('setup.summary.freeOn')} ${ltrIn(locale, drive)}` : t('setup.summary.free')}</Text>
                    </Stack>
                    <Text role="label" dir="ltr">{freeGb == null ? t('setup.summary.freeUnknown') : formatSize(freeGb)}</Text>
                </Row>
                {afterGb != null && !short ? (
                    <Row gap="sm" justify="between">
                        <Stack flex={1}>
                            <Text role="label" tone="secondary">{t('setup.summary.after')}</Text>
                        </Stack>
                        <Text role="label" dir="ltr">{formatSize(Math.max(0, afterGb))}</Text>
                    </Row>
                ) : null}
                {short && shortArgs ? (
                    <Notice
                        tone="danger"
                        message={short.drop
                            ? t('setup.summary.shortDrop', { ...shortArgs, name: short.drop.name, saves: size(short.drop.size_gb ?? 0) })
                            : t('setup.summary.short', shortArgs)}
                    />
                ) : (
                    <Text role="caption" tone="muted">{spoken}</Text>
                )}
            </Stack>
        </Card>
    );
}

/** The model checklist: GAIA's models, the chat models already on the PC, and the default chat model. */
export function ModelChecklist({ plan, selection, onToggle, onDefaultChat, disabled, progress }: {
    plan: SetupPlan;
    selection: Selection;
    onToggle: (id: string, on: boolean) => void;
    onDefaultChat: (id: string) => void;
    disabled?: boolean;
    progress?: Record<string, SetupModelProgress>;
}) {
    const t = useT();
    const catalog = catalogOf(plan);
    const [moreOpen, setMoreOpen] = useState(false);
    const [installedOpen, setInstalledOpen] = useState(false);
    const [query, setQuery] = useState('');
    const main = mainRows(catalog);
    const more = moreRows(catalog);
    const installed = installedOnlyRows(catalog);
    const q = query.trim().toLowerCase();
    const shownInstalled = q ? installed.filter((e) => e.id.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)) : installed;
    const candidates = chatCandidates(catalog, selection.ticked);

    const row = (e: SetupCatalogEntry) => (
        <Row1
            key={e.id}
            entry={e}
            ticked={selection.ticked.has(e.id)}
            onToggle={(on) => onToggle(e.id, on)}
            disabled={disabled}
            progress={progress?.[e.id]}
            imagesCovered={catalog.some((o) => o.id !== e.id && isVision(o) && (selection.ticked.has(o.id) || o.downloaded === true))}
            remote={!!plan.lemonade?.remote}
        />
    );

    // Speech and voice rows sit under their own heading, found by role.
    const rows = (list: SetupCatalogEntry[], testID: string) => {
        const voice = list.filter(isPcVoice);
        return (
            <>
                {list.filter((e) => !isPcVoice(e)).map(row)}
                {voice.length > 0 ? <PcVoiceGroup testID={testID}>{voice.map(row)}</PcVoiceGroup> : null}
            </>
        );
    };

    return (
        <Stack gap="md">
            <Stack gap="md">{rows(main, 'models-pc-voice')}</Stack>
            <Text role="caption" tone="muted">{t('setup.models.neverDeletes')}</Text>

            {more.length > 0 ? (
                <Disclosure title={t('setup.models.more', { n: String(more.length) })} open={moreOpen} onToggle={() => setMoreOpen(!moreOpen)}>
                    <Stack gap="md">{rows(more, 'models-more-pc-voice')}</Stack>
                </Disclosure>
            ) : null}

            {installed.length > 0 ? (
                <Disclosure title={t('setup.models.installed', { n: String(installed.length) })} open={installedOpen} onToggle={() => setInstalledOpen(!installedOpen)}>
                    <Stack gap="md">
                        {installed.length > SEARCH_ABOVE ? <SearchField value={query} onChangeText={setQuery} placeholder={t.bare('setup.models.search')} accessibilityLabel={t('setup.models.search')} /> : null}
                        {shownInstalled.map((e) => (
                            <MarkedRow
                                key={e.id}
                                kind="radio"
                                checked={selection.defaultChat === e.id}
                                disabled={disabled}
                                label={`${e.name}. ${t('setup.models.useAsDefault')}`}
                                onPress={() => onDefaultChat(e.id)}
                                name={<Text role="ui" weight="medium" dir="ltr">{e.name}</Text>}
                                chips={<><Badge label={t('setup.models.purpose.chat')} />{isNpu(e) ? <Badge label={t('setup.models.npu')} /> : null}</>}
                            >
                                <Row gap="sm" wrap>
                                    <Text role="caption" tone="secondary">{t('setup.models.status.onPc')}</Text>
                                    <Text role="caption" tone="secondary">·</Text>
                                    <Text role="caption" tone="secondary">{t('setup.models.useAsDefault')}</Text>
                                </Row>
                            </MarkedRow>
                        ))}
                    </Stack>
                </Disclosure>
            ) : null}

            <Select
                label={t('setup.models.defaultChat')}
                testID="default-chat-model"
                value={selection.defaultChat ?? ''}
                disabled={disabled || candidates.length === 0}
                placeholder={t.bare('setup.models.noChat')}
                options={candidates.map((e) => ({ value: e.id, label: `${e.name}${isNpu(e) ? ` (${t('setup.models.npu')})` : ''}` }))}
                onChange={onDefaultChat}
            />
        </Stack>
    );
}
