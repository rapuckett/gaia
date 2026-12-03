// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import type { WhatsNewHighlights } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useGaiaClient } from '@/data';
import { useT } from '@/i18n/useT';
import { openLinkFromPress } from '@/platform/openLink';
import { Button, Row, Sheet, Stack, Text } from '@/ui';

/**
 * The few things new and fixed in the release the PC just updated to, once. The PC keeps the shown flag, so
 * whichever app asks first records it and shows it; a 409 means the other app already did. Mount once, inside the providers.
 */
export function WhatsNewHost() {
    const client = useGaiaClient();
    const [list, setList] = useState<WhatsNewHighlights | null>(null);
    const asked = useRef<unknown>(null);

    useEffect(() => {
        if (!client || asked.current === client) return;
        asked.current = client;
        let stopped = false;
        (async () => {
            const status = await client.getWhatsNew();
            if (stopped || !status.due || !status.highlights) return;
            try {
                await client.markWhatsNewShown();
            } catch (err) {
                if (err instanceof GaiaApiError && err.status === 409) return;
                throw err;
            }
            if (!stopped) setList(status.highlights);
        })().catch((err) => console.warn("Could not check for a What's new list; not showing it this session", err));
        return () => {
            stopped = true;
        };
    }, [client]);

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
