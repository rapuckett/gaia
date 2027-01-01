// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MODULES = join(__dirname, '../../modules');
const names = readdirSync(MODULES).filter((name) => existsSync(join(MODULES, name, 'expo-module.config.json')));

const PLATFORMS = [
    ['iOS', 'ios', '.swift'],
    ['Android', 'android/src/main', '.kt'],
] as const;

/** A module's native code on one platform; empty where it has none. */
function sources(module: string, folder: string, extension: string): string[] {
    const root = join(MODULES, module, folder);
    if (!existsSync(root)) return [];
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith(extension))
        .map((file) => readFileSync(join(root, file), 'utf8'));
}

function declared(module: string, native: string[]): string[] {
    return native
        .filter((source) => source.includes('ModuleDefinition'))
        .flatMap((source) => [...source.matchAll(/^\s*Events\(([^)]*)\)/gm)])
        .flatMap(([, list]) => list!.split(',').map((entry) => entry.trim()).filter(Boolean))
        .map((entry) => {
            const literal = /^"([^"]+)"$/.exec(entry);
            if (!literal) throw new Error(`${module} declares the event ${entry} without its name in quotes, so this test can't read it`);
            return literal[1]!;
        });
}

// On iOS an event reaches the listeners of every module that declares its name.
describe.each(PLATFORMS)("our modules' events on %s", (_platform, folder, extension) => {
    it('each have a name no other module uses', () => {
        const owners = new Map<string, string[]>();
        for (const module of names) {
            for (const event of declared(module, sources(module, folder, extension))) owners.set(event, [...(owners.get(event) ?? []), module]);
        }
        expect(owners.size).toBeGreaterThan(0);
        expect([...owners].filter(([, modules]) => modules.length > 1)).toEqual([]);
    });

    it('are declared under the names that are sent and listened for', () => {
        const unknown = names.flatMap((module) => {
            const native = sources(module, folder, extension);
            if (native.length === 0) return [];
            const events = declared(module, native);
            const sent = [...native.join('\n').matchAll(/(?:sendEvent|On(?:Start|Stop)Observing)\("([^"]+)"/g)].map(([, event]) => event!);
            const script = readFileSync(join(MODULES, module, 'index.ts'), 'utf8');
            const heard = [...script.matchAll(/addListener\??\(\w+: ('[^,]+'),/g)].flatMap(([, union]) => [...union!.matchAll(/'([^']+)'/g)].map(([, event]) => event!));
            return [...sent, ...heard].filter((event) => !events.includes(event)).map((event) => `${module}: ${event}`);
        });
        expect(unknown).toEqual([]);
    });
});
