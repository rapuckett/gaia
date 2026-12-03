// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { usePathname } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';

import { isolate } from '@webui/i18n/registry';

import type { WhatsNewHighlights } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useGaiaClient } from '@/data';
import { useT } from '@/i18n/useT';
import { openLinkFromPress } from '@/platform/openLink';
import { useAppActivity } from '@/state/appActivity';
import { useChatStreamStore } from '@/state/chatStreams';
import { Button, Row, Sheet, Stack, Text } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { launchedFromOutside } from './launchOrigin';
import { isQuietNow, QUIET_MS } from './quietMoment';

/**
 * The few things new and fixed in the release the PC just updated to, once, at a quiet moment (`isQuietNow` for
 * 5 s running, as the PC waits). The PC keeps the shown flag: it is recorded only when the sheet opens, and a 409
 * means the other app showed it first. Backgrounding before a quiet moment drops it until the next launch.
 * Mount once, inside the providers.
 */
export function WhatsNewHost() {
    const client = useGaiaClient();
    const [pending, setPending] = useState<WhatsNewHighlights | null>(null);
    const [list, setList] = useState<WhatsNewHighlights | null>(null);
    const asked = useRef<unknown>(null);

    const pathname = usePathname();
    const keyboardUp = useKeyboardState((k) => k.isVisible);
    const activity = useAppActivity();
    const turns = useChatStreamStore((s) => s.turns);
    const sheetUp = useSyncExternalStore(sheetStore.subscribe, () => {
        const { active, queue } = sheetStore.getState();
        return !!active || queue.length > 0;
    });
    const quiet = isQuietNow({ pathname, keyboardUp, sheetUp, turns, ...activity });

    useEffect(() => {
        if (!client || asked.current === client) return;
        asked.current = client;
        let stopped = false;
        (async () => {
            if (await launchedFromOutside()) return;
            const status = await client.getWhatsNew();
            if (stopped || !status.due || !status.highlights) return;
            setPending(status.highlights);
        })().catch((err) => console.warn("Could not check for a What's new list; not showing it this session", err));
        return () => {
            stopped = true;
        };
    }, [client]);

    useEffect(() => {
        if (!pending) return;
        const sub = AppState.addEventListener('change', (state) => {
            if (state === 'background') setPending(null);
        });
        return () => sub.remove();
    }, [pending]);

    useEffect(() => {
        if (!client || !pending || !quiet) return;
        let stopped = false;
        const timer = setTimeout(() => {
            client
                .markWhatsNewShown()
                .then(() => {
                    if (stopped) return;
                    setList(pending);
                    setPending(null);
                })
                .catch((err: unknown) => {
                    if (err instanceof GaiaApiError && err.status === 409) {
                        if (!stopped) setPending(null);
                        return;
                    }
                    console.warn("Could not record the What's new list as shown; not showing it this session", err);
                    if (!stopped) setPending(null);
                });
        }, QUIET_MS);
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [client, pending, quiet]);

    return list ? <WhatsNewSheet list={list} onClose={() => setList(null)} /> : null;
}

/** The sheet itself; the dev gallery mounts it directly. */
export function WhatsNewSheet({ list, onClose }: { list: WhatsNewHighlights; onClose: () => void }) {
    const t = useT();
    const notEnglish = t.locale !== 'en';
    return (
        <Sheet
            open
            onClose={onClose}
            title={t('whatsNew.title')}
            footer={
                <Stack gap="sm">
                    <Button full label={list.more > 0 ? t('whatsNew.moreNotes') : t('whatsNew.notes')} onPress={() => openLinkFromPress(list.url, { inApp: true })} />
                    <Button full variant="primary" label={t('whatsNew.close')} onPress={onClose} />
                </Stack>
            }
        >
            <Stack gap="md">
                <Text role="label" tone="muted">{isolate(`GAIA ${list.version}`, 'ltr')}</Text>
                <Items heading={t('whatsNew.new')} items={list.new} />
                <Items heading={t('whatsNew.fixed')} items={list.fixed} />
                {notEnglish ? <Text role="caption" tone="muted">{t('whatsNew.inEnglish')}</Text> : null}
            </Stack>
        </Sheet>
    );
}

function Items({ heading, items }: { heading: string; items: string[] }) {
    if (items.length === 0) return null;
    return (
        <Stack gap="xs">
            <Text role="label" weight="medium" tone="secondary">{heading}</Text>
            {items.map((item) => (
                <Row key={item} gap="sm" align="start">
                    <Text>•</Text>
                    <View style={{ flex: 1 }}>
                        <Text>{isolate(item, 'ltr')}</Text>
                    </View>
                </Row>
            ))}
        </Stack>
    );
}
