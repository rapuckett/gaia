// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useT } from '@/i18n/useT';
import { Button, Card, ChoiceList, Disclosure, Icon, Ltr, Notice, Presence, Row, ScrollBox, Stack, Switch, Text, FirstLine } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { CircleCheck, Cpu, Sparkles, Square } from '@/ui/icons';

import { PcOnlyNotice } from '../../settings/PcOnlyNotice';
import { focusNode } from '../../setup/setupScroll';
import { useRevealOnMount } from '../revealNotice';
import { SensitiveReveal, sensitiveName } from '../SensitiveReveal';
import type { MemoryPaneProps } from '../tabs';
import { useProfileRun, type LogLine, type ProfileKind } from './useProfileRun';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const COPY = {
    discovery: { title: 'mobileApp.mem.disc.title', desc: 'mem.disc.desc', run: 'mem.disc.run', saved: 'mem.disc.saved', empty: 'mem.disc.empty', icon: Cpu },
    inference: { title: 'mem.inf.title', desc: 'mobileApp.mem.inf.desc', run: 'mem.inf.run', saved: 'mem.inf.saved', empty: 'mem.inf.empty', icon: Sparkles },
} as const;

// The PC's scan log box is 200 px tall.
const LOG_MAX_HEIGHT = 200;

/** The dev gallery starts a run, and can save or show its result, without a tap. */
export const ProfileDevContext = createContext<{ kind: ProfileKind; save?: boolean; reveal?: boolean } | null>(null);

export function Log({ lines, running }: { lines: LogLine[]; running: boolean }) {
    return (
        <ScrollBox maxHeight={LOG_MAX_HEIGHT} hint stickToEnd settleKey={running ? undefined : 'ended'} testID="profile-log">
            <Stack gap="xs">
                {lines.map((line, i) => (
                    <Text key={i} role="caption" tone={line.kind === 'error' ? 'danger' : line.kind === 'finding' ? 'primary' : 'muted'} dir={line.server ? 'ltr' : undefined}>
                        {line.server ? isolate(line.text, 'ltr') : line.text}
                    </Text>
                ))}
            </Stack>
        </ScrollBox>
    );
}

export function ProfileCard({ kind, notify }: { kind: ProfileKind; notify: MemoryPaneProps['notify'] }) {
    const pc = useNeedsPc();
    const t = useT();
    const copy = COPY[kind];
    const run = useProfileRun(kind, notify);
    // Only a device the PC doesn't allow to scan is refused; an allowed phone runs it.
    const pinned = useDeviceRefused('GET', kind === 'discovery' ? ENDPOINTS.memoryStreamDiscovery : ENDPOINTS.memoryStreamInference);
    const [includeBrowser, setIncludeBrowser] = useState(false);
    const [detailOpen, setDetailOpen] = useState(false);
    const { phase, logs, items, detail, consentOff, savedCount } = run;
    const dev = useContext(ProfileDevContext);
    const auto = useRef(dev?.kind === kind);
    const autoSaved = useRef(false);
    const autoRevealed = useRef(false);
    const { begin, save, reveal } = run;
    const savedRef = useRef<ComponentRef<typeof View>>(null);
    const listRef = useRef<ComponentRef<typeof View>>(null);
    const [pickFlag, setPickFlag] = useState(false);
    useRevealOnMount(savedRef, phase === 'done' && savedCount !== null);
    useEffect(() => {
        if (!auto.current) return;
        auto.current = false;
        void begin(false);
    }, [begin]);
    useEffect(() => {
        if (dev?.kind !== kind || !dev.save || phase !== 'review' || items.length === 0 || autoSaved.current) return;
        autoSaved.current = true;
        void save();
    }, [dev, kind, phase, items.length, save]);
    useEffect(() => {
        if (dev?.kind !== kind || !dev.reveal || phase !== 'review' || autoRevealed.current) return;
        autoRevealed.current = true;
        items.forEach((item, i) => {
            if (item.sensitive) reveal(i);
        });
    }, [dev, kind, phase, items, reveal]);
    const busy = phase === 'running' || phase === 'saving';
    const kept = items.filter((item) => item.checked).length;
    const needPick = pickFlag && kept === 0;
    const saveSelected = () => {
        if (kept === 0) {
            setPickFlag(true);
            focusNode(listRef.current);
            return;
        }
        setPickFlag(false);
        void run.save();
    };
    const reviewing = phase === 'review' || phase === 'saving' || phase === 'done';
    const locked = phase === 'saving' || phase === 'done';

    return (
        <Card padding="lg" testID={`profile-${kind}`}>
            <Stack gap="md">
                <Row align="start" gap="sm" accessibilityRole="header">
                    <FirstLine maxScale={TITLE_MAX_FONT_SCALE}>
                        <Icon icon={copy.icon} size="md" tone="secondary" />
                    </FirstLine>
                    <Stack flex={1}>
                        <Text role="body" weight="semibold" maxScale={TITLE_MAX_FONT_SCALE}>
                            {t(copy.title)}
                        </Text>
                    </Stack>
                </Row>
                <Text tone="secondary">{t(copy.desc)}</Text>
                {kind === 'inference' && !pinned ? (
                    <>
                        <Text role="caption" tone="muted">
                            {t('mobileApp.mem.inf.note')}
                        </Text>
                        <Switch locked={pc} label={t('mem.inf.browser')} value={includeBrowser} onValueChange={setIncludeBrowser} disabled={busy} testID="profile-browser" />
                    </>
                ) : null}
                {pinned ? <PcOnlyNotice testID={`profile-${kind}-pc-only`} /> : null}
                {pinned ? null : (
                    <Row gap="sm" wrap stack>
                        <Button locked={pc}
                            label={t.bare(phase === 'running' ? 'mem.running' : copy.run)}
                            accessibilityLabel={t(phase === 'running' ? 'mem.running' : copy.run)}
                            variant="primary"
                            busy={phase === 'running'}
                            disabled={busy}
                            onPress={() => void run.begin(includeBrowser)}
                            testID={`profile-${kind}-run`}
                        />
                        {phase === 'running' ? (
                            <Button locked={pc} label={t.bare('composer.stop')} accessibilityLabel={t('composer.stop')} variant="ghost" icon={Square} onPress={run.stop} testID={`profile-${kind}-stop`} />
                        ) : null}
                    </Row>
                )}

                {consentOff ? <Notice tone="info" message={t('mobileApp.mem.log.noConsent')} testID={`profile-${kind}-consent-off`} /> : null}
                {logs.length > 0 ? <Log lines={logs} running={phase === 'running'} /> : null}
                {detail ? (
                    <Disclosure title={t('prompt.technicalDetails')} open={detailOpen} onToggle={() => setDetailOpen((open) => !open)}>
                        <Ltr>{detail}</Ltr>
                    </Disclosure>
                ) : null}

                {reviewing && items.length > 0 ? (
                    <Stack gap="sm" testID={`profile-${kind}-review`}>
                        <Text role="label" weight="semibold" accessibilityRole="header">
                            {t('mem.review.title')}
                        </Text>
                        {needPick ? <Presence show kind="height"><Notice tone="warning" message={t('formNeed.pickItem')} testID={`profile-${kind}-pick-needed`} /></Presence> : null}
                        <View ref={listRef} collapsable={false}>
                        <ChoiceList
                            multiple
                            value={items.flatMap((item, i) => (item.checked ? [String(i)] : []))}
                            onChange={(next) => {
                                if (locked) return;
                                items.forEach((item, i) => {
                                    if (next.includes(String(i)) !== item.checked) run.setChecked(i);
                                });
                            }}
                            options={items.map((item, i) => {
                                // Hidden text is never rendered or labeled, so a screen reader can't read it either.
                                const hidden = item.sensitive && !item.revealed;
                                return {
                                    value: String(i),
                                    label: hidden ? sensitiveName(t) : item.content,
                                    description: isolate(`${item.tag} · ${Math.round(item.confidence * 100)}%`, 'ltr'),
                                    accessory: hidden ? <SensitiveReveal onReveal={() => run.reveal(i)} testID={`profile-${kind}-reveal-${i}`} /> : undefined,
                                };
                            })}
                            accessibilityLabel={t('mem.review.title')}
                            testID={`profile-${kind}-items`}
                        />
                        </View>
                        <Row gap="md" wrap stack>
                            <Button
                                label={t.bare('mem.review.selectAll')}
                                accessibilityLabel={t('mem.review.selectAll')}
                                variant="ghost"
                                size="sm"
                                disabled={locked}
                                onPress={() => run.setChecked('all')}
                            />
                            <Button label={t.bare('mem.review.none')} accessibilityLabel={t('mem.review.none')} variant="ghost" size="sm" disabled={locked} onPress={() => run.setChecked('none')} />
                        </Row>
                        {/* Once saved, the notice replaces Save, so it shows where the person tapped. */}
                        {phase === 'done' && savedCount !== null ? (
                            <View ref={savedRef} collapsable={false}>
                                <Notice tone="success" message={t(copy.saved, { n: savedCount })} testID={`profile-${kind}-saved`} />
                            </View>
                        ) : (
                            <Button locked={pc}
                                label={t.bare(phase === 'saving' ? 'mem.saving' : 'mem.review.saveSelected', { n: kept })}
                                accessibilityLabel={t(phase === 'saving' ? 'mem.saving' : 'mem.review.saveSelected', { n: kept })}
                                variant="primary"
                                full
                                busy={phase === 'saving'}
                                disabled={locked}
                                onPress={saveSelected}
                                testID={`profile-${kind}-save`}
                            />
                        )}
                    </Stack>
                ) : null}

                {phase === 'review' && items.length === 0 ? (
                    <Row align="start" gap="sm" testID={`profile-${kind}-empty`}>
                        <FirstLine>
                            <Icon icon={CircleCheck} size="sm" tone="muted" />
                        </FirstLine>
                        <Text tone="muted">{t(copy.empty)}</Text>
                    </Row>
                ) : null}
                {run.sheet}
            </Stack>
        </Card>
    );
}
