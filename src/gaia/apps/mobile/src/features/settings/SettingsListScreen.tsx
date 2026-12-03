// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { View, type ScrollView } from 'react-native';

import { useT } from '@/i18n/useT';
import { onHardwareKey, useHardwareKeyboard, type HardwareKey } from '@/platform/hardwareKeyboard';
import { Icon, IconButton, ListRow, Screen } from '@/ui';
import { ChevronRight, X } from '@/ui/icons';

import { openSettings } from './openSettings';
import { SECTION_ORDER, SETTINGS_SECTIONS, type SectionId } from './sections';
import { SettingsHeader } from './SettingsHeader';

// The section opened last, so the keyboard selection starts there when the list shows again.
let lastOpened: SectionId | null = null;

/** Where a key moves the selection in the section list, as on the PC: Up and Down wrap, Home and End go to the ends. */
export function moveInSections(at: number, key: Exclude<HardwareKey, 'enter'>, count: number): number {
    if (key === 'down') return (at + 1) % count;
    if (key === 'up') return (at - 1 + count) % count;
    return key === 'home' ? 0 : count - 1;
}

export function SettingsListScreen() {
    const t = useT();
    const router = useRouter();
    const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
    const keyboard = useHardwareKeyboard();
    const focused = useIsFocused();
    const [selected, setSelected] = useState<SectionId>(() => lastOpened ?? SECTION_ORDER[0]);
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const rowTops = useRef<Partial<Record<SectionId, number>>>({});
    const open = (id: SectionId) => {
        lastOpened = id;
        setSelected(id);
        openSettings(id);
    };
    const latest = useRef({ selected, open });
    useEffect(() => {
        latest.current = { selected, open };
    });

    // Only while this list shows and a keyboard is attached; touch use never captures a key.
    useEffect(() => {
        if (!keyboard || !focused) return;
        return onHardwareKey((key) => {
            const at = SECTION_ORDER.indexOf(latest.current.selected);
            if (key === 'enter') {
                latest.current.open(SECTION_ORDER[at]);
                return;
            }
            const to = SECTION_ORDER[moveInSections(at, key, SECTION_ORDER.length)];
            // Ahead of the render, so a held key's repeats each move one row.
            latest.current.selected = to;
            setSelected(to);
            const top = rowTops.current[to];
            if (top !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, top - 96), animated: true });
        });
    }, [keyboard, focused]);

    return (
        <Screen
            scroll
            scrollRef={scrollRef}
            header={<SettingsHeader title={t('settings.title')} end={<IconButton icon={X} label={t('settings.close')} onPress={close} />} />}
        >
            {SECTION_ORDER.map((id) => {
                const { titleKey, icon } = SETTINGS_SECTIONS[id];
                return (
                    <View key={id} onLayout={(e) => {
                            rowTops.current[id] = e.nativeEvent.layout.y;
                        }}>
                        <ListRow
                            testID={`settings-section-${id}`}
                            title={t(titleKey)}
                            leading={<Icon icon={icon} tone="secondary" />}
                            trailing={<Icon icon={ChevronRight} size="sm" tone="muted" />}
                            selected={keyboard && selected === id}
                            onPress={() => open(id)}
                        />
                    </View>
                );
            })}
        </Screen>
    );
}
