// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { nativeNoticesForBuild } from './nativeNotices';
import npmNotices from './notices.gen.json';

export interface NoticeEntry {
    /** `name@version`: the detail route's parameter, unique across npm and native entries. */
    id: string;
    name: string;
    version: string;
    license: string;
    licenseText: string;
    copyright?: string;
}

export function noticeId(name: string, version: string): string {
    return `${name}@${version}`;
}

const byName = (a: NoticeEntry, b: NoticeEntry) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en') || a.version.localeCompare(b.version, 'en', { numeric: true });

/** Every notice this build owes, by name: the npm packages, and the native libraries only when the build links them. */
export function buildNotices(): NoticeEntry[] {
    const npm = npmNotices.map((n) => ({ ...n, id: noticeId(n.name, n.version) }));
    const native = nativeNoticesForBuild().map((n) => ({ ...n, id: noticeId(n.name, n.version) }));
    return [...npm, ...native].sort(byName);
}

export function findNotice(id: string): NoticeEntry | undefined {
    return buildNotices().find((n) => n.id === id);
}
