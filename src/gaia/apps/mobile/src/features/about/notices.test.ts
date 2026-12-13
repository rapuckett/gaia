// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import fs from 'fs';
import path from 'path';

import npmNotices from './notices.gen.json';

const app = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as { dependencies: Record<string, string> };

describe('notices.gen.json', () => {
    it('has an entry, at the pinned version, for every production dependency (run `npm run notices` after a bump)', () => {
        const missing = Object.entries(app.dependencies)
            .filter(([name, version]) => !npmNotices.some((n) => n.name === name && n.version === version))
            .map(([name, version]) => `${name}@${version}`);
        expect(missing).toEqual([]);
    });

    it('gives every package a license id and some license text, once per name and version, sorted by name', () => {
        const ids = npmNotices.map((n) => `${n.name}@${n.version}`);
        expect(new Set(ids).size).toBe(ids.length);
        for (const n of npmNotices) {
            expect(n.license.trim()).not.toBe('');
            expect(n.licenseText.trim()).not.toBe('');
        }
        const names = npmNotices.map((n) => n.name.toLowerCase());
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    });
});
