// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

import { detectLargePaste, pastedTextFile, withoutPaste } from './pasteOffer';

jest.mock('expo-file-system', () => ({
    Paths: { cache: 'file:///cache' },
    Directory: class {
        uri: string;
        constructor(dir: string, name: string) {
            this.uri = `${dir}/${name}`;
        }
        create() {}
    },
    File: class {
        uri: string;
        constructor(dir: { uri: string }, name: string) {
            this.uri = `${dir.uri}/${name}`;
        }
        create() {}
        async write() {}
    },
}));

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

describe('detectLargePaste', () => {
    it('finds a run of 30 lines or more inserted in one change, wherever it landed', () => {
        const paste = lines(30);
        expect(detectLargePaste('', paste)).toEqual({ text: paste, body: paste, start: 0, lines: 30 });
        expect(detectLargePaste('Why?\n', `Why?\n${paste}`)).toMatchObject({ start: 5, lines: 30 });
        expect(detectLargePaste('Why?\nThanks', `Why?\n${paste}\nThanks`)).toMatchObject({ start: 5, lines: 30 });
    });

    it('ignores a small paste, typing and a deletion', () => {
        expect(detectLargePaste('', lines(29))).toBeNull();
        expect(detectLargePaste('abc', 'abcd')).toBeNull();
        expect(detectLargePaste(lines(40), '')).toBeNull();
    });
});

describe('withoutPaste', () => {
    const paste = { text: lines(30), body: lines(30), start: 5, lines: 30 };

    it('takes out exactly the run and the line break that set it apart', () => {
        expect(withoutPaste(`Why?\n${paste.text}\nThanks`, paste)).toBe('Why?\nThanks');
        expect(withoutPaste(`Why?\n${paste.text}`, paste)).toBe('Why?');
        expect(withoutPaste(paste.text, { ...paste, start: 0 })).toBe('');
        expect(withoutPaste(`${paste.text}\nWhy?`, { ...paste, start: 0 })).toBe('Why?');
    });

    it('leaves text alone when the run is no longer there', () => {
        expect(withoutPaste('Why? edited', paste)).toBeNull();
    });
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('pastedTextFile', () => {
    it('reports the UTF-8 byte length of the file, not the UTF-16 length of the string', async () => {
        const body = Array.from({ length: 30 }, () => 'café 日本語 🙂').join('\n');
        const file = await pastedTextFile({ text: body, body, start: 0, lines: 30 });
        expect(body.length).not.toBe(new TextEncoder().encode(body).length);
        expect(file.size).toBe(new TextEncoder().encode(body).length);
    });
});
