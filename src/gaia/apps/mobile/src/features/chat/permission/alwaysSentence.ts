// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey, MessageRef, Params, Say } from '@webui/i18n/registry';
import { alwaysBrowserSite, alwaysScopeRef } from '@webui/utils/permissionPrompts.core';
import type { GaiaNotification } from '@webui/types/agent';

type Pair = readonly [chat: MessageKey, every: MessageKey];

const WRITE: Pair = ['mobileApp.approval.always.write', 'mobileApp.approval.alwaysEvery.write'];
const EDIT: Pair = ['mobileApp.approval.always.edit', 'mobileApp.approval.alwaysEvery.edit'];

/** Tools whose one-file grant is plainly "writing" or "editing" that file. */
const FILE_TOOLS: Partial<Record<string, Pair>> = {
    write_file: WRITE,
    write_python_file: WRITE,
    write_markdown_file: WRITE,
    edit_file: EDIT,
    edit_python_file: EDIT,
};

const SCOPES: Partial<Record<MessageKey, Pair>> = {
    'prompt.always.changes': ['mobileApp.approval.always.changes', 'mobileApp.approval.alwaysEvery.changes'],
    'prompt.always.command': ['mobileApp.approval.always.command', 'mobileApp.approval.alwaysEvery.command'],
    'prompt.always.commands': ['mobileApp.approval.always.commands', 'mobileApp.approval.alwaysEvery.commands'],
    'prompt.always.exactCommand': ['mobileApp.approval.always.exactCommand', 'mobileApp.approval.alwaysEvery.exactCommand'],
};

/**
 * The Always button as one sentence for exactly what the grant covers; null when no sentence fits, and the caller
 * words the scope itself. `exact` is `exactCommandRef`'s answer, and `shown` words a name, folder or command.
 */
export function alwaysSentence(n: GaiaNotification, everywhere: boolean, exact: MessageRef | null, shown: (value: string) => string, say: Say): string | null {
    const site = exact ? null : alwaysBrowserSite(n);
    if (site) return say(everywhere ? 'mobileApp.approval.alwaysEvery.browser' : 'mobileApp.approval.always.browser', { site: shown(site) });
    const scope = exact ?? alwaysScopeRef(n, shown);
    if (!scope) return null;
    const pair = scope.ref === 'prompt.always.file' ? FILE_TOOLS[n.tool ?? ''] : SCOPES[scope.ref];
    if (!pair) return null;
    const { action: _action, ...params } = (scope.params ?? {}) as Params;
    return say(pair[everywhere ? 1 : 0], params);
}
