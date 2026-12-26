// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import { useAddMemory } from '@/data';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { plainFailureText, useT } from '@/i18n/useT';
import { Button, Row, Select, Stack, TextField, LockGroup } from '@/ui';
import { Plus } from '@/ui/icons';

import type { MemoryPaneProps } from '../tabs';
import { parseWhen } from './whenInput';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** The categories a person can add, in the web's order; "fact" is its "About you". */
const KINDS = [
    { value: 'fact', label: 'mem.about.group.about' },
    { value: 'preference', label: 'mem.about.kind.preference' },
    { value: 'reminder', label: 'mem.about.kind.reminder' },
    { value: 'note', label: 'mem.about.kind.note' },
] as const;

export function AddMemory({ notify }: Pick<MemoryPaneProps, 'notify'>) {
    const pc = useNeedsPc();
    const t = useT();
    const add = useAddMemory();
    const [text, setText] = useState('');
    const [category, setCategory] = useState('fact');
    const [when, setWhen] = useState('');
    const reminder = category === 'reminder';
    const due = reminder ? parseWhen(when) : null;
    const whenWrong = reminder && when.trim() !== '' && due === null;
    const ready = text.trim() !== '' && (!reminder || due !== null);
    const textFirst = useTypeFirst(text, t('formNeed.aboutText'));
    const whenFirst = useTypeFirst(when, t('formNeed.reminderDue'));
    const textField = useRef<ComponentRef<typeof TextInput>>(null);
    const whenField = useRef<ComponentRef<typeof TextInput>>(null);

    const submit = () => {
        if (add.isPending) return;
        if (!ready) {
            if (text.trim() === '') {
                textFirst.flag();
                textField.current?.focus();
            } else {
                whenFirst.flag();
                whenField.current?.focus();
            }
            return;
        }
        add.mutate(
            { content: text.trim(), category, ...(due ? { due_at: due } : {}) },
            {
                onSuccess: () => {
                    setText('');
                    setWhen('');
                    notify({ tone: 'success', text: t('mem.about.saved') });
                },
                onError: (error) => notify({ tone: 'danger', text: plainFailureText(t, 'mem.about.addFailed', {}, error) }),
            },
        );
    };

    return (
        <Stack gap="md" testID="memory-about-add">
            <LockGroup locked={pc}>
                <Stack gap="md">
                    <TextField locked={pc}
                        value={text}
                        onChangeText={setText}
                        placeholder={t.bare('mem.about.addPlaceholder')}
                        accessibilityLabel={t('mem.about.addLabel')}
                        onSubmitEditing={submit}
                        inputRef={textField}
                        error={textFirst.error}
                        errorTone={textFirst.tone}
                        testID="memory-about-add-text"
                    />
                    <Row gap="sm" align="end" stack>
                        <Stack flex={1}>
                            <Select locked={pc}
                                label={t('mem.about.kind')}
                                hideLabel
                                value={category}
                                onChange={setCategory}
                                options={KINDS.map((kind) => ({ value: kind.value, label: t.bare(kind.label) }))}
                                testID="memory-about-add-kind"
                            />
                        </Stack>
                        <Button locked={pc}
                            label={t.bare('mem.about.add')}
                            accessibilityLabel={t('mem.about.add')}
                            icon={Plus}
                            variant="primary"
                            busy={add.isPending}
                            onPress={submit}
                            testID="memory-about-add-submit"
                        />
                    </Row>
                </Stack>
            </LockGroup>
            {reminder ? (
                <TextField locked={pc}
                    value={when}
                    onChangeText={setWhen}
                    label={t('mem.about.when')}
                    placeholder="2026-11-20 09:00"
                    hint={t('mobileApp.mem.whenHint')}
                    inputRef={whenField}
                    error={whenWrong ? t('mobileApp.mem.whenHint') : whenFirst.error}
                    errorTone="warning"
                    testID="memory-about-add-when"
                />
            ) : null}
        </Stack>
    );
}
