// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { INITIAL_ROUTE } from './navigation';

/** The drawer screen holding the library stack: documents, files and file-preview. */
export const LIBRARY_ROUTE = '(library)';

/** The drawer's route names as the menu knows them: the library group stands for its documents page. */
export function menuRouteNames(names: readonly string[]): string[] {
    return names.map((n) => (n === LIBRARY_ROUTE ? 'documents' : n));
}

// Expo Router renders only the screens a layout declares.
export const ROUTES = [INITIAL_ROUTE, 'new', 'connectors', 'schedules', 'settings', LIBRARY_ROUTE, 'logs', 'notifications', 'skills', 'memory', 'usage', 'offline', 'offline-eval', 'pair', 'pair/manual', 'pair/pcs', 'chat/[id]', 'dev/approve-on-pc', 'dev/ui', 'dev/ui-lists', 'dev/boot', 'dev/chat', 'dev/composer', 'dev/connect-code', 'dev/connectors', 'dev/doc-view', 'dev/documents', 'dev/drawer', 'dev/file-preview', 'dev/files', 'dev/forms', 'dev/keyboard', 'dev/licenses', 'dev/logs', 'dev/markdown', 'dev/memory-gallery', 'dev/motion', 'dev/messages', 'dev/pairing', 'dev/model-server', 'dev/notifications', 'dev/offline', 'dev/offline-eval', 'dev/permission', 'dev/push', 'dev/resource-strip', 'dev/schedules', 'dev/settings', 'dev/setup', 'dev/usage', 'dev/voice', 'dev/voice-dictation', 'dev/voice-mic', 'dev/voice-speech'];

/** The drawer routes whose content lives on the PC: with no PC connected each shows the pair prompt instead. */
export const PC_ROUTES: readonly string[] = ['connectors', 'schedules', LIBRARY_ROUTE, 'logs', 'skills', 'memory', 'usage', 'chat/[id]'];

/** The menu entry a path lights up: the browser and the preview belong to Documents. */
export function activeMenuRoute(pathname: string): string | null {
    const first = pathname.split('/')[1] || null;
    return first === 'files' || first === 'file-preview' ? 'documents' : first;
}
