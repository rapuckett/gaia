// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { RefreshCcw, Send } from 'lucide-react';
import { useT } from '../i18n/useT';
import type { ImagesHeld } from '../types/api.gen';
import { heldImagesAction, heldImagesText, onlyWaits, openVisionSettingText, readsSoon, sendsAdded } from '../utils/heldImages';
import { announce } from './LiveAnnouncer';
import { Swap } from './motion/Swap';

/** How long the button waits after the provider it stands for changed. */
const SETTLE_MS = 500;

interface HeldImagesProps {
    docId: string;
    name: string;
    held: ImagesHeld;
    /** The reader each document's row last named. */
    lastReaders: Map<string, string>;
    reading: boolean;
    disabled: boolean;
    onRead: () => void;
    onOpenSetting: () => void;
}

/** Why a document's images weren't read, and the click that is a yes to the provider the sentence names. */
export function HeldImages({ docId, name, held, lastReaders, reading, disabled, onRead, onOpenSetting }: HeldImagesProps) {
    const t = useT();
    const { reader } = held;
    // A click meant for the last provider must not be a yes to the new one.
    const [settled, setSettled] = useState<string | null>(() => ((lastReaders.get(docId) ?? reader) === reader ? reader : null));
    const settling = settled !== reader;
    useEffect(() => {
        lastReaders.set(docId, reader);
        const timer = setTimeout(() => setSettled(reader), SETTLE_MS);
        return () => clearTimeout(timer);
    }, [docId, reader, lastReaders]);

    const text = heldImagesText(held, t);
    const said = useRef(text);
    useEffect(() => {
        if (said.current === text) return;
        said.current = text;
        announce(text);
    }, [text]);

    const action = heldImagesAction(held, t);
    const ActionIcon = sendsAdded(held) ? Send : RefreshCcw;
    return (
        <Swap keyed={text} className="doc-held">
            <div className="doc-held-body">
                <p className={`doc-held-text${onlyWaits(held) ? ' doc-held-note' : ''}`}>{text}</p>
                {readsSoon(held) ? null : action ? (
                    <button
                        type="button"
                        className="btn-secondary doc-held-action"
                        onClick={(e) => { e.stopPropagation(); onRead(); }}
                        title={action.full}
                        aria-label={t('docs.held.aria', { action: action.full, name })}
                        disabled={reading || disabled || settling}
                    >
                        <ActionIcon size={14} aria-hidden="true" />
                        <span>{reading ? t('docs.held.reading') : action.label}</span>
                    </button>
                ) : (
                    <button type="button" className="link-btn doc-held-setting" onClick={(e) => { e.stopPropagation(); onOpenSetting(); }}>
                        {openVisionSettingText(t)}
                    </button>
                )}
            </div>
        </Swap>
    );
}
