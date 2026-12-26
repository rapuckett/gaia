// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { CHIP_GAP, collapsedChips, FOLDER_SHORT_WIDTH, folderRoom, ICON_ONLY_WIDTH, modelRoom } from './chipRoom';

const FULL = { folder: 90, private: 100, permission: 70, model: 200 };

describe('collapsedChips', () => {
    it('keeps every label when the chips fit one line', () => {
        expect(collapsedChips(FULL, 500)).toEqual([]);
        expect(collapsedChips({ ...FULL, meter: 80 }, 600)).toEqual([]);
    });

    it('protects the model: the others collapse for its full width before its name is cut', () => {
        expect(collapsedChips({ ...FULL, meter: 80, model: 150 }, 440)).toEqual(['meter', 'folder']);
    });

    it('drops the meter bar first, then Folder, then Private, then Permission', () => {
        const all = { ...FULL, meter: 80 };
        expect(collapsedChips(all, 540)).toEqual(['meter']);
        expect(collapsedChips(all, 500)).toEqual(['meter', 'folder']);
        expect(collapsedChips(all, 450)).toEqual(['meter', 'folder', 'private']);
        expect(collapsedChips(all, 100)).toEqual(['meter', 'folder', 'private', 'permission', 'meterWord']);
    });

    // Widths as the new-chat row measures them at 390 px (web): 227 between Attach and Send.
    const NEW_CHAT = { permission: 70, private: 100, model: 132 };

    it('fits the model name whole at 390 px once Permission and Private are icons', () => {
        const collapsed = collapsedChips(NEW_CHAT, 227);
        expect(collapsed).toEqual(['private', 'permission']);
        const icons = collapsed.length * ICON_ONLY_WIDTH;
        expect(icons + NEW_CHAT.model + CHIP_GAP * 2).toBeLessThanOrEqual(227);
    });

    it("shows the model's place only when it fits, and drops it before the name is cut", () => {
        expect(collapsedChips({ ...NEW_CHAT, place: 177 }, 227)).toEqual(['private', 'permission', 'place']);
        expect(collapsedChips({ ...NEW_CHAT, place: 177 }, 270)).toEqual(['private', 'permission']);
        expect(collapsedChips({ ...NEW_CHAT, place: 177 }, 400)).toEqual([]);
    });

    it("drops the meter's text last, only when that lets the model's name fit", () => {
        const row = { ...NEW_CHAT, meter: 80 };
        expect(collapsedChips(row, 265)).toEqual(['meter', 'private', 'permission']);
        expect(collapsedChips(row, 250)).toEqual(['meter', 'private', 'permission', 'meterWord']);
        expect(collapsedChips({ ...row, meterWord: 30 }, 250)).toEqual(['meter', 'private', 'permission', 'meterWord']);
        expect(collapsedChips({ ...row, meterWord: 30 }, 259)).toEqual(['meter', 'private', 'permission', 'meterWord']);
        expect(collapsedChips({ ...row, meterWord: 30 }, 262)).toEqual(['meter', 'private', 'permission']);
    });

    it('skips chips that are absent and treats an unmeasured row as fitting', () => {
        expect(collapsedChips({ private: 100, model: 300 }, 50)).toEqual(['private']);
        expect(collapsedChips(FULL, 0)).toEqual([]);
    });

    it('keeps the Internet chip spelled out while off, and drops its label like Research while on', () => {
        const row = { research: 70, internet: 110, permission: 70, private: 100, model: 132 };
        expect(collapsedChips(row, 400)).toEqual(['research', 'internet', 'private']);
        const off = { research: 70, internetOff: 110, permission: 70, private: 100, model: 132 };
        expect(collapsedChips(off, 400)).not.toContain('internetOff');
    });

    it('shortens the off Internet chip to "Off" only after every other chip has given way', () => {
        const off = { research: 70, internetOff: 110, internetOffShort: 50, permission: 70, private: 100, model: 132 };
        expect(collapsedChips(off, 400)).toEqual(['research', 'private', 'permission']);
        expect(collapsedChips(off, 370)).toEqual(['research', 'private', 'permission', 'internetOffShort']);
    });

    it('gives up the agent chip right after the folder', () => {
        const all = { ...FULL, meter: 80, agent: 120 };
        expect(collapsedChips(all, 660)).toEqual(['meter']);
        expect(collapsedChips(all, 620)).toEqual(['meter', 'folder']);
        expect(collapsedChips(all, 560)).toEqual(['meter', 'folder', 'agent']);
    });

    it('drops the Research label before anything else, at 390 px and with the meter present', () => {
        const row = { research: 70, permission: 70, private: 100, model: 132 };
        expect(collapsedChips(row, 400)).toEqual([]);
        expect(collapsedChips(row, 227)).toEqual(['research', 'private', 'permission']);
        expect(collapsedChips({ ...row, folder: 90, meter: 80 }, 480)).toEqual(['research', 'meter', 'folder']);
        expect(collapsedChips(row, 380)).toEqual(['research']);
    });

    describe('the cloud cost', () => {
        const ROW = { permission: 65, research: 82, model: 79, spend: 133, spendChat: 41 };

        it('shows in full while it fits', () => {
            expect(collapsedChips(ROW, 400)).toEqual([]);
        });

        it('drops its "today" part first, then leaves the row, both before any chip gives up its label', () => {
            expect(collapsedChips(ROW, 330)).toEqual(['spendToday']);
            expect(collapsedChips(ROW, 300)).toEqual(['spendToday']);
            expect(collapsedChips(ROW, 250)).toEqual(['spend']);
        });

        it('takes back the room a later step freed', () => {
            // 228 fits the chips with Research as an icon, but not the cost beside them.
            expect(collapsedChips(ROW, 270)).toEqual(['spend']);
            expect(collapsedChips(ROW, 228)).toEqual(['spend', 'research']);
        });
    });
});

describe('a lost model in a narrow row', () => {
    const row = { meter: 140, meterWord: 40, model: 250 };

    it('drops the word "Context" first, then leaves the name the room that is over', () => {
        expect(collapsedChips(row, 400)).toEqual([]);
        expect(collapsedChips(row, 360)).toEqual(['meter']);
        expect(collapsedChips(row, 260)).toEqual(['meter', 'meterWord']);
        // The lone "41%" is still a 44 pt target.
        expect(modelRoom(row, 260)).toBe(260 - 44 - CHIP_GAP);
    });

    it('leaves a row that fits as it was, with room for the whole name', () => {
        expect(collapsedChips(row, 398)).toEqual([]);
        expect(modelRoom(row, 398)).toBe(250);
    });
});

describe('folderRoom', () => {
    const chips = { folder: 190, permission: 70 };

    it('cuts a long folder name to the room left rather than dropping it', () => {
        expect(collapsedChips(chips, 200)).toEqual([]);
        expect(folderRoom(chips, 200)).toBe(200 - 70 - CHIP_GAP);
    });

    it('gives the name up only when even a short one does not fit', () => {
        const least = FOLDER_SHORT_WIDTH + 70 + CHIP_GAP;
        expect(folderRoom(chips, least)).toBe(FOLDER_SHORT_WIDTH);
        expect(collapsedChips(chips, least - 1)).toContain('folder');
        expect(folderRoom(chips, least - 1)).toBeUndefined();
    });
});
