// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { buildInfo, deviceInfo } from '@/features/offline/eval/buildInfo';
import { shareFile } from '@/features/share/shareFile';

import { diskProblem, loadedSnapshot, MAX_LINES } from './diagLog';

/** The file's header: the build, the phone's model and OS, and the time. Never the phone's name or anything about its owner. */
export function diagnosticsHeader(now: Date): string[] {
    const build = buildInfo();
    const device = deviceInfo();
    return [
        'GAIA diagnostics',
        `App: ${build.version ?? 'unknown'} (build ${build.number ?? 'unknown'})`,
        `OS: ${Platform.OS} ${device.os_version ?? 'unknown'}`,
        `Device: ${device.model ?? 'unknown'} (${device.model_name ?? 'unknown'})`,
        `Time: ${now.toISOString()}`,
        `Saved copy: ${diskProblem() ?? 'ok'}`,
        `Lines: the newest ${MAX_LINES}, oldest first`,
        '',
    ];
}

/** gaia-diagnostics-20261213-170512.txt, the time in UTC. */
export function diagnosticsFileName(now: Date): string {
    return `gaia-diagnostics-${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.txt`;
}

/** Writes the header and the ring's lines to a text file and opens the share sheet; the file is deleted once the sheet closes. */
export async function shareDiagnostics(now = new Date()): Promise<void> {
    const lines = await loadedSnapshot();
    const body = [...diagnosticsHeader(now), ...(lines.length > 0 ? lines : ['(no lines yet)']), ''].join('\n');
    const file = new File(Paths.cache, diagnosticsFileName(now));
    if (file.exists) file.delete();
    file.create();
    try {
        await file.write(body);
        await shareFile(file.uri, { mimeType: 'text/plain' });
    } finally {
        if (file.exists) file.delete();
    }
}
