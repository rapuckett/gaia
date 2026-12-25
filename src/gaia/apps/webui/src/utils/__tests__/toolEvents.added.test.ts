// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { translator } from '../../i18n/translator';
import type { StreamEvent } from '../../types';
import { permissionRequestNotification } from '../toolEvents.core';

const ARGS = { file_path: '/a/b.txt', _resolved_file_path: '/a/b.txt' };
const added = (event: Partial<StreamEvent>) =>
    permissionRequestNotification({ type: 'permission_request', tool: 'write_file', confirm_id: 'c-1', args: ARGS, ...event }, 'chat-1', [], translator('en')).addedArgs;

describe('the arguments a prompt says the PC added', () => {
    it('are those missing from the call the model sent', () => {
        expect(added({ call_args: { file_path: '/a/b.txt' } })).toEqual(['_resolved_file_path']);
        expect(added({ call_args: ARGS })).toEqual([]);
    });

    it.each([{}, { summary: '' }, { summary: 'Write a file' }])('are unknown without that call: %j', (event) => {
        expect(added(event)).toBeUndefined();
    });
});
