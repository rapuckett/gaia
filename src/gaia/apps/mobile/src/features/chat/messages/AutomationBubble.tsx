// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { automationDue, automationKind, automationName } from '@webui/utils/automationNote.core';
import { splitUnreadImages } from '@webui/utils/unreadImages.core';

import type { Message } from '@/api/client.types';
import { openUnreadImages } from '@/features/states/openUnreadImages';
import { UnreadImagesNotice } from '@/features/states/UnreadImagesNotice';
import { useT } from '@/i18n/useT';
import { Card, Stack, Text } from '@/ui';
import { joinLines } from '@/ui/text/catalogForms';

import { Markdown } from '../markdown/Markdown';

/** What an automation posted in the chat: what it is, when it was due, and what it says. */
export function AutomationBubble({ message, origin }: { message: Message; origin: NonNullable<Message['automation']> }) {
    const t = useT();
    const unread = splitUnreadImages(t, message.content, message.unread_images);
    const name = automationName(origin, message.content);
    const head = [automationKind(origin.kind, t), name, message.failed ? t('automation.problem') : ''].filter(Boolean);
    return (
        <Stack paddingX="lg" paddingY="xs">
            <Card>
                <Stack gap="xs">
                    <Text role="label" tone="muted">
                        {joinLines([...head, automationDue(origin, t)], ' · ')}
                    </Text>
                    {unread?.body === '' ? null : <Markdown text={unread ? unread.body : message.content} streaming={false} />}
                    {unread ? <UnreadImagesNotice note={unread.note} setting={unread.setting} documents={unread.documents} onOpen={openUnreadImages} /> : null}
                </Stack>
            </Card>
        </Stack>
    );
}
