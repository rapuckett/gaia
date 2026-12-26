// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { formatSize, ltrIn } from '@webui/components/setup/format';
import { chatRows } from '@webui/components/setup/jobModels.core';
import {
    canCreateImages, catalogOf, imageChoices, isEmbedding, isNpu, isOptional, isVision, pickChat, pickImage, pickVision, resolveVision,
    sdxlOf, toggle, VISION_NONE, visionOffOnNpu, type Selection,
} from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupPlan } from '@webui/types';

import { PcVoiceGroup } from '@/features/voice/PcVoiceGroup';
import { useLocaleCode, useT } from '@/i18n/useT';
import { Badge, Card, Disclosure, Pressable, Row, Stack, Text } from '@/ui';
import { joinLines } from '@/ui/text/catalogForms';

import { MarkedRow, ModelRadio, SupportBadge, Warn } from './ModelRows';
import { onDiskKey } from './modelsView';

function Job({ title, children }: { title: string; children: ReactNode }) {
    return (
        <Stack gap="sm">
            <Text role="ui" weight="semibold" accessibilityRole="header">{title}</Text>
            {children}
        </Stack>
    );
}

function Hint({ children }: { children: string }) {
    return <Text role="caption" tone="secondary">{children}</Text>;
}

/** A job's checkbox: a model or an extra, with its size and note. */
function CheckJob({ label, note, size, checked, disabled, warning, chips, onChange }: {
    label: string;
    note: string;
    size: string;
    checked: boolean;
    disabled?: boolean;
    warning?: string | null;
    chips?: ReactNode;
    onChange: (on: boolean) => void;
}) {
    return (
        <MarkedRow
            kind="checkbox"
            checked={checked}
            disabled={disabled}
            label={label}
            description={joinLines([size, note, warning].filter((x): x is string => !!x), '. ')}
            onPress={() => onChange(!checked)}
            name={<Text role="ui" weight="medium" dir="ltr">{label}</Text>}
            chips={chips}
        >
            <Text role="caption" tone="secondary" dir="ltr">{size}</Text>
            <Text role="caption" tone="secondary">{note}</Text>
            {warning ? <Warn message={warning} /> : null}
        </MarkedRow>
    );
}

/** One way to create images: a model already on the server, SDXL-Turbo, or none. */
function ImageChoice({ label, size, checked, disabled, onPick }: { label: string; size?: string; checked: boolean; disabled?: boolean; onPick: () => void }) {
    return (
        <MarkedRow
            kind="radio"
            checked={checked}
            disabled={disabled}
            label={label}
            description={size}
            onPress={onPick}
            name={<Text role="ui" weight="medium" dir="ltr">{label}</Text>}
        >
            {size ? <Text role="caption" tone="secondary" dir="ltr">{size}</Text> : null}
        </MarkedRow>
    );
}

/** Models by the job they do; picking the chat model updates the jobs that depend on it. */
export function JobModels({ plan, selection, onSelection, disabled }: {
    plan: SetupPlan;
    selection: Selection;
    onSelection: (selection: Selection) => void;
    disabled?: boolean;
}) {
    const t = useT();
    const locale = useLocaleCode();
    const catalog = catalogOf(plan);
    const [showVision, setShowVision] = useState(false);
    const [showUntested, setShowUntested] = useState(false);
    const chat = catalog.find((e) => e.id === selection.defaultChat);
    const onNpu = !!chat && isNpu(chat);
    const { verified, untested, untestedPicked } = chatRows(catalog, selection.defaultChat);
    const visionPick = resolveVision(catalog, selection);
    const builtIn = !!chat?.reads_images;
    const visionRows = catalog.filter((e) => isVision(e) && e.id !== chat?.id);
    const embedder = catalog.find(isEmbedding);
    const extra = (role: string) => catalog.find((e) => isOptional(e) && e.roles.includes(role as never));
    const remote = !!plan.lemonade?.remote;
    const sizeOf = (e: SetupCatalogEntry) =>
        e.downloaded ? t(onDiskKey(remote))
            : e.size_gb === 0 ? t('setup.models.status.found')
            : e.size_gb != null ? ltrIn(locale, formatSize(e.size_gb))
                : t('setup.contents.sizeOnDownload');
    const set = (id: string, on: boolean) => onSelection(toggle(selection, catalog, id, on));
    const chooseChat = (id: string) => onSelection(pickChat(selection, catalog, id));
    const chooseVision = (id: string | null) => onSelection(pickVision(selection, catalog, id));
    const speech = extra('speech');
    const voice = extra('voice');
    const images = sdxlOf(catalog);
    const onServer = imageChoices(catalog);
    const chooseImage = (id: string | null, sdxlOn = false) => onSelection(pickImage(selection, catalog, id, sdxlOn));
    const imagesAllowed = canCreateImages(chat);
    const name = chat?.name ?? '';

    return (
        <Stack gap="lg">
            <Job title={t('setup.job.chat')}>
                <Hint>{t('setup.job.verifiedNote')}</Hint>
                {verified.map((e) => (
                    <ModelRadio key={e.id} entry={e} checked={e.id === selection.defaultChat} recommended={e.id === plan.recommended_model} disabled={disabled} remote={remote} onPick={() => chooseChat(e.id)} />
                ))}
                {untested.length > 0 ? (
                    <Disclosure
                        title={t('setup.job.showUntested', { n: String(untested.length) })}
                        open={showUntested || untestedPicked}
                        onToggle={() => setShowUntested(!(showUntested || untestedPicked))}
                        testID="untested-fold"
                    >
                        <Stack gap="sm">
                            <Hint>{t('setup.job.untestedNote')}</Hint>
                            <View accessibilityRole="radiogroup" accessibilityLabel={t('setup.job.untestedLabel')} style={{ gap: 8 }}>
                                {untested.map((e) => (
                                    <ModelRadio key={e.id} entry={e} checked={e.id === selection.defaultChat} recommended={false} disabled={disabled} remote={remote} onPick={() => chooseChat(e.id)} />
                                ))}
                            </View>
                        </Stack>
                    </Disclosure>
                ) : null}
                {untestedPicked ? <Warn message={t('setup.job.untestedPicked')} /> : null}
            </Job>

            <Job title={t('setup.job.vision')}>
                {visionOffOnNpu(chat) ? (
                    <Hint>{t('setup.job.visionOffNpu', { name })}</Hint>
                ) : builtIn ? (
                    <Card>
                        <Stack gap="xs">
                            <Text dir="ltr">{t('setup.job.visionBuiltIn', { name })}</Text>
                            <Text role="caption" tone="success">{t('setup.job.nothingMore')}</Text>
                            <Pressable inline hugHeight onPress={() => setShowVision((v) => !v)} aria-expanded={showVision}>
                                <Text role="label" tone="accent">
                                    {showVision ? t('setup.job.hideVision') : t('setup.job.otherVision')}
                                </Text>
                            </Pressable>
                        </Stack>
                    </Card>
                ) : (
                    <Hint>{t(chat?.vision_label ? 'setup.job.visionUntested' : 'setup.job.visionNeeded', { name })}</Hint>
                )}
                {!onNpu && (!builtIn || showVision) ? (
                    <Stack gap="sm">
                        {visionRows.map((e) => (
                            <ModelRadio key={e.id} entry={e} checked={visionPick === e.id} recommended={!builtIn && e.gaia_model && e.support === 'verified'} disabled={disabled} remote={remote} onPick={() => chooseVision(e.id)} />
                        ))}
                        <MarkedRow
                            kind="radio"
                            checked={builtIn ? visionPick === chat?.id : visionPick === null}
                            disabled={disabled}
                            label={builtIn ? t('setup.job.useChatForVision') : t('setup.job.skipVision')}
                            description={visionPick === null && !builtIn ? t('setup.job.skipVisionNote') : undefined}
                            onPress={() => chooseVision(builtIn ? null : VISION_NONE)}
                            name={<Text role="ui" weight="medium">{builtIn ? t('setup.job.useChatForVision') : t('setup.job.skipVision')}</Text>}
                        >
                            {visionPick === null && !builtIn ? <Warn message={t('setup.job.skipVisionNote')} /> : null}
                        </MarkedRow>
                    </Stack>
                ) : null}
            </Job>

            {embedder ? (
                <Job title={t('setup.job.documents')}>
                    <CheckJob
                        label={embedder.name}
                        note={t('setup.models.line.documents')}
                        size={sizeOf(embedder)}
                        checked={selection.ticked.has(embedder.id)}
                        disabled={disabled}
                        warning={selection.ticked.has(embedder.id) ? null : t('setup.job.documentsOff')}
                        chips={<><Badge label={t('setup.models.recommended')} tone="accent" /><SupportBadge entry={embedder} /></>}
                        onChange={(on) => set(embedder.id, on)}
                    />
                </Job>
            ) : null}

            <Job title={t('setup.job.extras')}>
                <Hint>{t('setup.job.extrasNote')}</Hint>
                {images && onServer.length === 0 ? (
                    <CheckJob
                        label={t('setup.job.images')}
                        note={t('setup.job.imagesNote')}
                        size={sizeOf(images)}
                        checked={selection.ticked.has(images.id)}
                        disabled={disabled || !imagesAllowed}
                        warning={imagesAllowed ? null : t('setup.job.imagesBlocked', { name })}
                        onChange={(on) => set(images.id, on)}
                    />
                ) : null}
            </Job>

            {speech || voice ? (
                <PcVoiceGroup testID="setup-pc-voice">
                    {speech ? <CheckJob label={t('setup.job.speech')} note={t('setup.job.speechNote')} size={sizeOf(speech)} checked={selection.ticked.has(speech.id)} disabled={disabled} onChange={(on) => set(speech.id, on)} /> : null}
                    {voice ? <CheckJob label={t('setup.job.voice')} note={t('setup.job.voiceNote')} size={sizeOf(voice)} checked={selection.ticked.has(voice.id)} disabled={disabled} onChange={(on) => set(voice.id, on)} /> : null}
                </PcVoiceGroup>
            ) : null}

            {onServer.length > 0 ? (
                <Job title={t('setup.job.images')}>
                    <Hint>{imagesAllowed ? t('setup.job.imagesOnServer') : t('setup.job.imagesBlocked', { name })}</Hint>
                    <View accessibilityRole="radiogroup" accessibilityLabel={t('setup.job.images')} style={{ gap: 8 }}>
                        {onServer.map((e) => (
                            <ImageChoice key={e.id} label={e.name} size={t(onDiskKey(remote))} checked={selection.image === e.id} disabled={disabled || !imagesAllowed} onPick={() => chooseImage(e.id)} />
                        ))}
                        {images ? (
                            <ImageChoice label={images.name} size={sizeOf(images)} checked={!selection.image && selection.ticked.has(images.id)} disabled={disabled || !imagesAllowed} onPick={() => chooseImage(null, true)} />
                        ) : null}
                        <ImageChoice label={t('setup.job.imagesOff')} checked={!selection.image && !(images && selection.ticked.has(images.id))} disabled={disabled || !imagesAllowed} onPick={() => chooseImage(null)} />
                    </View>
                </Job>
            ) : null}

            <WhatYouGet plan={plan} selection={selection} />
        </Stack>
    );
}

/** The result of every choice above, in plain words. */
export function WhatYouGet({ plan, selection }: { plan: SetupPlan; selection: Selection }) {
    const t = useT();
    const catalog = catalogOf(plan);
    const name = (id: string | null | undefined) => catalog.find((e) => e.id === id)?.name ?? id ?? t('setup.get.off');
    const ticked = (role: string) => catalog.find((e) => isOptional(e) && !e.image_choice && e.roles.includes(role as never) && selection.ticked.has(e.id));
    const embedder = catalog.find((e) => isEmbedding(e) && selection.ticked.has(e.id));
    const chat = catalog.find((e) => e.id === selection.defaultChat);
    const vision = resolveVision(catalog, selection);
    const voice = [ticked('speech') && t('setup.job.speech'), ticked('voice') && t('setup.job.voice')].filter(Boolean).join(', ');
    const rows: [string, string, boolean][] = [
        [t('setup.job.chat'), name(selection.defaultChat), true],
        [t('setup.job.vision'), visionOffOnNpu(chat) ? t('setup.get.offNpu') : vision ? name(vision) : t('setup.get.off'), true],
        [t('setup.job.documents'), embedder ? embedder.name : t('setup.get.off'), true],
        [t('setup.get.voice'), voice || t('setup.get.off'), false],
        [t('setup.job.images'), !canCreateImages(chat) ? t('setup.get.notAvailable') : selection.image ? name(selection.image) : ticked('image_creation') ? t('setup.get.on') : t('setup.get.off'), false],
    ];
    return (
        <Card accessibilityLabel={t('setup.get.title')}>
            <Stack gap="sm">
                <Text role="ui" weight="semibold" accessibilityRole="header">{t('setup.get.title')}</Text>
                {rows.map(([label, value, model]) => (
                    <Row key={label} gap="sm" justify="between" align="start">
                        <Stack flex={1}>
                            <Text role="label" tone="secondary">{label}</Text>
                        </Stack>
                        <Stack flex={1} align="end">
                            <Text role="label" dir={model ? 'ltr' : undefined}>{value}</Text>
                        </Stack>
                    </Row>
                ))}
            </Stack>
        </Card>
    );
}
