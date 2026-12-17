// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useReadAloudStore } from './readAloudStore';
import { markTurn, phoneIsQuiet, startedTalkBack, stopTalkBack, takeDictated, useTalkBack } from './talkBack';

afterEach(() => {
    useTalkBack.setState({ dictated: {}, readingId: null });
    useReadAloudStore.setState({ messageId: null, status: null });
});

describe('talk back marks', () => {
    it('spends a dictated mark once, per chat', () => {
        markTurn('a', true);
        expect(takeDictated('b')).toBe(false);
        expect(takeDictated('a')).toBe(true);
        expect(takeDictated('a')).toBe(false);
    });

    it('a typed message after a dictated one clears the mark', () => {
        markTurn('a', true);
        markTurn('a', false);
        expect(takeDictated('a')).toBe(false);
    });
});

describe('stopTalkBack', () => {
    it("stops the reading talk-back started", () => {
        useReadAloudStore.setState({ messageId: 'a:1', status: 'playing' });
        startedTalkBack('a:1');
        stopTalkBack();
        expect(useReadAloudStore.getState().messageId).toBeNull();
    });

    it("leaves one the person started alone", () => {
        startedTalkBack('a:1');
        useReadAloudStore.setState({ messageId: 'a:2', status: 'playing' });
        stopTalkBack();
        expect(useReadAloudStore.getState().messageId).toBe('a:2');
    });
});

describe('phoneIsQuiet', () => {
    it('is false until a native API reads the ring switch and the call state', () => {
        expect(phoneIsQuiet()).toBe(false);
    });
});
