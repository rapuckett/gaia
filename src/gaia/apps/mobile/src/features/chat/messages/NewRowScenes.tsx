// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

import type { Message, SkillInfo } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { Screen, Stack, UIProvider } from '@/ui';

import { AppHelpCard } from '../cards/AppHelpCard';
import { UploadedFileLoaderContext, type UploadedFileLoader } from './uploadedFile';
import { UserBubble } from './UserBubble';

/** Developer gallery (`/dev/messages?state=`): the attached-file preview (CV-71), the skill chip in a sent message (CV-73) and the app help card (RC-23). The attach scenes open with `#tap=user-attachment`; the two memory failures show after `#tap=app-help-memory`. */
export const NEW_ROW_SCENES = [
    'attach-text', 'attach-loading', 'attach-failed', 'attach-none', 'attach-cut',
    'skill-mention', 'skill-code', 'skill-unknown',
    'app-help', 'app-help-places', 'app-help-load-failed', 'app-help-save-failed', 'app-help-pc-only',
] as const;
export type NewRowScene = (typeof NEW_ROW_SCENES)[number];

const FILE = 'quarterly-notes.txt';
const userMessage = (content: string): Message => ({ id: 950, session_id: 'dev', role: 'user', content, created_at: '2026-12-02T14:05:09Z', rag_sources: null });
const WITH_FILE = userMessage(`Can you summarize the attached notes?\n[${FILE}](/api/files/uploads/${FILE})`);

const NOTES = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: revenue held steady while support costs fell.`).join('\n');
const bytesOf = (text: string) => new TextEncoder().encode(text);

const LOADERS: Partial<Record<NewRowScene, UploadedFileLoader>> = {
    'attach-text': async () => ({ bytes: bytesOf(NOTES), cut: false }),
    'attach-loading': () => new Promise(() => undefined),
    'attach-failed': () => Promise.reject(new Error('Dev scene: the PC did not answer')),
    'attach-none': async () => ({ bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x00, 0xff, 0xfe]), cut: false }),
    'attach-cut': async () => ({ bytes: bytesOf(NOTES), cut: true }),
};

const SKILLS: SkillInfo[] = [
    { name: 'summarize', description: 'Summarize a document or a long chat into a few lines.', version: '1.0.0', tier: null, tools: [], path: '/skills/summarize' },
    { name: 'coding', description: 'Write, run and fix code in a folder you choose.', version: '1.0.0', tier: null, tools: [], path: '/skills/coding' },
];

const APP_HELP_ALL = { kind: 'app_help', items: [{ setting: 'memory' }, { setting: 'appearance' }, { setting: 'language' }, { setting: 'resource_usage' }] };
const APP_HELP_PLACES = { kind: 'app_help', items: [{ setting: 'memory' }, { open: 'page.memory' }, { open: 'page.documents' }, { open: 'page.schedules' }] };

function clientFor(scene: NewRowScene) {
    const memorySettings = { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false };
    if (scene === 'app-help-load-failed') return createFakeClient({ memorySettings: undefined });
    if (scene === 'app-help-save-failed') return createFakeClient({ memorySettings, memorySettingsError: new GaiaApiError(500, 'The memory store is locked') });
    if (scene === 'app-help-pc-only') return createFakeClient({ memorySettings, memorySettingsError: new GaiaApiError(403, 'This is changed on the PC') });
    return createFakeClient({ memorySettings, skills: { skills: SKILLS, invalid: {} } });
}

export function NewRowScenes({ state }: { state: NewRowScene }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => clientFor(state));
    const loader = LOADERS[state] ?? null;
    let body;
    if (state.startsWith('attach-')) body = <UserBubble message={WITH_FILE} />;
    else if (state === 'skill-mention') body = <UserBubble message={userMessage('Please run /summarize on the report, then email it to me.')} />;
    else if (state === 'skill-code') body = <UserBubble message={userMessage('The command is `/summarize report.pdf`, but do not run it.')} />;
    else if (state === 'skill-unknown') body = <UserBubble message={userMessage('Open /etc/hosts and tell me what /nothing does.')} />;
    else body = (
        <Stack paddingX="lg" paddingY="md">
            <AppHelpCard data={state === 'app-help-places' ? APP_HELP_PLACES : APP_HELP_ALL} />
        </Stack>
    );
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <UploadedFileLoaderContext.Provider value={loader}>
                        <Screen>{body}</Screen>
                    </UploadedFileLoaderContext.Provider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
