// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentType } from 'react';

import { LIBRARY_ROUTE } from '@/features/nav/routes';
import { SECTION_ORDER } from '@/features/settings/sections';

/* eslint-disable @typescript-eslint/no-require-imports */
/** Every page the demo can open, by its route. */
export const PAGES: Record<string, { load: () => { default: ComponentType }; params?: Record<string, string> }[]> = {
    index: [{ load: () => require('@/app/index') }],
    new: [{ load: () => require('@/app/new') }],
    connectors: [{ load: () => require('@/app/connectors') }],
    schedules: [{ load: () => require('@/app/schedules') }],
    settings: [
        { load: () => require('@/app/settings/index') },
        ...SECTION_ORDER.map((section) => ({ load: () => require('@/app/settings/[section]'), params: { section } })),
        { load: () => require('@/app/settings/licenses/index') },
    ],
    [LIBRARY_ROUTE]: [
        { load: () => require('@/app/(library)/documents') },
        { load: () => require('@/app/(library)/files'), params: { chat: 'demo-notes' } },
        { load: () => require('@/app/(library)/file-preview'), params: { chat: 'demo-notes', path: 'demo-none.md' } },
    ],
    logs: [{ load: () => require('@/app/logs') }],
    notifications: [{ load: () => require('@/app/notifications') }],
    memory: [{ load: () => require('@/app/memory') }],
    usage: [{ load: () => require('@/app/usage') }],
    'chat/[id]': [{ load: () => require('@/app/chat/[id]'), params: { id: 'demo-garden' } }],
};

/** On-device chat is hidden in the demo, so these send the person back to the start screen. */
export const AWAY: Record<string, () => { default: ComponentType }> = {
    offline: () => require('@/app/offline'),
    'offline-eval': () => require('@/app/offline-eval'),
};
/* eslint-enable @typescript-eslint/no-require-imports */
