// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';

import { glossParts, isolate } from '@webui/i18n/registry';
import { sameModelId, shortModelName } from '@webui/utils/modelList.core';

import { useActiveModel, useProviderModels } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';
import { appStorage } from '@/state/appStorage';
import { pcOf, useConnectionStore } from '@/state/connection';
import { Notice, Presence, Text, useTheme } from '@/ui';

const SEEN_KEY = 'gaia:retired-model-seen';
/** Screen padding, the notice's padding, icon, close button and gaps: what a line of it loses to the screen's width. */
const NOTICE_CHROME = 130;
/** A mono character's width as a share of the text size. */
const MONO_ADVANCE = 0.62;

/**
 * The PC moved the saved model off one its provider is retiring. Closing this is remembered
 * on this phone, per PC and move; the desktop keeps its own.
 */
export function RetiredModelNotice({ held = false }: { /** Another model notice is up: this one waits. */ held?: boolean }) {
    const t = useT();
    const active = useActiveModel().data;
    const restore = active?.restore;
    // Read from what the phone already has; `false` asks the PC for nothing.
    const listed = useProviderModels(active?.provider, false).data?.models;
    const { width, fontScale } = useWindowDimensions();
    const { type } = useTheme();
    const pc = useConnectionStore((s) => pcOf(s.connection));
    const from = restore?.moved_from;
    const to = restore?.moved_to;
    const move = from && to ? `${from}>${to}` : null;
    const key = `${SEEN_KEY}:${pc ?? ''}`;
    // What this phone has closed, once read; nothing shows before that, so a closed one never flashes.
    const [seen, setSeen] = useState<{ key: string; move: string | null } | null>(null);
    useEffect(() => {
        if (!move) return;
        let stale = false;
        appStorage
            .getItem(key)
            .catch((err: unknown) => {
                console.warn('Could not read whether the retired model notice was closed', err);
                return null;
            })
            .then((saved) => {
                if (!stale) setSeen({ key, move: saved });
            });
        return () => {
            stale = true;
        };
    }, [key, move]);
    const show = !held && !!move && seen?.key === key && seen.move !== move;
    const dismiss = () => {
        setSeen({ key, move });
        if (move) appStorage.setItem(key, move).catch((err: unknown) => console.warn('Could not remember that the retired model notice was closed', err));
    };

    const displayName = (id: string) =>
        (active?.model && sameModelId(active.model, id) ? active.display_name : null) ?? listed?.find((m) => sameModelId(m.id, id))?.display_name ?? null;
    // A name never splits over two lines: it has no break points, and is cut in the middle when one line can't hold it.
    // One character is left for the comma or period after it.
    const fits = Math.max(9, Math.floor((width - NOTICE_CHROME) / (type.label * fontScale * MONO_ADVANCE)) - 1);
    const full = (id: string) => displayName(id) ?? shortModelName(id);
    const plain = (id: string) => {
        const name = full(id);
        const head = Math.ceil((fits - 1) / 2);
        const cut = name.length > fits ? `${name.slice(0, head)}\u2060\u2026\u2060${name.slice(head + 1 - fits)}` : name;
        return isolate(cut.replace(/-/g, '\u2011').replace(/ /g, '\u00A0'), 'ltr');
    };
    const mono = (id: string, key: string) =>
        displayName(id) ? (
            plain(id)
        ) : (
            <Text key={key} role="label" tone="secondary" mono>
                {plain(id)}
            </Text>
        );
    // The sentence in pieces, so an id with no name can be set in mono inside it. An English gloss stays one string, which Text sets apart.
    const sentence = from && to ? t('model.retired.moved', { from: '\u0001', to: '\u0002' }) : '';
    const body =
        from && to
            ? (glossParts(sentence) ?? [{ text: sentence, gloss: false }]).map((part, i) =>
                  part.gloss
                      ? part.text.replace('\u0001', plain(from)).replace('\u0002', plain(to))
                      : part.text.split(/([\u0001\u0002])/).map((piece, j) => (piece === '\u0001' ? mono(from, `${i}.${j}`) : piece === '\u0002' ? mono(to, `${i}.${j}`) : piece)),
              )
            : null;

    return (
        <Presence show={show}>
            {show && from && to ? (
                <Notice
                    tone="info"
                    action={{
                        label: t('model.restore.pick'),
                        onPress: () => {
                            dismiss();
                            openSettings('model');
                        },
                    }}
                    onDismiss={dismiss}
                    dismissLabel={t('banner.dismiss')}
                    testID="retired-model-notice"
                >
                    <Text role="label" tone="secondary" accessibilityLabel={t('model.retired.moved', { from: isolate(full(from), 'ltr'), to: isolate(full(to), 'ltr') })}>
                        {body}
                    </Text>
                </Notice>
            ) : null}
        </Presence>
    );
}
