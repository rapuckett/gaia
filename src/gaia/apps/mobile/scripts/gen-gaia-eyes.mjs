// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Scales the web UI's eyes sprite sheet 3x with nearest-neighbor into
// assets/gaia-eyes@3x.png, so the pixel art stays crisp on a phone.
//   node scripts/gen-gaia-eyes.mjs           write the file
//   node scripts/gen-gaia-eyes.mjs --check   exit 1 if the committed file is stale
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../../webui/src/assets/gaia-eyes.png');
const out = resolve(here, '../assets/gaia-eyes@3x.png');
const SCALE = 3;

const src = PNG.sync.read(readFileSync(source));
const dst = new PNG({ width: src.width * SCALE, height: src.height * SCALE });
for (let y = 0; y < dst.height; y++) {
    for (let x = 0; x < dst.width; x++) {
        const from = (Math.floor(y / SCALE) * src.width + Math.floor(x / SCALE)) * 4;
        src.data.copy(dst.data, (y * dst.width + x) * 4, from, from + 4);
    }
}
const bytes = PNG.sync.write(dst, { colorType: 6 });

if (process.argv.includes('--check')) {
    let current = null;
    try { current = readFileSync(out); } catch { /* missing */ }
    if (!current || !current.equals(bytes)) {
        console.error('gen-gaia-eyes: assets/gaia-eyes@3x.png is stale; run: npm run gen:gaia-eyes');
        process.exit(1);
    }
} else {
    writeFileSync(out, bytes);
}
