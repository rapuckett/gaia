// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const webui = path.resolve(__dirname, '../webui/src');

const config = getDefaultConfig(__dirname);

// All of webui's source, so any `@webui/*` import resolves; Metro bundles only what the app imports.
config.watchFolders = [...(config.watchFolders ?? []), webui];
// Packages for files under webui (an imported png's asset registry, too) resolve from the app, as in jest.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];

// MathJax's SVG output imports its default font; the TeX font is the one drawn (MathJax's `#default-font` switch).
const MATHJAX_FONT = '#default-font/';
// remark-math needs only the syntax; the package's index also loads KaTeX for HTML output.
const MATH_SYNTAX = path.resolve(__dirname, 'node_modules/micromark-extension-math/lib/syntax.js');
// The offline eval's task set ships only in builds that link the offline engine; a production build without it gets an empty module.
const OFFLINE_TASKS = path.resolve(__dirname, 'src/features/offline/offlineTasks.gen.ts');
const stripOfflineTasks = process.env.APP_ENV === 'production' && process.env.GAIA_OFFLINE_ENGINE !== '1';
const resolveUpstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
    const resolve = resolveUpstream ?? context.resolveRequest;
    if (moduleName.startsWith(MATHJAX_FONT)) return resolve(context, `@mathjax/mathjax-tex-font/cjs/${moduleName.slice(MATHJAX_FONT.length)}`, platform);
    if (moduleName === 'micromark-extension-math') return { type: 'sourceFile', filePath: MATH_SYNTAX };
    // Web UI files that name their DOM icon set get the phone's native one (same icon names).
    if (moduleName === 'lucide-react') return resolve(context, 'lucide-react-native', platform);
    const resolution = resolve(context, moduleName, platform);
    if (stripOfflineTasks && resolution.type === 'sourceFile' && resolution.filePath === OFFLINE_TASKS) return { type: 'empty' };
    return resolution;
};

// The dev gallery is for development configs (gallery builds, web shots); a production bundle leaves it out.
if (process.env.APP_ENV === 'production') {
    const devRoutes = new RegExp(`${path.join(__dirname, 'src/app/dev').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/.*`);
    const existing = config.resolver.blockList;
    config.resolver.blockList = [...(Array.isArray(existing) ? existing : existing ? [existing] : []), devRoutes];
}

module.exports = config;
