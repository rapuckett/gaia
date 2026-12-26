// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, View, type ScrollView } from 'react-native';

import { translateDraw, type MessageKey } from '@webui/i18n/registry';

import { LeaveDemoRow } from '@/features/demo/LeaveDemoRow';
import { leaveSettings } from '@/features/nav/settingsReturn';
import { useT } from '@/i18n/useT';
import { onHardwareKey, useHardwareKeyboard, type HardwareKey } from '@/platform/hardwareKeyboard';
import { Icon, IconButton, ListRow, Screen, SearchField, SectionHeader, Stack, Text } from '@/ui';
import { ChevronRight, X } from '@/ui/icons';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { PHONE_SETTINGS_GROUPS } from './groups';
import { lastSection, rememberSection } from './lastSection';
import { openSettings } from './openSettings';
import { SECTION_ORDER, SETTINGS_SECTIONS, type SectionId } from './sections';
import { sectionPath } from './sectionPath';
import { SettingsHeader } from './SettingsHeader';
import { searchPhoneSettings, type SettingsHit } from './settingsSearch';

/** Where a key moves the selection in the section list, as on the PC: Up and Down wrap, Home and End go to the ends. */
export function moveInSections(at: number, key: Extract<HardwareKey, 'up' | 'down' | 'home' | 'end'>, count: number): number {
    if (key === 'down') return (at + 1) % count;
    if (key === 'up') return (at - 1 + count) % count;
    return key === 'home' ? 0 : count - 1;
}

/** Where a setting lives, as the PC writes it: "Models › Model provider". */
function hitPath(hit: SettingsHit, say: (key: MessageKey) => string): string {
    return sectionPath(hit.section, say);
}

type RowView = ComponentRef<typeof View>;
type Scroller = ComponentRef<typeof ScrollView>;

/** Scrolls just enough to show the row whole inside the scroller, which already stops above the home indicator. */
function reveal(scroller: Scroller | null, row: RowView | undefined) {
    // Test renderers and old web builds lack the inner view; there is nothing to scroll there.
    const inner = scroller?.getInnerViewRef?.();
    if (!scroller || !inner || !row) return;
    row.measureLayout(inner, (_x, top, _w, height) => {
        scroller.measureInWindow((_vx, viewTop, _vw, viewHeight) => {
            inner.measureInWindow((_ix, innerTop) => {
                const offset = viewTop - innerTop;
                const margin = 8;
                const next = top - margin < offset ? top - margin : top + height + margin > offset + viewHeight ? top + height + margin - viewHeight : offset;
                if (next !== offset) scroller.scrollTo({ y: Math.max(0, next), animated: true });
            });
        });
    });
}

/**
 * The settings sections. With a hardware keyboard the current section (opened last) is filled, and the arrows, Home and End move
 * a focus outline over the rows; Enter or Space opens the outlined one, which becomes current. Touch-only use shows neither.
 */
export function SettingsListScreen({ initialSection, initialQuery = '' }: { initialSection?: SectionId; initialQuery?: string } = {}) {
    const t = useT();
    const router = useRouter();
    const close = () => leaveSettings(router);
    const keyboard = useHardwareKeyboard();
    const focused = useIsFocused();
    // Android's system back leaves Settings the same way as Close.
    useEffect(() => {
        if (!focused) return;
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            leaveSettings(router);
            return true;
        });
        return () => sub.remove();
    }, [focused, router]);
    const [selected, setSelected] = useState<SectionId>(() => initialSection ?? lastSection() ?? SECTION_ORDER[0]);
    const [outlined, setOutlined] = useState<SectionId | null>(null);
    const [query, setQuery] = useState(initialQuery);
    const searching = query.trim() !== '';
    const hits = searching ? searchPhoneSettings(query, t.locale) : [];
    const scrollRef = useRef<Scroller>(null);
    const rows = useRef<Partial<Record<SectionId, RowView>>>({});
    const open = (id: SectionId) => {
        rememberSection(id);
        setSelected(id);
        openSettings(id);
    };
    const pick = (hit: SettingsHit) => {
        setQuery('');
        rememberSection(hit.section);
        setSelected(hit.section);
        openSettings(hit.section, hit.target, undefined, undefined, hit.provider);
    };
    const latest = useRef({ selected, outlined, open });
    useEffect(() => {
        latest.current = { selected, outlined, open };
    });

    // Only while this list shows and a hardware keyboard is in use; touch use never captures a key.
    useEffect(() => {
        // The arrows, Enter and Space belong to the search field while it is in use.
        if (!keyboard || !focused || searching) return;
        return onHardwareKey((key) => {
            const at = SECTION_ORDER.indexOf(latest.current.outlined ?? latest.current.selected);
            if (key === 'enter' || key === 'space') {
                const id = SECTION_ORDER[at];
                latest.current.outlined = id;
                setOutlined(id);
                latest.current.open(id);
                return;
            }
            const to = SECTION_ORDER[moveInSections(at, key, SECTION_ORDER.length)];
            // Ahead of the render, so a held key's repeats each move one row.
            latest.current.outlined = to;
            setOutlined(to);
            reveal(scrollRef.current, rows.current[to]);
        });
    }, [keyboard, focused, searching]);

    return (
        <Screen
            scroll
            scrollRef={scrollRef}
            keyboard="avoid"
            header={
                <>
                    <SettingsHeader title={translateDraw(t.locale, 'settings.title')} end={<IconButton icon={X} label={t('settings.close')} onPress={close} />} />
                    <Stack paddingX="lg" paddingY="sm">
                        <SearchField
                            value={query}
                            onChangeText={setQuery}
                            onSubmitEditing={() => hits[0] && pick(hits[0])}
                            placeholder={t.bare('settings.search.placeholder')}
                            accessibilityLabel={t('settings.search')}
                            testID="settings-search"
                        />
                    </Stack>
                </>
            }
        >
            {searching ? (
                hits.length === 0 ? (
                    <Stack paddingX="lg" paddingY="md">
                        <Text role="label" tone="secondary" accessibilityRole="alert" testID="settings-search-none">
                            {t('settings.search.none', { query: query.trim() })}
                        </Text>
                    </Stack>
                ) : (
                    hits.map((hit) => (
                        <ListRow
                            key={`${hit.section}:${hit.label}`}
                            testID={`settings-hit-${hit.label}`}
                            title={translateDraw(t.locale, hit.label, hit.params)}
                            accessibilityLabel={hit.setting ? [t(hit.label, hit.params), hitPath(hit, t.bare)].filter(Boolean).join(', ') : t(hit.label, hit.params)}
                            titleMaxScale={TITLE_MAX_FONT_SCALE}
                            subtitle={hit.setting ? hitPath(hit, t.bare) : undefined}
                            trailing={<Icon icon={ChevronRight} size="sm" tone="muted" />}
                            onPress={() => pick(hit)}
                        />
                    ))
                )
            ) : null}
            {searching ? null : <LeaveDemoRow />}
            {searching ? null : PHONE_SETTINGS_GROUPS.map((group) => (
                <View key={group.id}>
                    {/* A one-row group gets a gap, not a heading repeating its name. */}
                    {group.sections.length > 1 ? <SectionHeader title={t.bare(group.label)} /> : <Stack paddingY="sm" />}
                    {group.sections.map((id) => {
                        const { titleKey, icon } = SETTINGS_SECTIONS[id];
                        return (
                            <View
                                key={id}
                                collapsable={false}
                                ref={(node) => {
                                    if (node) rows.current[id] = node;
                                    else delete rows.current[id];
                                }}
                            >
                                <ListRow
                                    testID={`settings-section-${id}`}
                                    title={translateDraw(t.locale, titleKey)}
                                    accessibilityLabel={t(titleKey)}
                                    titleMaxScale={TITLE_MAX_FONT_SCALE}
                                    leading={<Icon icon={icon} tone="secondary" />}
                                    trailing={<Icon icon={ChevronRight} size="sm" tone="muted" />}
                                    selected={keyboard && selected === id}
                                    keyboardFocus={keyboard && outlined === id}
                                    onPress={() => {
                                        setOutlined(null);
                                        open(id);
                                    }}
                                />
                            </View>
                        );
                    })}
                </View>
            ))}
        </Screen>
    );
}
