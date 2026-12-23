// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import type { ComponentType } from 'react';

import { LOCALES, localeOptionLabel, type MessageKey } from '@webui/i18n/registry';
import { APP_HELP_RENDER, isAppControlId, isAppHelpPayload, placeFor, type AppControlId, type AppPage } from '@webui/utils/appHelp';

import { GaiaApiError } from '@/api/errors';
import { useMemorySettings, useUpdateMemorySettings } from '@/data';
import { openLibrary } from '@/features/nav/libraryEntry';
import { SETTINGS_SECTIONS, type SectionId } from '@/features/settings/sections';
import { openSettings } from '@/features/settings/openSettings';
import { PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { describeHttpFailure, useLocaleCode, useT } from '@/i18n/useT';
import { pickLanguage } from '@/state/languageSwitch';
import { Row, SegmentedControl, Select, SmallButton, Stack, Surface, Switch, Text, useAppearance } from '@/ui';
import { Brain, Clock, FileText, Settings, Sparkles } from '@/ui/icons';
import type { LucideIcon } from '@/ui/icons';

import { UnsupportedCard } from './UnsupportedCard';

const PAGES: Record<AppPage | 'skills', { label: MessageKey; icon: LucideIcon; route: '/memory' | '/schedules' | '/skills' | null }> = {
    memory: { label: 'appHelp.open.memory', icon: Brain, route: '/memory' },
    documents: { label: 'appHelp.open.documents', icon: FileText, route: null },
    schedules: { label: 'appHelp.open.schedules', icon: Clock, route: '/schedules' },
    skills: { label: 'appHelp.open.skills', icon: Sparkles, route: '/skills' },
};

const SCHEMES: { value: 'light' | 'dark' | 'system'; label: MessageKey }[] = [
    { value: 'light', label: 'settings.theme.light' },
    { value: 'dark', label: 'settings.theme.dark' },
    { value: 'system', label: 'settings.theme.system' },
];

/** The anchor name inside a desktop `[data-settings-target="…"]` selector. */
function anchorOf(selector: string | undefined): string | undefined {
    return selector?.match(/data-settings-target="([^"]+)"/)?.[1];
}

/** The label and action for one place id; null for an id the phone has no screen for. */
function usePlace(placeId: string): { label: string; icon: LucideIcon; go: () => void } | null {
    const t = useT();
    const router = useRouter();
    const place = placeFor(placeId);
    if (!place) return null;
    if ('page' in place) {
        const page = PAGES[place.page];
        return { label: t(page.label), icon: page.icon, go: () => (page.route ? router.push(page.route) : openLibrary(router)) };
    }
    const { section, target, provider } = place;
    // The PC's Settings › Abilities › Skills is the phone's own Skills screen.
    if (section === 'skills') return { label: t(PAGES.skills.label), icon: PAGES.skills.icon, go: () => router.push('/skills') };
    if (!(section in SETTINGS_SECTIONS)) return null;
    const id = section as SectionId;
    return {
        label: t.compose((say) => say('failedTurn.openSettings', { tab: say(`settings.section.${id}`) })),
        icon: Settings,
        go: () => openSettings(id, anchorOf(target), undefined, undefined, provider),
    };
}

function OpenButton({ placeId }: { placeId: string }) {
    const place = usePlace(placeId);
    if (!place) return null;
    return <SmallButton label={place.label} icon={place.icon} onPress={place.go} testID={`app-help-open-${placeId}`} />;
}

/** The quiet line under a control naming where the setting lives. */
function HomeLink({ placeId }: { placeId: string }) {
    const place = usePlace(placeId);
    if (!place) return null;
    return <SmallButton variant="plain" label={place.label} onPress={place.go} testID={`app-help-home-${placeId}`} />;
}

function MemoryControl() {
    const t = useT();
    const settings = useMemorySettings();
    const update = useUpdateMemorySettings();
    const refused = [settings.error, update.error].some((e) => e instanceof GaiaApiError && e.status === 403);
    const loadFailed = settings.error && !refused ? describeHttpFailure(settings.error, t) : null;
    const saveFailed = update.error && !refused && !loadFailed ? describeHttpFailure(update.error, t) : null;
    return (
        <Stack gap="xs">
            <Switch
                label={t('settings.memory.remember')}
                value={settings.data?.memory_enabled ?? false}
                disabled={!settings.data || update.isPending || refused}
                dimSwitchOnly
                onValueChange={(on) => update.mutate({ memory_enabled: on })}
                testID="app-help-memory"
            />
            {refused ? <PcOnlyNotice testID="app-help-memory-pc-only" /> : null}
            {loadFailed ? (
                <Stack gap="xs">
                    <Text role="label" tone="danger" accessibilityRole="alert">{t('mobileApp.plain.appHelp.memory.loadFailed')}</Text>
                    {loadFailed.detail ? <Text role="caption" tone="muted" dir="ltr" align="ltr" selectable>{loadFailed.detail}</Text> : null}
                    <Row gap="sm"><SmallButton variant="plain" label={t('mem.retry')} onPress={() => void settings.refetch()} disabled={settings.isFetching} testID="app-help-memory-retry" /></Row>
                </Stack>
            ) : null}
            {saveFailed ? (
                <Stack gap="xs">
                    <Text role="label" tone="danger" accessibilityRole="alert">{t('mobileApp.plain.appHelp.memory.saveFailed')}</Text>
                    {saveFailed.detail ? <Text role="caption" tone="muted" dir="ltr" align="ltr" selectable>{saveFailed.detail}</Text> : null}
                </Stack>
            ) : null}
        </Stack>
    );
}

function AppearanceControl() {
    const t = useT();
    const { scheme, setScheme } = useAppearance();
    return (
        <Stack gap="xs">
            <Text role="label" weight="medium" tone="secondary">{t('settings.appearance')}</Text>
            <SegmentedControl
                options={SCHEMES.map((s) => ({ value: s.value, label: t.bare(s.label), accessibilityLabel: t(s.label) }))}
                value={scheme}
                onChange={(v) => setScheme(v as typeof scheme)}
                accessibilityLabel={t('settings.appearance')}
            />
        </Stack>
    );
}

function LanguageControl() {
    const t = useT();
    const locale = useLocaleCode();
    return (
        <Select
            label={t('settings.language')}
            value={locale}
            options={LOCALES.map(({ meta }) => ({ value: meta.code, label: localeOptionLabel(meta) }))}
            onChange={(code) => {
                pickLanguage(code);
            }}
        />
    );
}

function ResourceUsageControl() {
    const t = useT();
    const { showResources, setShowResources } = useAppearance();
    return <Switch label={t('resources.settings')} value={showResources} onValueChange={setShowResources} />;
}

/** The only settings the chat may draw; an id missing here draws nothing. */
const CONTROLS: Record<AppControlId, { Control: ComponentType; home: string }> = {
    memory: { Control: MemoryControl, home: 'settings.memory' },
    appearance: { Control: AppearanceControl, home: 'settings.general' },
    language: { Control: LanguageControl, home: 'settings.general' },
    resource_usage: { Control: ResourceUsageControl, home: 'settings.general' },
};

/** The `app_help` card: the settings and ways into the app that match what was asked. The payload names ids only; every label and action comes from the tables here. */
export function AppHelpCard({ data }: { data: unknown }) {
    const t = useT();
    if (!isAppHelpPayload(data)) return <UnsupportedCard variant="invalid" render={APP_HELP_RENDER} data={data} />;
    const controls: AppControlId[] = [];
    const opens: string[] = [];
    for (const item of data.items) {
        if ('setting' in item) {
            if (isAppControlId(item.setting) && !controls.includes(item.setting)) controls.push(item.setting);
        } else if (placeFor(item.open) && !opens.includes(item.open)) {
            opens.push(item.open);
        }
    }
    if (controls.length === 0 && opens.length === 0) return <UnsupportedCard variant="invalid" render={APP_HELP_RENDER} data={data} />;
    return (
        <Surface tone="card" radius="md" border padding="md" testID="card-app-help">
            <Stack gap="md" accessibilityLabel={t('appHelp.label')} accessibilityRole="summary">
                {controls.map((id, at) => {
                    const { Control, home } = CONTROLS[id];
                    // One link per place: under the last control that lives there.
                    const linked = !opens.includes(home) && !controls.slice(at + 1).some((next) => CONTROLS[next].home === home);
                    return (
                        <Stack key={id} gap="xs">
                            <Control />
                            {linked ? <HomeLink placeId={home} /> : null}
                        </Stack>
                    );
                })}
                {opens.length > 0 ? (
                    <Row gap="sm" wrap stack>
                        {opens.map((id) => <OpenButton key={id} placeId={id} />)}
                    </Row>
                ) : null}
            </Stack>
        </Surface>
    );
}
