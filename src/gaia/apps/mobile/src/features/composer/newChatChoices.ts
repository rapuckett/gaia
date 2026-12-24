// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import type { PermissionMode } from '@/api/client.types';
import { useNextChatDocs } from '@/features/documents/nextChatDocs';

import { useNextChatFolder } from './nextChatFolder';

interface Switches {
    private: boolean;
    internet: boolean;
    mode: PermissionMode;
}

/** What the next new chat is made with. Messages waiting for that chat are kept with it. */
export interface NewChatChoices extends Switches {
    documents: string[];
    folder: string | null;
}

const DEFAULTS: Switches = { private: false, internet: true, mode: 'ask' };

// `satisfies` fails the build when the PC gains a mode this list doesn't know.
const MODES = { ask: true, auto: true, workspace: true, full_access: true } satisfies Record<PermissionMode, true>;

/** Shared by the start page and New chat, so what a page shows is what its waiting messages get. */
export const useNewChatSwitches = create<Switches>(() => ({ ...DEFAULTS }));

export function readNewChatChoices(): NewChatChoices {
    const { private: isPrivate, internet, mode } = useNewChatSwitches.getState();
    return { private: isPrivate, internet, mode, documents: useNextChatDocs.getState().ids, folder: useNextChatFolder.getState().path };
}

/** With no argument, back to the defaults. */
export function setNewChatChoices({ documents, folder, ...switches }: NewChatChoices = { ...DEFAULTS, documents: [], folder: null }): void {
    useNewChatSwitches.setState(switches);
    useNextChatDocs.setState({ ids: documents });
    useNextChatFolder.setState({ path: folder });
}

export function onNewChatChoices(changed: () => void): () => void {
    const stops = [useNewChatSwitches.subscribe(changed), useNextChatDocs.subscribe(changed), useNextChatFolder.subscribe(changed)];
    return () => stops.forEach((stop) => stop());
}

/** Saved choices, or null when any part is missing or unknown: a guess could send a private message openly. */
export function parseNewChatChoices(saved: unknown): NewChatChoices | null {
    const c = saved as Partial<Record<keyof NewChatChoices, unknown>> | null | undefined;
    if (!c || typeof c !== 'object') return null;
    const { private: isPrivate, internet, mode, documents, folder } = c;
    if (typeof isPrivate !== 'boolean' || typeof internet !== 'boolean') return null;
    if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) return null;
    if (!Array.isArray(documents) || !documents.every((id) => typeof id === 'string')) return null;
    if (folder !== null && typeof folder !== 'string') return null;
    return { private: isPrivate, internet, mode: mode as PermissionMode, documents, folder };
}

export function sameChoices(a: NewChatChoices, b: NewChatChoices): boolean {
    return a.private === b.private && a.internet === b.internet && a.mode === b.mode && a.folder === b.folder && a.documents.join('\n') === b.documents.join('\n');
}
