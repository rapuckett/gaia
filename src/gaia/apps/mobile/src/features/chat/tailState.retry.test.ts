// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Message } from '@/api/client.types';
import { IDLE_TURN } from '@/state/chatStreams';

import { buildTail, failedRetryable } from './tailState';

const WONT_HELP = "The model isn't available. Trying again won't help.";
const reply = (patch: Partial<Message>): Message =>
    ({ id: 2, session_id: 's', role: 'assistant', content: 'Error: the model server is down', failed: true, created_at: '', ...patch }) as Message;
const user = { id: 1, session_id: 's', role: 'user', content: 'hi', created_at: '' } as Message;
const idle = { ...IDLE_TURN, failed: undefined, failure: undefined, retryable: undefined, policyAlert: undefined, stopState: undefined, stopError: undefined };

describe('Try again on a failed turn (CV-21)', () => {
    it('is hidden on a live turn the PC says asking again cannot fix', () => {
        const tail = buildTail([user, reply({})], { ...idle, failed: true, retryable: false });
        expect(tail?.canTryAgain).toBe(false);
    });

    it('stays on a live failure the PC calls retryable, or does not classify', () => {
        expect(buildTail([user, reply({})], { ...idle, failed: true, retryable: true })?.canTryAgain).toBe(true);
        expect(buildTail([user, reply({})], { ...idle, failed: true })?.canTryAgain).toBe(true);
    });

    it('is hidden on a saved row its own text says cannot be retried, and kept when the PC says it can', () => {
        expect(buildTail([user, reply({ content: WONT_HELP })], idle)).toBeNull();
        expect(buildTail([user, reply({ content: WONT_HELP, retryable: true })], idle)?.canTryAgain).toBe(true);
        expect(buildTail([user, reply({ retryable: false })], idle)).toBeNull();
        expect(buildTail([user, reply({})], idle)?.canTryAgain).toBe(true);
    });

    it('is not offered on the saved reply when retryWontHelp flags it, unless the PC says it can be retried', () => {
        expect(failedRetryable(reply({ content: WONT_HELP }))).toBe(false);
        expect(failedRetryable(reply({ retryable: false }))).toBe(false);
        expect(failedRetryable(reply({ content: WONT_HELP, retryable: true }))).toBe(true);
        expect(failedRetryable(reply({}))).toBe(true);
    });
});
