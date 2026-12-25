// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { UseMutationResult } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import { dueInputValue, KNOWLEDGE_CATEGORIES, type KnowledgeEntry } from '@webui/utils/memoryFormat.core';

import type { KnowledgeCreateBody, KnowledgeSaveResult, KnowledgeUpdateBody } from '@/api/client.types';
import { useLocaleCode, useT } from '@/i18n/useT';
import { Button, Chip, Notice, Row, Stack, Switch, Text, TextField, sheetDrafts, useSheetDraft } from '@/ui';

import { parseWhen, whenText } from '../../about/whenInput';
import type { MemoryPaneProps } from '../../tabs';
import { categoryLabel, failureFeedback, savedNotice, type KnowledgeFeedback } from './knowledgeUi';
import { useNeedsPc } from '@/features/states/useNeedsPc';

interface FormValues {
    content: string;
    category: string;
    context: string;
    domain: string;
    entity: string;
    when: string;
    sensitive: boolean;
}

function startValues(item?: KnowledgeEntry): FormValues {
    return {
        content: item?.content ?? '',
        category: item?.category ?? 'fact',
        context: item?.context ?? 'global',
        domain: item?.domain ?? '',
        entity: item?.entity ?? '',
        when: whenText(dueInputValue(item?.due_at)),
        sensitive: item?.sensitive ?? false,
    };
}

/** Where an add or an edit's typed text waits while its sheet is closed by leaving the screen. */
export const knowledgeDraftKey = (item?: KnowledgeEntry) => `knowledge-form:${item?.id ?? 'new'}`;

export const dropKnowledgeDraft = (item?: KnowledgeEntry) => sheetDrafts.delete(knowledgeDraftKey(item));

interface KnowledgeFormProps extends Pick<MemoryPaneProps, 'notify'> {
    add: UseMutationResult<KnowledgeSaveResult, Error, KnowledgeCreateBody>;
    edit: UseMutationResult<KnowledgeSaveResult, Error, { id: string; body: KnowledgeUpdateBody }>;
    /** The memory to edit; absent adds a new one. */
    item?: KnowledgeEntry;
    /** Saved: the sheet closes. */
    onSaved: () => void;
    onCancel: () => void;
}

/** The add and edit form, with the web's fields: content, category, context, domain, entity, due at and sensitive. */
export function KnowledgeForm({ item, add, edit, notify, onSaved, onCancel }: KnowledgeFormProps) {
    const pc = useNeedsPc();
    const t = useT();
    const code = useLocaleCode();
    const [values, setValues, clearValues] = useSheetDraft(knowledgeDraftKey(item), startValues(item));
    const [feedback, setFeedback] = useState<KnowledgeFeedback>(null);
    const [tried, setTried] = useState(false);
    const contentRef = useRef<ComponentRef<typeof TextInput>>(null);
    const whenRef = useRef<ComponentRef<typeof TextInput>>(null);
    const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setValues((prev) => ({ ...prev, [key]: value }));

    const due = values.when.trim() ? parseWhen(values.when) : null;
    const whenWrong = values.when.trim() !== '' && due === null;
    const ready = values.content.trim() !== '' && !whenWrong;
    const body: KnowledgeCreateBody | null = ready
        ? {
              content: values.content.trim(),
              category: values.category,
              context: values.context.trim() || 'global',
              ...(values.domain.trim() ? { domain: values.domain.trim() } : {}),
              ...(values.entity.trim() ? { entity: values.entity.trim() } : {}),
              sensitive: values.sensitive,
              ...(due ? { due_at: due } : {}),
          }
        : null;
    const saving = add.isPending || edit.isPending;

    const done = (result: KnowledgeSaveResult | undefined) => {
        notify(savedNotice(code, result, Boolean(item)));
        clearValues();
        onSaved();
    };

    const save = () => {
        if (saving) return;
        if (!body) {
            setTried(true);
            (values.content.trim() ? whenRef : contentRef).current?.focus();
            return;
        }
        setFeedback(null);
        const failed = (key: 'mem.toast.createFailed' | 'mem.toast.updateFailed') => (error: Error) =>
            setFeedback(failureFeedback(code, key, error));
        if (item) edit.mutate({ id: item.id, body }, { onSuccess: done, onError: failed('mem.toast.updateFailed') });
        else add.mutate(body, { onSuccess: done, onError: failed('mem.toast.createFailed') });
    };

    return (
        <Stack gap="lg" testID="memory-knowledge-form">
            {feedback ? <Notice tone={feedback.tone} message={feedback.text} detail={feedback.detail} testID="memory-knowledge-form-error" /> : null}
            <TextField
                value={values.content}
                onChangeText={(text) => set('content', text)}
                label={t('mem.col.content')}
                placeholder={t.bare('mem.form.contentPlaceholder')}
                multiline
                maxLines={6}
                inputRef={contentRef}
                error={tried && !values.content.trim() ? t('mobileApp.mem.noteNeeded') : undefined}
                testID="memory-knowledge-form-content"
            />
            <Stack gap="sm">
                <Text role="label" weight="medium" tone="secondary">
                    {t('mem.col.category')}
                </Text>
                <Row gap="sm" wrap>
                    {KNOWLEDGE_CATEGORIES.map((category) => (
                        <Chip
                            key={category}
                            label={categoryLabel(category, undefined, t, true)}
                            accessibilityLabel={categoryLabel(category, undefined, t, false)}
                            selected={values.category === category}
                            onPress={() => set('category', category)}
                            testID={`memory-knowledge-form-category-${category}`}
                        />
                    ))}
                </Row>
            </Stack>
            <TextField value={values.context} onChangeText={(text) => set('context', text)} label={t('mem.col.context')} placeholder="global" />
            <TextField value={values.domain} onChangeText={(text) => set('domain', text)} label={t('mem.detail.domain')} placeholder={t.bare('mem.form.domainPlaceholder')} />
            <TextField value={values.entity} onChangeText={(text) => set('entity', text)} label={t('mem.col.entity')} placeholder={t.bare('mem.form.entityPlaceholder')} />
            <TextField
                value={values.when}
                onChangeText={(text) => set('when', text)}
                label={t('mem.form.dueAt')}
                placeholder="2026-11-20 09:00"
                hint={t('mobileApp.mem.whenHint')}
                error={whenWrong ? t('mobileApp.mem.whenHint') : undefined}
                errorTone="warning"
                inputRef={whenRef}
                testID="memory-knowledge-form-when"
            />
            <Switch value={values.sensitive} onValueChange={(on) => set('sensitive', on)} label={t('mem.form.sensitive')} description={t('mem.form.sensitiveHint')} testID="memory-knowledge-form-sensitive" />
            <Row gap="sm" wrap stack>
                <Button locked={pc}
                    label={t.bare(item ? 'mem.form.update' : 'mem.form.save')}
                    accessibilityLabel={t(item ? 'mem.form.update' : 'mem.form.save')}
                    variant="primary"
                    busy={saving}
                    onPress={save}
                    testID="memory-knowledge-form-save"
                />
                <Button label={t.bare('mem.cancel')} accessibilityLabel={t('mem.cancel')} variant="secondary" disabled={saving} onPress={() => {
                    clearValues();
                    onCancel();
                }} />
            </Row>
        </Stack>
    );
}
