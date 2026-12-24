// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { pastedFile, sweepTempFiles } from './shareTemp';

const mockDisk = new Set<string>();
jest.mock('expo-file-system', () => {
    class File {
        path: string;
        name: string;
        constructor(folder: { path: string }, name: string) {
            this.name = name;
            this.path = `${folder.path}/${name}`;
        }
        create() {
            mockDisk.add(this.path);
        }
        delete() {
            mockDisk.delete(this.path);
        }
    }
    class Directory {
        path: string;
        constructor(...parts: string[]) {
            this.path = parts.join('/');
        }
        create() {}
        get exists() {
            return [...mockDisk].some((f) => f.startsWith(`${this.path}/`));
        }
        delete() {
            for (const f of mockDisk) if (f.startsWith(`${this.path}/`)) mockDisk.delete(f);
        }
        list() {
            return [...mockDisk].filter((f) => f.lastIndexOf('/') === this.path.length).map((f) => new File(this, f.slice(this.path.length + 1)));
        }
    }
    return { File, Directory, Paths: { cache: 'cache' } };
});

afterEach(() => mockDisk.clear());

it('clears pasted text and images, this version\'s and earlier ones\', and nothing else', () => {
    pastedFile('pasted-text-40-lines.txt');
    const others = ['cache/screenshot-notes.png', 'cache/pasted-text.txt', 'cache/ImagePicker/photo.jpg'];
    for (const f of ['cache/pasted-text-31-lines.txt', 'cache/screenshot-2026-12-23-18-19-04.png', 'cache/gaia-image-1.png', 'cache/pc-files/a.pdf', ...others]) mockDisk.add(f);
    sweepTempFiles();
    expect([...mockDisk]).toEqual(others);
});

it('gives two pastes with the same name a file each, so neither replaces one still uploading', () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValueOnce(1).mockReturnValueOnce(2);
    pastedFile('pasted-text-40-lines.txt');
    pastedFile('pasted-text-40-lines.txt');
    now.mockRestore();
    expect(mockDisk.size).toBe(2);
});
