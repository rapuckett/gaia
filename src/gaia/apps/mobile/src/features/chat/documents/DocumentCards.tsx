// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { isolate } from '@webui/i18n/registry';
import { middleTruncate } from '@webui/utils/format';
import { visibleName } from '@webui/utils/calendarApproval.core';
import { documentName, samePath } from '@webui/utils/documentPath.core';

import type { StreamEvent } from '@/api/client.types';
import { useGaiaClient } from '@/data/GaiaClientProvider';
import { useT } from '@/i18n/useT';
import { Icon, Pressable, Row, Stack, StatusDot, Surface, Text } from '@/ui';
import { FileText } from '@/ui/icons';

import { useOpenDocument } from './openDocument';
import { savedDocuments, turnDocuments, type TurnDocument } from './turnDocuments';

/** Longer names are cut in the middle, so the extension stays visible. */
const NAME_CHARS = 28;

const META = {
    writing: 'docPane.card.writing',
    ready: 'docPane.card.ready',
    stopped: 'docPane.card.stopped',
    declined: 'docPane.card.declined',
} as const;

/** One document as a row in the chat; the whole row opens it. A draft that never reached the disk has nothing to open. */
export function DocumentCard({ path, status, onOpen }: TurnDocument & { onOpen: () => void }) {
    const t = useT();
    const name = visibleName(documentName(path));
    const meta = t(META[status]);
    return (
        <Surface tone="card" radius="md" border>
            <Pressable
                onPress={onOpen}
                disabled={status === 'stopped' || status === 'declined'}
                dimmed={false}
                accessibilityRole="button"
                accessibilityLabel={t('docPane.card.open', { name })}
                accessibilityValue={{ text: meta }}
                testID={`doc-card-${status}`}
            >
                <Stack paddingX="md" paddingY="sm">
                    <Row gap="md" align="center">
                        <Icon icon={FileText} tone={status === 'stopped' || status === 'declined' ? 'muted' : 'secondary'} />
                        <Stack flex={1}>
                            <Text role="label" weight="semibold" ellipsize="middle" numberOfLines={1} dir="ltr" align="ltr">
                                {isolate(middleTruncate(name, NAME_CHARS), 'ltr')}
                            </Text>
                            {status === 'writing' ? (
                                <StatusDot tone="running" label={meta} showLabel />
                            ) : (
                                <Text role="caption" tone="muted" numberOfLines={1}>
                                    {meta}
                                </Text>
                            )}
                        </Stack>
                    </Row>
                </Stack>
            </Pressable>
        </Surface>
    );
}

function Cards({ sessionId, cards }: { sessionId: string; cards: readonly TurnDocument[] }) {
    const open = useOpenDocument((s) => s.open);
    if (cards.length === 0) return null;
    return (
        <Stack gap="sm">
            {cards.map((card) => (
                <DocumentCard key={card.path} {...card} onOpen={() => open(sessionId, card.path)} />
            ))}
        </Stack>
    );
}

/** The documents a finished answer wrote, each a card that opens it. */
export function SavedDocumentCards({ sessionId, files }: { sessionId: string; files: readonly string[] | undefined }) {
    const cards = useMemo(() => savedDocuments(files), [files]);
    return <Cards sessionId={sessionId} cards={cards} />;
}

/** Says once when GAIA starts and finishes a document; the streaming text itself is never announced. */
function useDocumentAnnouncement(cards: readonly TurnDocument[]): void {
    const t = useT();
    const seen = useRef(new Map<string, TurnDocument['status']>());
    useEffect(() => {
        for (const { path, status } of cards) {
            const before = seen.current.get(path);
            seen.current.set(path, status);
            if (before === status) continue;
            const name = visibleName(documentName(path));
            // Spoken directly: nothing on the card changes for a live region to read.
            if (status === 'writing') AccessibilityInfo.announceForAccessibility(t('docPane.announce.writing', { name }));
            else if (status === 'ready' && before === 'writing') AccessibilityInfo.announceForAccessibility(t('docPane.announce.ready', { name }));
        }
    }, [cards, t]);
}

/**
 * The documents the running turn has touched. After a tool wrote files, the chat's documents are listed
 * for any the draft never named, as the web pane does.
 */
export function LiveDocumentCards({ sessionId, events, live }: { sessionId: string; events: readonly StreamEvent[]; live: boolean }) {
    const client = useGaiaClient();
    const { cards, writes } = useMemo(() => turnDocuments(events, live), [events, live]);
    const [listed, setListed] = useState<readonly string[]>([]);
    useEffect(() => {
        if (!client || writes === 0) return;
        const ctl = new AbortController();
        client.listArtifacts(sessionId, { signal: ctl.signal }).then(
            ({ items }) => {
                if (!ctl.signal.aborted) setListed(items.filter((i) => i.message_id === null).map((i) => i.path));
            },
            (error: unknown) => {
                if (!ctl.signal.aborted) console.error('Could not list the documents the chat is writing', error);
            },
        );
        return () => ctl.abort();
    }, [client, sessionId, writes]);
    const all = useMemo(() => {
        const extra = listed.filter((path) => !cards.some((c) => samePath(c.path, path))).map((path) => ({ path, status: 'ready' as const }));
        return [...cards, ...extra];
    }, [cards, listed]);
    useDocumentAnnouncement(all);
    return <Cards sessionId={sessionId} cards={all} />;
}
