// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Directory, File, Paths } from 'expo-file-system';
import { AppState, Platform } from 'react-native';

import { inDemo } from '@/state/demo';

/** The kinds of line the ring keeps. Each line is `<kind> <epoch ms> <text>`. */
export type DiagKind = 'GAIA_DRAWER_SCROLL' | 'GAIA_VOICE_STEP';

/** The newest lines kept, in memory and on disk. */
export const MAX_LINES = 2000;
/** A longer line is cut, so the ring stays under MAX_LINES × MAX_LINE_CHARS (about 320 KB). */
export const MAX_LINE_CHARS = 160;
/** How long after a line the disk copy is rewritten; going to the background writes it at once. */
export const SAVE_DELAY_MS = 3000;

/** Where the ring's disk copy lives; a test swaps in its own. */
export interface DiagStore {
    read(): Promise<string | null>;
    write(text: string): Promise<void>;
}

let lines: string[] = [];
let store: DiagStore | null | undefined;
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let watchingAppState = false;
let saveProblem: string | null = null;

function problemText(err: unknown): string {
    return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** The disk copy, under the app's documents so it outlives a restart; null where the platform has none (web). */
function defaultStore(): DiagStore | null {
    if (Platform.OS === 'web') return null;
    const folder = new Directory(Paths.document, 'diagnostics');
    const file = new File(folder, 'diag.log');
    return {
        read: async () => (file.exists ? file.text() : null),
        write: async (text) => {
            folder.create({ idempotent: true, intermediates: true });
            await file.write(text);
        },
    };
}

function currentStore(): DiagStore | null {
    if (store === undefined) {
        try {
            store = defaultStore();
        } catch (err) {
            store = null;
            saveProblem = `no disk copy: ${problemText(err)}`;
        }
    }
    return store;
}

function trim(): void {
    // Trimmed in batches so a steady stream doesn't copy the array on every line.
    if (lines.length > MAX_LINES + 200) lines = lines.slice(-MAX_LINES);
}

/** Reads the last run's lines in front of this run's, once. */
function load(): Promise<void> {
    if (!loading) {
        const disk = currentStore();
        loading = disk
            ? disk.read().then(
                  (text) => {
                      const previous = text ? text.split('\n').filter(Boolean) : [];
                      lines = [...previous, ...lines];
                      trim();
                  },
                  (err: unknown) => {
                      saveProblem = `last run's lines unread: ${problemText(err)}`;
                  },
              )
            : Promise.resolve();
    }
    return loading;
}

async function save(): Promise<void> {
    saveTimer = null;
    const disk = currentStore();
    if (!disk) return;
    await load();
    try {
        await disk.write(snapshot().join('\n'));
        saveProblem = null;
    } catch (err) {
        saveProblem = `disk copy not saved: ${problemText(err)}`;
    }
}

function scheduleSave(): void {
    if (!watchingAppState) {
        watchingAppState = true;
        AppState.addEventListener('change', (state) => {
            if (state !== 'active' && saveTimer) {
                clearTimeout(saveTimer);
                void save();
            }
        });
    }
    if (saveTimer) return;
    saveTimer = setTimeout(() => void save(), SAVE_DELAY_MS);
    // Under Node (Jest) a pending save must not hold the process open; the phone's timers have no unref.
    (saveTimer as { unref?: () => void }).unref?.();
}

/** Adds one line to the ring. `text` must hold only names, numbers and booleans: never a message, a title, a chat id or anything typed. */
export function diagLine(kind: DiagKind, text: string): void {
    // The demo saves nothing, this log included.
    if (inDemo()) return;
    const line = `${kind} ${Date.now()} ${text}`;
    lines.push(line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS - 1)}…` : line);
    trim();
    void load();
    scheduleSave();
}

/** A value a structured line may carry. Strings are left out on purpose: they are how text leaks. */
export type DiagValue = number | boolean;

/** `<event> k=v …`, numbers rounded. */
export function formatFields(event: string, fields: Record<string, DiagValue> = {}): string {
    const parts = [event];
    for (const [key, value] of Object.entries(fields)) parts.push(`${key}=${typeof value === 'number' ? Math.round(value) : value}`);
    return parts.join(' ');
}

/** The ring's lines, oldest first. */
export function snapshot(): string[] {
    return lines.slice(-MAX_LINES);
}

/** The ring once the last run's lines are in, for a share. */
export async function loadedSnapshot(): Promise<string[]> {
    await load();
    return snapshot();
}

/** Why the disk copy is missing or stale, or null when it is fine. */
export function diskProblem(): string | null {
    return saveProblem;
}

/** Tests only: empties the ring and uses `next` for the disk copy (null for none). */
export function resetDiagLog(next: DiagStore | null = null): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    lines = [];
    store = next;
    loading = null;
    saveProblem = null;
}
