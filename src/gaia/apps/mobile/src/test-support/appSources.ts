// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve, sep } from 'path';

/** The app's `src` folder. */
export const ROOT = resolve(__dirname, '..');

/** Every file of the app's own code, without tests and dev scenes. */
export function sources(dir = ROOT): { file: string; code: string }[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        const file = relative(ROOT, path).split(sep).join('/');
        if (statSync(path).isDirectory()) return ['app/dev', 'test-support'].includes(file) || name.startsWith('__') ? [] : sources(path);
        return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/scenes\.tsx?$/i.test(name) ? [{ file, code: readFileSync(path, 'utf8') }] : [];
    });
}

/** A store however it is declared, so one that isn't exported or is named otherwise is seen too. */
const STORE = /\bconst (\w+) = create(?:Store)?(?:<|\()/g;

/** Every zustand store the app makes, and its file. */
export const stores = () => sources().flatMap(({ file, code }) => (/from 'zustand/.test(code) ? [...code.matchAll(STORE)].map((m) => ({ file, name: m[1]! })) : []));
