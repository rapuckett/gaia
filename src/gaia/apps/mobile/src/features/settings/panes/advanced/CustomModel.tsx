// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import { isolate } from '@webui/i18n/registry';
import { customModelNote } from '@webui/utils/modelServer.core';

import type { Settings } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useUpdateSettings } from '@/data';
import { useT } from '@/i18n/useT';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { Button, Notice, Stack, Text, TextField, Presence, LockGroup } from '@/ui';

import { ActionError } from './errors';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const MAX_MODEL_ID = 256;

/** The PC refuses an ID that is not a single line of up to 256 characters. */
export function customModelRefused(id: string): boolean {
    const trimmed = id.trim();
    return trimmed.length > MAX_MODEL_ID || /[\r\n]/.test(trimmed);
}

/** The saved ID is read once from the PC; the field edits a copy until Save. */
export function CustomModel({ settings }: { settings: Settings }) {
    const pc = useNeedsPc();
    const t = useT();
    const save = useUpdateSettings();
    const saved = settings.custom_model ?? '';
    const [value, setValue] = useState(saved);
    const typeFirst = useTypeFirst(value);
    const dirty = value.trim() !== saved.trim();
    const note = customModelNote(saved, settings.model_status);
    const justSaved = save.isSuccess && !dirty;
    const invalid = customModelRefused(value);
    const refusedByPc = save.error instanceof GaiaApiError && save.error.status === 422;
    const field = useRef<ComponentRef<typeof TextInput>>(null);
    const apply = () => {
        if (invalid) field.current?.focus();
        else if (!dirty && !value.trim()) {
            typeFirst.flag();
            field.current?.focus();
        } else save.mutate({ custom_model: value.trim() });
    };

    return (
        <Stack gap="sm">
            <Text role="caption" tone="muted">{t('settings.advanced.customDesc')}</Text>
            <LockGroup locked={pc}>
                <Stack gap="sm">
                    <TextField locked={pc}
                        value={value}
                        onChangeText={(text) => {
                            setValue(text);
                            save.reset();
                        }}
                        placeholder={t.bare('settings.advanced.customPlaceholder')}
                        accessibilityLabel={t('settings.advanced.customAria')}
                        disabled={save.isPending}
                        returnKeyType="done"
                        onSubmitEditing={() => {
                            if (!value.trim()) typeFirst.flag();
                            else if (dirty && !save.isPending) apply();
                        }}
                        inputRef={field}
                        error={typeFirst.error}
                        errorTone={typeFirst.tone}
                        testID="advanced-custom-model"
                    />
                    <Button locked={pc}
                        label={save.isPending ? t('settings.models.applying') : justSaved ? t('settings.advanced.saved') : t('settings.advanced.save')}
                        accessibilityLabel={t('settings.advanced.customSave')}
                        variant="primary"
                        full
                        busy={save.isPending}
                        disabled={save.isPending || (!dirty && !justSaved && !!value.trim())}
                        onPress={apply}
                        testID="advanced-custom-save"
                    />
                </Stack>
            </LockGroup>
            <Text role="caption" tone="muted">{t('settings.advanced.customIds', { lemonadeId: isolate('Qwen3-4B-Instruct-2507-GGUF', 'ltr'), hfId: isolate('unsloth/Qwen3-4B-GGUF', 'ltr') })}</Text>
            {invalid || refusedByPc ? <Presence show kind="height"><Notice tone="danger" message={t('settings.advanced.customModelInvalid')} testID="advanced-custom-invalid" /></Presence> : null}
            {save.isError && !refusedByPc ? <ActionError error={save.error} title={t('settings.advanced.saveFailed')} /> : null}
            {note ? (
                <Presence show kind="height">
                    <Notice
                        tone="warning"
                        message={note.kind === 'unlisted' ? t('settings.advanced.customNotListed', { id: isolate(note.id, 'ltr') }) : t('settings.advanced.customNotChecked')}
                    />
                </Presence>
            ) : null}
        </Stack>
    );
}
