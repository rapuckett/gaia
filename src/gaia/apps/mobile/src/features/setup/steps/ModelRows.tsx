// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import type { ReactNode } from 'react';

import { cantRunHere, isNpu } from '@webui/components/setup/selection';
import type { SetupCatalogEntry } from '@webui/types';

import { useLocaleCode, useT } from '@/i18n/useT';
import { Badge, LockBox, LockReason, Pressable, Row, Stack, Text, useLockable, type Locked } from '@/ui';

import { statusText, tooBigText } from './modelsView';

/** A model's support chip: Experimental in place of Verified for one that may crash, else Verified or Untested; nothing for an optional model. */
export function SupportBadge({ entry }: { entry: SetupCatalogEntry }) {
    const t = useT();
    if (entry.experimental) return <Badge label={t('setup.label.experimental')} tone="warning" />;
    if (entry.support === 'verified') return <Badge label={t('setup.label.verified')} tone="success" />;
    if (entry.support === 'untested') return <Badge label={t('setup.label.untested')} tone="warning" />;
    return null;
}

/** A pressable row with a radio or checkbox mark, its name and chips, and what it says below. */
export function MarkedRow({ kind, checked, disabled, name, chips, onPress, children, label, description, locked }: {
    kind: 'radio' | 'checkbox';
    checked: boolean;
    disabled?: boolean;
    locked?: Locked;
    name: ReactNode;
    chips?: ReactNode;
    onPress: () => void;
    children?: ReactNode;
    label: string;
    /** What the row says below its name (status, warnings), read after the label: the label stands in for the row, so its children are not read. */
    description?: string;
}) {
    const lock = useLockable(locked);
    const mark = kind === 'radio' ? (checked ? '●' : '○') : checked ? '☑' : '☐';
    return (
        <View>
                <Pressable
                    onPress={() => (lock.held ? lock.press() : onPress())}
                    disabled={disabled && !lock.held}
                    locked={lock.held}
                    dimmed={disabled && !lock.held}
                    accessibilityRole={kind}
                    accessibilityLabel={label}
                    accessibilityHint={lock.held ? locked?.reason : description || undefined}
                    aria-checked={checked}
                >
                    <Row gap="sm" align="start">
                        <LockBox locked={locked}>
                            <Text tone={checked ? 'accent' : 'muted'}>{mark}</Text>
                        </LockBox>
                        <Stack flex={1} gap="xs">
                            <Row gap="sm" wrap>
                                {name}
                                {chips}
                            </Row>
                            {children}
                        </Stack>
                    </Row>
                </Pressable>
            <LockReason reason={lock.shown?.reason ?? null} />
        </View>
    );
}

export function Warn({ message }: { message: string }) {
    return <Text role="caption" tone="warning">{`⚠ ${message}`}</Text>;
}

/** One chat or image-reading model: name, chips, status and why it can't run here. */
export function ModelRadio({ entry: e, checked, recommended, disabled, remote, onPick }: {
    entry: SetupCatalogEntry;
    checked: boolean;
    recommended: boolean;
    disabled?: boolean;
    remote?: boolean;
    onPick: () => void;
}) {
    const t = useT();
    const locale = useLocaleCode();
    const warning = e.fits === false ? tooBigText(e, t, locale) : e.fits === true && e.tight ? t('setup.models.warn.tight') : null;
    const crash = e.experimental ? t('setup.label.experimentalWarning') : null;
    return (
        <MarkedRow
            kind="radio"
            checked={checked}
            disabled={disabled || cantRunHere(e)}
            label={e.name}
            description={[recommended ? t('setup.models.recommended') : null, !remote && e.backend_untested ? t('setup.label.untestedBackend') : null, statusText(e, t, locale, remote), warning, crash].filter(Boolean).join('. ')}
            onPress={onPick}
            name={<Text role="ui" weight="medium" dir="ltr">{e.name}</Text>}
            chips={
                <>
                    {recommended ? <Badge label={t('setup.models.recommended')} tone="accent" /> : null}
                    <SupportBadge entry={e} />
                    {!remote && e.backend_untested ? <Badge label={t('setup.label.untestedBackend')} tone="warning" /> : null}
                    {isNpu(e) ? <Badge label={t('setup.models.npu')} /> : null}
                </>
            }
        >
            <Text role="caption" tone="secondary">{statusText(e, t, locale, remote)}</Text>
            {warning ? <Warn message={warning} /> : null}
            {crash ? <Warn message={crash} /> : null}
        </MarkedRow>
    );
}
