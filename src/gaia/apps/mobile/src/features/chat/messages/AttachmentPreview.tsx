// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { ErrorState, Notice, ScrollBox, Sheet, Spinner, Row, Stack, Text } from '@/ui';

import type { SentAttachment } from './attachedLinks';
import { useUploadedFile } from './uploadedFile';

const BODY_MAX_HEIGHT = 420;

/** A file the person attached, opened in a sheet: its first part as text, or why it can't be shown. */
export function AttachmentPreview({ file, onClose }: { file: SentAttachment; onClose: () => void }) {
    const t = useT();
    const { state, retry } = useUploadedFile(file.url);
    const name = isolate(file.name, 'ltr');
    return (
        <Sheet open onClose={onClose} title={name} fileTitle>
            <Stack gap="md" testID="attachment-preview">
                {state.status === 'loading' ? (
                    <Row gap="sm" justify="center">
                        <Spinner />
                        <Text tone="secondary" accessibilityRole="summary">{t('attachment.loading', { name })}</Text>
                    </Row>
                ) : null}
                {state.status === 'failed' ? <ErrorState title={t('attachment.failed', { name })} detail={state.detail} onRetry={retry} /> : null}
                {state.status === 'none' ? <Notice tone="info" message={t('attachment.noPreview', { name })} testID="attachment-none" /> : null}
                {state.status === 'text' ? (
                    <>
                        <ScrollBox maxHeight={BODY_MAX_HEIGHT}>
                            <Text role="label" mono dir="auto" selectable>{state.text}</Text>
                        </ScrollBox>
                        {state.cut ? <Text role="caption" tone="muted">{t('attachment.cut')}</Text> : null}
                    </>
                ) : null}
            </Stack>
        </Sheet>
    );
}
