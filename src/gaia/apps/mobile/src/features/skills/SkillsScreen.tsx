// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate, translateDraw } from '@webui/i18n/registry';
import { createContext, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { View, type TextInput } from 'react-native';

import type { FeaturedLibrary, SkillInfo } from '@/api/client.types';
import { useGaiaClient, useLoadGate, useSkills } from '@/data';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { LoadGateView } from '@/features/states/LoadGateView';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { useReadError } from '@/features/states/WaitsForPc';
import { useWaitsForPc } from '@/state/pcReach';
import { GaiaNetworkError } from '@/api/errors';
import { PageReads, ShownAsOf } from '@/features/states/ShownAsOf';
import { technicalDetail, useT } from '@/i18n/useT';
import {
    Button,
    Disclosure,
    Divider,
    EmptyState,
    ListSkeleton,
    Ltr,
    Notice,
    Presence,
    Row,
    Screen,
    SearchField,
    Stack,
    Surface,
    Text,
    TextField, LockGroup
} from '@/ui';

import { ChipButton } from '../schedules/ChipButton';
import { RemoveSkillSheet } from './RemoveSkillSheet';
import { AddSkillsSheet, type SkillsAddSeed } from './AddSkillsSheet';
import { SettingsGroup } from './SettingsGroup';
import { SkillDescription } from './SkillDescription';

import { filterSkills, GROUPS, isGrouped, SEARCH_ABOVE, SKILLS_HOW_PARAMS, skippedName, skipReason } from './skillList';
import { useNeedsPc } from '@/features/states/useNeedsPc';

export function SkillsScreen({ onTry }: { onTry: (name: string, prompt: string) => void }) {
    const t = useT();
    return (
        <PageReads>
            <Screen scroll header={<ScreenHeader title={translateDraw(t.locale, 'settings.section.skills')} />}>
                <ShownAsOf />
                <SkillsBody onTry={onTry} />
            </Screen>
        </PageReads>
    );
}

/** Dev scenes only: opens the Add skills sheet on arrival. */
export const SeedSkillsAdd = createContext<boolean | SkillsAddSeed>(false);

/** The skills list and its add sheet, for the screen and for the Settings pane. */
export function SkillsBody({ onTry }: { onTry: (name: string, prompt: string) => void }) {
    const pc = useNeedsPc();
    const t = useT();
    const skills = useSkills();
    const gate = useLoadGate([skills]);
    const [query, setQuery] = useState('');
    const [howOpen, setHowOpen] = useState(false);
    const seed = useContext(SeedSkillsAdd);
    const [adding, setAdding] = useState(!!seed);
    const [link, setLink] = useState('');
    const typeFirst = useTypeFirst(link, t('formNeed.skillsLink'));
    const linkField = useRef<ComponentRef<typeof TextInput>>(null);
    // A fresh key remounts the sheet, so each Read starts it on its own link.
    const [read, setRead] = useState<{ key: number; link: string } | null>(null);
    const client = useGaiaClient();
    const [featured, setFeatured] = useState<FeaturedLibrary[]>([]);
    const [featuredFailure, setFeaturedFailure] = useState<unknown>(null);
    const featuredError = useReadError(featuredFailure);
    const away = useWaitsForPc();
    useEffect(() => {
        if (!client) return;
        const controller = new AbortController();
        client
            .listFeaturedSkillLibraries({ signal: controller.signal })
            .then((r) => {
                setFeatured(r.libraries);
                setFeaturedFailure(null);
            })
            .catch((err: unknown) => {
                if (!controller.signal.aborted) setFeaturedFailure(err);
            });
        return () => controller.abort();
    }, [client, away]);
    const readLink = (value: string) => {
        if (!value.trim()) {
            typeFirst.flag();
            linkField.current?.focus();
            return;
        }
        setRead((prev) => ({ key: (prev?.key ?? 0) + 1, link: value }));
        setAdding(true);
    };
    const [removing, setRemoving] = useState<string | null>(null);
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

    const all = skills.data?.skills ?? [];
    const invalid = Object.entries(skills.data?.invalid ?? {});
    const q = query.trim();
    const shown = filterSkills(all, query);
    const grouped = isGrouped(all);

    const groupOpen = (id: string, byDefault: boolean) => !!q || (openGroups[id] ?? byDefault);
    const toggleGroup = (id: string, byDefault: boolean) => () =>
        setOpenGroups((prev) => ({ ...prev, [id]: !(prev[id] ?? byDefault) }));
    const row = (s: SkillInfo) => (
        <SkillRow key={s.name} skill={s} onTry={() => onTry(s.name, t('settings.skills.tryPrompt', { name: s.name }))} onRemove={() => setRemoving(s.name)} />
    );

    return (
        <>
            <Stack gap="md" paddingX="lg" paddingY="md">
                <Text role="ui" tone="secondary">{t('settings.skills.lede')}</Text>
                <Disclosure title={t('settings.model.howItWorks')} open={howOpen} onToggle={() => setHowOpen(!howOpen)}>
                    <Text role="caption" tone="muted">{t('settings.skills.how', SKILLS_HOW_PARAMS)}</Text>
                </Disclosure>
                <Surface tone="secondary" radius="md" border padding="md">
                    <Stack gap="sm">
                        <Text role="ui" weight="medium">{t('settings.skills.link.title')}</Text>
                        {featured.length > 0 ? (
                            <Row gap="sm" wrap>
                                {featured.map((f) => (
                                    <ChipButton locked={pc}
                                        key={f.id}
                                        variant="plain"
                                        label={t('settings.skills.link.get', { name: f.name })}
                                        onPress={() => {
                                            setLink(f.url);
                                            readLink(f.url);
                                        }}
                                    />
                                ))}
                            </Row>
                        ) : null}
                        {featuredError ? (
                            <Presence show kind="height">
                                <Notice tone="danger" message={t('mobileApp.error.featuredLibrariesFailed')} detail={featuredError instanceof GaiaNetworkError ? undefined : technicalDetail(featuredError)} />
                            </Presence>
                        ) : null}
                        <LockGroup locked={pc}>
                            <Stack gap="sm">
                                <TextField locked={pc}
                                    value={link}
                                    onChangeText={setLink}
                                    url
                                    placeholder={t.bare('mobileApp.skills.linkPlaceholder', {
                                        github: isolate('GitHub', 'ltr'),
                                        skills: isolate('skills.sh', 'ltr'),
                                        zip: isolate('.zip', 'ltr'),
                                    })}
                                    accessibilityLabel={t('settings.skills.link.aria')}
                                    returnKeyType="go"
                                    onSubmitEditing={() => readLink(link)}
                                    inputRef={linkField}
                                    error={typeFirst.error}
                                    errorTone={typeFirst.tone}
                                    testID="skills-link-field"
                                />
                                <Button locked={pc} label={t('settings.skills.link.read')} variant="secondary" full onPress={() => readLink(link)} testID="skills-add" />
                            </Stack>
                        </LockGroup>
                    </Stack>
                </Surface>
                <LoadGateView gate={gate} skeleton={<ListSkeleton rows={6} />}>
                    <Stack gap="md">
                        {all.length > SEARCH_ABOVE ? (
                            <SearchField
                                value={query}
                                onChangeText={setQuery}
                                placeholder={t.bare('settings.skills.search')}
                                accessibilityLabel={t('settings.skills.search')}
                            />
                        ) : null}
                        {all.length === 0 ? <EmptyState title={t('settings.skills.none')} message={t('mobileApp.skills.emptyBody')} /> : null}
                        {q && all.length > 0 && shown.length === 0 ? (
                            <Stack gap="xs">
                                <Text tone="muted">{t('settings.skills.noMatch', { query: q })}</Text>
                                <Button label={t('settings.skills.clearSearch')} variant="ghost" size="sm" onPress={() => setQuery('')} />
                            </Stack>
                        ) : null}
                        {grouped ? (
                            GROUPS.map((g) => {
                                const rows = shown.filter((s) => s.source === g.source);
                                if (rows.length === 0 && (q || !g.empty)) return null;
                                const byDefault = g.source === 'agent-bundled' || (g.source === 'user' && rows.length > 0);
                                const open = groupOpen(g.source, byDefault);
                                return (
                                    <SettingsGroup
                                        key={g.source}
                                        title={t(g.title)}
                                        hint={t(g.note, g.params)}
                                        count={rows.length}
                                        open={open}
                                        onToggle={toggleGroup(g.source, byDefault)}
                                    >
                                        {rows.length === 0 && g.empty ? (
                                            <Text role="label" tone="muted">{t(g.empty, g.params)}</Text>
                                        ) : (
                                            rows.map((s, i) => <View key={s.name}>{i > 0 ? <Divider /> : null}{row(s)}</View>)
                                        )}
                                    </SettingsGroup>
                                );
                            })
                        ) : shown.length > 0 ? (
                            <Surface tone="primary" radius="md" border padding="md">{shown.map((s, i) => <View key={s.name}>{i > 0 ? <Divider /> : null}{row(s)}</View>)}</Surface>
                        ) : null}
                        {invalid.length > 0 ? (
                            <Stack gap="xs">
                                <Text role="label" weight="medium" tone="secondary">{t('settings.skills.skipped')}</Text>
                                {invalid.map(([path, why]) => (
                                    <Notice key={path} tone="warning" message={t(skipReason(why), { name: skippedName(path) })} />
                                ))}
                            </Stack>
                        ) : null}
                    </Stack>
                </LoadGateView>
            </Stack>
            <RemoveSkillSheet name={removing} onClose={() => setRemoving(null)} />
            <AddSkillsSheet
                key={read?.key ?? 0}
                open={adding}
                onClose={() => setAdding(false)}
                seed={read ? { read: read.link } : typeof seed === 'object' ? seed : undefined}
            />
        </>
    );
}

function SkillRow({ skill, onTry, onRemove }: { skill: SkillInfo; onTry: () => void; onRemove: () => void }) {
    const pc = useNeedsPc();
    const t = useT();
    return (
        <View style={{ paddingVertical: 9 }}>
            <Row gap="md" align="center">
                <Stack flex={1} gap="xs">
                    <Text role="ui">
                        <Ltr>{skill.name}</Ltr>
                        {skill.always_on ? <Text role="ui" tone="muted">{` · ${t('settings.skills.alwaysOn')}`}</Text> : null}
                    </Text>
                    <SkillDescription text={skill.description} />
                    {!skill.always_on || skill.source === 'user' ? (
                        <Row gap="sm" wrap>
                            {!skill.always_on ? (
                                <ChipButton variant="plain" label={t.bare('settings.skills.try')} accessibilityLabel={t('settings.skills.try')} onPress={onTry} />
                            ) : null}
                            {skill.source === 'user' ? (
                                <ChipButton locked={pc}
                                    variant="danger"
                                    label={t.bare('settings.skills.remove')}
                                    accessibilityLabel={t('settings.skills.removeAria', { name: skill.name })}
                                    onPress={onRemove}
                                    testID={`skill-remove-${skill.name}`}
                                />
                            ) : null}
                        </Row>
                    ) : null}
                </Stack>
            </Row>
        </View>
    );
}
