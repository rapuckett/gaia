// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import type { PermissionMode } from '@/api/client.types';
import { useNextChatDocs } from '@/features/documents/nextChatDocs';

import { useNextChatFolder } from './nextChatFolder';

export interface NewChatSwitches {
    private: boolean;
    internet: boolean;
    mode: PermissionMode;
}

/** What the next new chat is made with. Messages waiting for that chat are kept with it. */
export interface NewChatChoices extends NewChatSwitches {
    documents: string[];
    folder: string | null;
}

/** What holds while nothing else is known; a start page shows the PC's own start mode instead of this one once it has read it. */
export const DEFAULT_SWITCHES: NewChatSwitches = { private: false, internet: true, mode: 'ask' };

// `satisfies` fails the build when the PC gains a mode this list doesn't know.
const MODES = { ask: true, auto: true, workspace: true, full_access: true } satisfies Record<PermissionMode, true>;

const isMode = (mode: unknown): mode is PermissionMode => typeof mode === 'string' && Object.hasOwn(MODES, mode);

/** A saved mode: null when none was saved, and Ask for one this app doesn't know. */
export function parseSavedMode(saved: unknown): PermissionMode | null {
    if (saved === undefined || saved === null) return null;
    return isMode(saved) ? saved : 'ask';
}

/** The one of two modes that asks more. Workspace and Auto each run things the other asks about, so between those two it is Ask. */
export function stricterMode(a: PermissionMode, b: PermissionMode): PermissionMode {
    if (a === b || b === 'full_access') return a;
    return a === 'full_access' ? b : 'ask';
}

/** The switches of the messages in the new-chat line. With none there each start page has its own (`usePageSwitches`). */
export const useNewChatSwitches = create<NewChatSwitches>(() => ({ ...DEFAULT_SWITCHES }));

export function readNewChatChoices(): NewChatChoices {
    return { ...useNewChatSwitches.getState(), documents: useNextChatDocs.getState().ids, folder: useNextChatFolder.getState().path };
}

/** With no argument, back to the defaults. */
export function setNewChatChoices({ documents, folder, ...switches }: NewChatChoices = { ...DEFAULT_SWITCHES, documents: [], folder: null }): void {
    useNewChatSwitches.setState(switches);
    useNextChatDocs.setState({ ids: documents });
    useNextChatFolder.setState({ path: folder });
}

export function onNewChatChoices(changed: () => void): () => void {
    const stops = [useNewChatSwitches.subscribe(changed), useNextChatDocs.subscribe(changed), useNextChatFolder.subscribe(changed)];
    return () => stops.forEach((stop) => stop());
}

/** Saved choices, or null when any part is missing or unknown: a guess could send a private message openly. Only a missing mode is known: Ask, the strictest. */
export function parseNewChatChoices(saved: unknown): NewChatChoices | null {
    const c = saved as Partial<Record<keyof NewChatChoices, unknown>> | null | undefined;
    if (!c || typeof c !== 'object') return null;
    const { private: isPrivate, internet, mode = 'ask', documents, folder } = c;
    if (typeof isPrivate !== 'boolean' || typeof internet !== 'boolean') return null;
    if (!isMode(mode)) return null;
    if (!Array.isArray(documents) || !documents.every((id) => typeof id === 'string')) return null;
    if (folder !== null && typeof folder !== 'string') return null;
    return { private: isPrivate, internet, mode, documents, folder };
}

export function sameSwitches(a: NewChatSwitches, b: NewChatSwitches): boolean {
    return a.private === b.private && a.internet === b.internet && a.mode === b.mode;
}

export function sameChoices(a: NewChatChoices, b: NewChatChoices): boolean {
    return sameSwitches(a, b) && a.folder === b.folder && a.documents.join('\n') === b.documents.join('\n');
}
