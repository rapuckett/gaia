// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import { ref } from '@webui/i18n/registry';

import type { GoalPriority } from '@/api/client.types';
import { useCreateGoal } from '@/data';
import { plainFailure, useT } from '@/i18n/useT';
import { Button, Notice, Row, SegmentedControl, Sheet, Stack, Text, TextField, useSheetDraft, type SheetCloseReason } from '@/ui';

import { PRIORITY_CHOICES } from './goalText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

export interface NewGoalSheetProps {
    open: boolean;
    onClose: () => void;
}

/** The web's inline form as a sheet: a failed create is said on the form, and the form stays as typed. */
export function NewGoalSheet({ open, onClose }: NewGoalSheetProps) {
    const pc = useNeedsPc();
    const t = useT();
    const create = useCreateGoal();
    const createFailure = create.isError ? plainFailure(t, 'mem.goals.failed', { what: ref('mem.goals.createFailed') }, create.error) : null;
    const [title, setTitle, clearTitle] = useSheetDraft('goal-new:title', '');
    const [description, setDescription, clearDescription] = useSheetDraft('goal-new:description', '');
    const [priority, setPriority, clearPriority] = useSheetDraft<GoalPriority>('goal-new:priority', 'medium');
    const [tried, setTried] = useState(false);
    const titleRef = useRef<ComponentRef<typeof TextInput>>(null);

    const clearDraft = () => {
        clearTitle();
        clearDescription();
        clearPriority();
    };

    // A blur-close keeps the draft; the user's own close drops it.
    const close = (reason?: SheetCloseReason) => {
        if (reason !== 'blur') clearDraft();
        create.reset();
        onClose();
    };

    const submit = () => {
        if (create.isPending) return;
        if (!title.trim()) {
            setTried(true);
            titleRef.current?.focus();
            return;
        }
        create.mutate(
            { title: title.trim(), description: description.trim(), priority },
            {
                onSuccess: () => {
                    close();
                },
            },
        );
    };

    return (
        <Sheet
            open={open}
            onClose={close}
            title={t('mem.goals.new')}
            footer={
                <Row gap="sm" justify="end" stack>
                    <Button label={t.bare('mem.cancel')} accessibilityLabel={t('mem.cancel')} variant="ghost" onPress={() => close()} />
                    <Button locked={pc}
                        label={t.bare('mem.goals.create')}
                        accessibilityLabel={t('mem.goals.create')}
                        variant="primary"
                        busy={create.isPending}
                        onPress={submit}
                        testID="goals-create-submit"
                    />
                </Row>
            }
        >
            <Stack gap="md">
                <TextField
                    value={title}
                    onChangeText={setTitle}
                    placeholder={t.bare('mem.goals.titlePlaceholder')}
                    accessibilityLabel={t('mem.goals.titlePlaceholder')}
                    autoFocus
                    inputRef={titleRef}
                    error={tried && !title.trim() ? t('formNeed.goalTitle') : undefined}
                    testID="goals-create-title"
                />
                <TextField
                    value={description}
                    onChangeText={setDescription}
                    placeholder={t.bare('mem.goals.descPlaceholder')}
                    accessibilityLabel={t('mem.goals.descPlaceholder')}
                    multiline
                    maxLines={5}
                    testID="goals-create-description"
                />
                <SegmentedControl
                    value={priority}
                    onChange={(value) => setPriority(value as GoalPriority)}
                    accessibilityLabel={t(PRIORITY_CHOICES.find((choice) => choice.value === priority)!.label)}
                    options={PRIORITY_CHOICES.map((choice) => ({
                        value: choice.value,
                        label: t.bare(choice.label),
                        accessibilityLabel: t(choice.label),
                    }))}
                    testID="goals-create-priority"
                />
                <Text role="caption" tone="muted">
                    {t('mobileApp.cloudConsent.runsLater')}
                </Text>
                {createFailure ? <Notice tone="danger" message={createFailure.text} detail={createFailure.detail} /> : null}
            </Stack>
        </Sheet>
    );
}
