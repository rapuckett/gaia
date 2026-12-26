// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { splitMatch, type MatchParts } from '@webui/utils/chatSearch';

import { useT } from '@/i18n/useT';
import { FirstLine, Icon, Pressable, Row, Stack, StatusDot, Text } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import { EyeOff } from '@/ui/icons';

import { rowText, statusTone, type ChatRow } from './chatList';

function Marked({ parts }: { parts: MatchParts }) {
    return (
        <>
            {parts.before}
            <Text tone="accent" weight="bold">{parts.match}</Text>
            {parts.after}
        </>
    );
}

export interface SearchResultRowProps {
    row: ChatRow;
    query: string;
    /** The matched message text, when the hit was inside the chat rather than in its title. */
    snippet: MatchParts | null;
    onSelect: (sessionId: string) => void;
}

export function SearchResultRow({ row, query, snippet, onSelect }: SearchResultRowProps) {
    const t = useT();
    const text = rowText(row, t);
    const title = splitMatch(row.title, query);
    const largeText = useLargeText();
    const marked = !!(row.dot && text.status) || !!row.private;
    const marks = (
        <>
            {row.dot && text.status ? (
                <FirstLine role="ui">
                    <StatusDot tone={statusTone(row.dot)} label={text.status} />
                </FirstLine>
            ) : null}
            {row.private ? (
                <FirstLine role="ui">
                    <Icon icon={EyeOff} size="sm" label={t('row.private')} />
                </FirstLine>
            ) : null}
        </>
    );
    return (
        <Pressable accessibilityLabel={text.aria} aria-selected={row.active} minSize={48} onPress={() => onSelect(row.id)}>
            <Stack gap="xs" paddingX="lg" paddingY="sm">
                {/* At large text the title takes the row's width, and the marks go under it. */}
                <Row gap="xs" align="start" stack>
                    {largeText ? null : marks}
                    <Text role="ui" weight={row.active || row.unread ? 'semibold' : 'medium'} numberOfLines={1} largeLines={2} wholeWords>
                        {title ? <Marked parts={title} /> : row.title}
                    </Text>
                    {largeText && marked ? <Row gap="xs">{marks}</Row> : null}
                </Row>
                {snippet ? (
                    <Text role="caption" tone="muted" numberOfLines={2}>
                        <Marked parts={snippet} />
                    </Text>
                ) : null}
            </Stack>
        </Pressable>
    );
}
