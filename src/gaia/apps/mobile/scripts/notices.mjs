// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Walks the app's production dependency tree in node_modules (dependencies, optionalDependencies and the
// peers that are installed, never devDependencies) and writes src/features/about/notices.gen.json: one
// {name, version, license, licenseText} per package, for Settings > About > Open source licenses.
//   node scripts/notices.mjs           write the file
//   node scripts/notices.mjs --check   exit 1 if the committed file is stale
// A package with no license file gets "Licensed under <SPDX id>." plus its repository URL as the text; the
// run prints those names.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const out = resolve(root, 'src/features/about/notices.gen.json');

const LICENSE_FILE = /^(licen[sc]e|licen[sc]es|copying|unlicen[sc]e)([-._ ].*)?(\.(md|txt|markdown))?$/i;

function readJson(file) {
    return JSON.parse(readFileSync(file, 'utf8'));
}

/** Node's lookup: the nearest node_modules/<name> from `from` up to the app. */
function resolvePackage(name, from) {
    for (let dir = from; ; dir = dirname(dir)) {
        const candidate = join(dir, 'node_modules', name);
        if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
        if (dir === root || dir === dirname(dir)) return null;
    }
}

function licenseId(pkg) {
    const { license, licenses } = pkg;
    if (typeof license === 'string') return license;
    if (license && typeof license === 'object' && typeof license.type === 'string') return license.type;
    if (Array.isArray(licenses)) {
        const ids = licenses.map((l) => (typeof l === 'string' ? l : l?.type)).filter(Boolean);
        if (ids.length) return ids.length === 1 ? ids[0] : `(${ids.join(' OR ')})`;
    }
    return 'UNKNOWN';
}

function repositoryUrl(pkg) {
    const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    if (!raw) return typeof pkg.homepage === 'string' ? pkg.homepage : null;
    if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return `https://github.com/${raw}`;
    return raw.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/\.git$/, '');
}

function licenseFiles(dir) {
    return readdirSync(dir)
        .filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile())
        .sort();
}

function readText(file) {
    return readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').trim();
}

function entry(dir, pkg) {
    const license = licenseId(pkg);
    const files = licenseFiles(dir);
    if (files.length) {
        const texts = files.map((f) => readText(join(dir, f))).filter(Boolean);
        // Dual-license packages ship one file each; both texts belong to the notice.
        if (texts.length) return { entry: { name: pkg.name, version: pkg.version, license, licenseText: [...new Set(texts)].join('\n\n---\n\n') } };
    }
    const repo = repositoryUrl(pkg);
    const text = `Licensed under ${license}.${repo ? `\n\nSource: ${repo}` : ''}`;
    return { entry: { name: pkg.name, version: pkg.version, license, licenseText: text }, missing: `${pkg.name}@${pkg.version}` };
}

export function collect() {
    const app = readJson(join(root, 'package.json'));
    const seen = new Map();
    const missing = [];
    const walk = (name, from, optional) => {
        const dir = resolvePackage(name, from);
        if (!dir) {
            if (optional) return;
            throw new Error(`notices: ${name} is not installed (needed by ${from}). Run npm install in src/gaia/apps/mobile first.`);
        }
        const pkg = readJson(join(dir, 'package.json'));
        const key = `${pkg.name}@${pkg.version}`;
        if (seen.has(key)) return;
        const made = entry(dir, pkg);
        seen.set(key, made.entry);
        if (made.missing) missing.push(made.missing);
        for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, dir, false);
        for (const dep of Object.keys(pkg.optionalDependencies ?? {})) walk(dep, dir, true);
        for (const dep of Object.keys(pkg.peerDependencies ?? {})) {
            if (!pkg.peerDependenciesMeta?.[dep]?.optional) walk(dep, dir, true);
        }
    };
    for (const dep of Object.keys(app.dependencies ?? {})) walk(dep, root, false);
    const packages = [...seen.values()].sort(
        (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en') || a.version.localeCompare(b.version, 'en', { numeric: true }),
    );
    return { packages, missing: missing.sort() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { packages, missing } = collect();
    const text = `${JSON.stringify(packages, null, 1)}\n`;
    if (process.argv.includes('--check')) {
        if (!existsSync(out) || readFileSync(out, 'utf8') !== text) {
            console.error('notices: src/features/about/notices.gen.json is stale. Run `npm run notices` and commit it.');
            process.exit(1);
        }
        console.log(`notices: up to date (${packages.length} packages)`);
    } else {
        writeFileSync(out, text);
        console.log(`notices: wrote ${packages.length} packages to ${out}`);
    }
    if (missing.length) console.log(`notices: ${missing.length} packages have no license file (SPDX id and repository URL used):\n  ${missing.join('\n  ')}`);
}
