// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { actionKind, actionWordKey } from './actionWord';

const base = { running: false, hasContent: false, answering: false, stopping: false };

describe('the action button word', () => {
    it('follows the desktop: Send, Queue, Answer, Stop', () => {
        expect(actionWordKey(base)).toBe('composer.send');
        expect(actionWordKey({ ...base, hasContent: true })).toBe('composer.send');
        expect(actionWordKey({ ...base, running: true, hasContent: true })).toBe('composer.queueWord');
        expect(actionWordKey({ ...base, running: true, hasContent: true, answering: true })).toBe('composer.answerWord');
        expect(actionWordKey({ ...base, running: true, answering: true })).toBe('composer.answerWord');
        expect(actionWordKey({ ...base, running: true })).toBe('composer.stop');
        expect(actionWordKey({ ...base, running: true, stopping: true })).toBe('composer.stopping');
    });

    it('says Stop only for a running reply with nothing to queue or answer', () => {
        expect(actionKind({ running: true, hasContent: false, answering: false })).toBe('stop');
        expect(actionKind({ running: false, hasContent: true, answering: true })).toBe('send');
    });
});
