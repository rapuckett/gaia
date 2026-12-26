// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

export type ChipId = 'spend' | 'research' | 'folder' | 'private' | 'internet' | 'internetOff' | 'permission' | 'model' | 'meter' | 'agent';
/** What the row can take back for room: a chip's label, or the place after the model's name ("Gemma 4 E4B · Local"). */
/** `spendToday` is the spend chip without its "· today" part; `spendChat` measures it that way. */
export type RoomId = ChipId | 'place' | 'meterWord' | 'spendToday' | 'spendChat' | 'internetOffShort';

/** `internetOff` (the Internet chip while off) never loses its words: every other chip gives way first, and only then does it shorten "Internet: Off" to "Off" (`internetOffShort`, last). */
/** Chips give up their label in the desktop's order: Research's label first (its icon and tooltip still say what it is), then the meter's bar (and the spend with it), then the folder's name, then the agent's, then Private and Permission, then the model's place, which the desktop's chip cuts first from its text, then the meter's "Context" word (all its text, when there is no reading yet). The model's name never goes; the row scrolls instead. */
export const COLLAPSE_ORDER: readonly RoomId[] = ['spendToday', 'spend', 'research', 'internet', 'meter', 'folder', 'agent', 'private', 'permission', 'place', 'meterWord', 'internetOffShort'];

export const CHIP_GAP = 8;
/** A collapsed chip is its icon in a box this wide; its touch target reaches 44 through hit slop, so two of them `CHIP_GAP` apart don't overlap. */
export const ICON_ONLY_WIDTH = 36;
/** The context meter's bar and its gap; without it the meter is its percentage alone. */
export const METER_BAR_WIDTH = 48;

/** A long folder name is cut down to a chip this wide (icon, a few letters, "…" and "+N") before the chip gives up its name. */
export const FOLDER_SHORT_WIDTH = 96;
/** A chip's touch target, which a lone percentage is narrower than. */
const TOUCH_WIDTH = 44;
const widthIn = (full: Partial<Record<RoomId, number>>, id: RoomId): number | undefined => {
    const w = full[id];
    return w === undefined || w <= 0 ? undefined : w;
};

const presentChips = (full: Partial<Record<RoomId, number>>) =>
    (['spend', 'research', 'internet', 'internetOff', 'folder', 'agent', 'private', 'permission', 'model', 'meter'] as const).filter((id) => widthIn(full, id) !== undefined);

/** The row's width with `collapsed` given way. */
function rowWidth(full: Partial<Record<RoomId, number>>, collapsed: readonly RoomId[]): number {
    const width = (id: RoomId) => widthIn(full, id);
    const present = presentChips(full);
    const placed = width('place') !== undefined && !collapsed.includes('place');
    return (
        present.reduce((sum, id) => {
            if (id === 'spend') return collapsed.includes('spend') ? sum : sum + ((collapsed.includes('spendToday') ? width('spendChat') : undefined) ?? width('spend') ?? 0);
            if (id === 'internetOff') return sum + ((collapsed.includes('internetOffShort') ? width('internetOffShort') : undefined) ?? width(id) ?? 0);
            if (id === 'model') return sum + ((placed ? width('place') : width('model')) ?? 0);
            if (!collapsed.includes(id)) return sum + (id === 'folder' ? Math.min(width(id) ?? 0, FOLDER_SHORT_WIDTH) : (width(id) ?? 0));
            if (id === 'meter') return sum + (collapsed.includes('meterWord') ? Math.max(TOUCH_WIDTH, width('meterWord') ?? 0) : Math.max(0, (width(id) ?? 0) - METER_BAR_WIDTH));
            return sum + ICON_ONLY_WIDTH;
        }, 0) +
        CHIP_GAP * Math.max(0, present.length - 1 - (collapsed.includes('spend') ? 1 : 0))
    );
}

/** The width left for the model chip once the others have given way; undefined until both are measured. */
export function modelRoom(full: Partial<Record<RoomId, number>>, available: number): number | undefined {
    const model = widthIn(full, 'model');
    if (available <= 0 || model === undefined) return undefined;
    const collapsed = collapsedChips(full, available);
    const shown = (!collapsed.includes('place') ? widthIn(full, 'place') : undefined) ?? model;
    return available - (rowWidth(full, collapsed) - shown);
}

/** The widest the folder chip may be while it shows its name; undefined when it shows none. */
export function folderRoom(full: Partial<Record<RoomId, number>>, available: number): number | undefined {
    const folder = widthIn(full, 'folder');
    if (available <= 0 || folder === undefined) return undefined;
    const collapsed = collapsedChips(full, available);
    if (collapsed.includes('folder')) return undefined;
    const short = Math.min(folder, FOLDER_SHORT_WIDTH);
    return Math.max(short, available - (rowWidth(full, collapsed) - short));
}

/** What must give way (chips to their icon, the meter to no bar, the model to its name without its place) so the measured row fits `available`. `model` is the chip with its name, `place` the same chip with its place too, `meterWord` the meter's value alone (unmeasured: no text at all). Absent (0 or unmeasured) items count for nothing. */
export function collapsedChips(full: Partial<Record<RoomId, number>>, available: number): RoomId[] {
    if (available <= 0) return [];
    const width = (id: RoomId): number | undefined => {
        const w = full[id];
        return w === undefined || w <= 0 ? undefined : w;
    };
    const present = presentChips(full);
    const collapsed: RoomId[] = [];
    const placed = () => width('place') !== undefined && !collapsed.includes('place');
    const total = () => rowWidth(full, collapsed);
    for (const id of COLLAPSE_ORDER) {
        if (total() <= available) break;
        const applies = id === 'place' ? placed() : id === 'meterWord' ? present.includes('meter') : id === 'internetOffShort' ? present.includes('internetOff') && width('internetOffShort') !== undefined : id === 'spendToday' ? present.includes('spend') && width('spendChat') !== undefined : (present as readonly RoomId[]).includes(id);
        if (applies) collapsed.push(id);
    }
    // The cost is first to give way, but takes back whatever room the later steps freed.
    for (const id of ['spend', 'spendToday'] as const) {
        const at = collapsed.indexOf(id);
        if (at < 0) continue;
        collapsed.splice(at, 1);
        if (total() > available) collapsed.splice(at, 0, id);
    }
    return collapsed;
}
