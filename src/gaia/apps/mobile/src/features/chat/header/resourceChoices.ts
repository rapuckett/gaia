// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import * as core from '@webui/utils/resourceChoices.core';

const KEY = 'gaia.resourceMonitor.tiles';

interface Actions {
    /** The strip came on: every hardware stat that isn't off shows. */
    showHardware(): void;
    /** Stats that had activity show from now on; `visible` is whether the strip is on. */
    reveal(kinds: readonly core.TileKind[], visible: boolean): void;
    close(kind: core.TileKind): void;
    undoClose(): void;
    keepHidden(): void;
    setTile(kind: core.TileKind, on: boolean): void;
    setAuto(auto: boolean): void;
    dismissHint(): void;
    setUnit(unit: core.TempUnit): void;
    resetTiles(visible: boolean): void;
}

/** Which stats the strip shows, kept on this phone like the PC keeps its own. */
export const useResourceChoices = create<core.Choices & Actions>((set, get) => {
    const apply = (patch: Partial<core.Choices> | null) => {
        if (patch) set(patch);
    };
    return {
        ...core.initialChoices(),
        showHardware: () => apply(core.showHardware(get())),
        reveal: (kinds, visible) => apply(core.reveal(get(), kinds, visible)),
        close: (kind) => apply(core.close(get(), kind)),
        undoClose: () => apply(core.undoClose(get())),
        keepHidden: () => apply(core.keepHidden(get())),
        setTile: (kind, on) => apply(core.setTile(get(), kind, on)),
        setAuto: (auto) => apply(core.setAuto(auto)),
        dismissHint: () => apply(core.dismissHint()),
        setUnit: (unit) => set({ unit }),
        resetTiles: (visible) => apply(core.resetTiles(get(), visible)),
    };
});

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

useResourceChoices.subscribe((s, prev) => {
    if (s.auto === prev.auto && s.unit === prev.unit && s.hintSeen === prev.hintSeen && same(s.shown, prev.shown) && same(s.off, prev.off)) return;
    AsyncStorage.setItem(KEY, JSON.stringify(core.savedOf(s))).catch((err: unknown) => {
        console.error(`Could not save the resource stat choices: ${err instanceof Error ? err.message : String(err)}`);
    });
});

AsyncStorage.getItem(KEY)
    .then((raw) => {
        if (!raw) return;
        const saved = core.parseSaved(JSON.parse(raw) as Partial<core.SavedChoices>);
        useResourceChoices.setState({ ...saved, hint: saved.hintSeen ? 'seen' : useResourceChoices.getState().hint });
    })
    .catch((err: unknown) => {
        console.error(`Could not read the saved resource stat choices; showing stats as they become active: ${err instanceof Error ? err.message : String(err)}`);
    });
