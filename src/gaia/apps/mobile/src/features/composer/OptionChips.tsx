// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { ActionSheet, Icon, Presence, Pressable, Row, ScrollFade, Swap, Text, useTheme } from '@/ui';
import { ChevronDown, Eye, EyeOff, X } from '@/ui/icons';

import type { ComposerOptions } from './composerOptions';

const CHIP_HEIGHT = 32;
/** Room above and below a chip, since the scroller cuts touches at its edge: a 44 pt target. */
export const TARGET_PAD = (44 - CHIP_HEIGHT) / 2;

function OptionChip({ label, accessibilityLabel, accessibilityHint, onPress, testID, trailing = X }: { label: string; accessibilityLabel: string; accessibilityHint?: string; onPress(): void; testID: string; trailing?: typeof X }) {
    const { colors, radius } = useTheme();
    return (
        <Pressable inline hugHeight shape={{ radius: radius.full, hug: true }} onPress={onPress} accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} testID={testID}>
            <View style={{ alignSelf: 'flex-start', maxWidth: '100%', minHeight: CHIP_HEIGHT, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.full, borderWidth: 1, borderColor: colors.accentSolid, backgroundColor: colors.accentDim }}>
                <Row gap="xs">
                    <View style={{ flexShrink: 1 }}>
                        <Text role="label" weight="medium" tone="accent" numberOfLines={1} compact>
                            {label}
                        </Text>
                    </View>
                    <Icon icon={trailing} size="sm" tone="accent" />
                </Row>
            </View>
        </Pressable>
    );
}

/** A new chat's memory choice, shown while it isn't private; off for every chat it is the + menu's note alone. */
function memoryChoice(options: ComposerOptions | undefined) {
    const priv = options?.private;
    return priv && !priv.on && !priv.disabled && (priv.memory === 'on' || priv.memory === 'unknown') ? { ...priv, memory: priv.memory } : null;
}

function MemoryChip({ choice }: { choice: NonNullable<ReturnType<typeof memoryChoice>> }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    // Not read from the PC: the chip names the setting and claims no value.
    const unread = choice.memory === 'unknown';
    const label = t.bare(unread ? 'settings.memory.remember' : 'composer.memoryOn');
    const note = unread ? t('composer.memoryUnknownTitle') : t('composer.rememberNote');
    return (
        <>
            <OptionChip label={label} accessibilityLabel={unread ? label : t('composer.memoryChipAria', { state: label })} accessibilityHint={note} onPress={() => setOpen(true)} testID="memory-chip" trailing={ChevronDown} />
            <ActionSheet
                open={open}
                onClose={() => setOpen(false)}
                title={t('composer.memoryMenu')}
                message={note}
                actions={[
                    { label: t('composer.remember'), icon: Eye, testID: 'memory-remember', onPress: () => choice.onChange(false) },
                    { label: t('composer.privateChat'), icon: EyeOff, testID: 'memory-private', onPress: () => choice.onChange(true) },
                ]}
            />
        </>
    );
}

/** Whether any chat option is on or unusual, so the chips row shows. */
export function hasOptionChips(options: ComposerOptions | undefined): boolean {
    return !!memoryChoice(options) || !!options?.research?.on || !!options?.private?.on || (options?.internet?.kind === 'switch' && !options.internet.on);
}

/** The chat options that are on or unusual, each a labeled chip that removes itself in one tap; one row under the input that scrolls when it is too wide. */
export function OptionChips({ options }: { options: ComposerOptions }) {
    const t = useT();
    const { colors } = useTheme();
    const research = options.research?.on ? options.research : null;
    const priv = options.private?.on ? options.private : null;
    const noInternet = options.internet?.kind === 'switch' && !options.internet.on ? options.internet : null;
    const memory = memoryChoice(options);
    return (
        <ScrollFade testID="composer-option-chips" background={colors.bgCard} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: TARGET_PAD }}>
            <Row gap="sm">
                {memory || priv ? (
                    <Swap keyed={priv ? 'private' : 'memory'}>
                        {priv ? (
                            <OptionChip label={t.bare('composer.private')} accessibilityLabel={t('composer.memoryChipAria', { state: t.bare('composer.private') })} onPress={() => priv.onChange(false)} testID="private-chip" />
                        ) : memory ? (
                            <MemoryChip choice={memory} />
                        ) : null}
                    </Swap>
                ) : null}
                {research ? (
                    <Presence show>
                        <OptionChip label={t.bare('mobileApp.composer.chip.research')} accessibilityLabel={t('mobileApp.composer.chip.researchAria')} onPress={() => research.onChange(false)} testID="research-chip" />
                    </Presence>
                ) : null}
                {noInternet ? (
                    <Presence show>
                        <OptionChip label={`${t.bare('env.internet')}: ${t.bare('env.off')}`} accessibilityLabel={t('env.internetFor')} accessibilityHint={t('env.blocked')} onPress={() => noInternet.onChange(true)} testID="internet-chip" />
                    </Presence>
                ) : null}
            </Row>
        </ScrollFade>
    );
}
