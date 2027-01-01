// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { setImmediate } from 'node:timers';
import { AppState, type AppStateStatus } from 'react-native';

import { bytes, streamResponse } from '@/test-support/fakeFetch';

import { GaiaStreamError } from './errors';
import { createSseParser, parseSseStream } from './sse';

function parseAll(chunks: (string | Uint8Array)[]) {
    const parser = createSseParser();
    const events = chunks.flatMap((c) => parser.push(typeof c === 'string' ? bytes(c) : c));
    return [...events, ...parser.end()];
}

describe('sse parser', () => {
    it('parses one event per blank line', () => {
        expect(parseAll(['data: {"type":"chunk","content":"a"}\n\ndata: {"type":"done"}\n\n'])).toEqual([
            { type: 'chunk', content: 'a' },
            { type: 'done' },
        ]);
    });

    it('joins a line split across chunks', () => {
        expect(parseAll(['data: {"type":"chu', 'nk","content":"a"}\n', '\n'])).toEqual([
            { type: 'chunk', content: 'a' },
        ]);
    });

    it('keeps a multi-byte character split across chunks', () => {
        const all = bytes('data: {"type":"chunk","content":"مرحبا بك 😀"}\n\n');
        for (let cut = 1; cut < all.length; cut++) {
            const events = parseAll([all.slice(0, cut), all.slice(cut)]);
            expect(events).toEqual([{ type: 'chunk', content: 'مرحبا بك 😀' }]);
        }
    });

    it('handles CRLF, including a CRLF split between chunks', () => {
        expect(parseAll(['data: {"type":"done"}\r\n\r\n'])).toEqual([{ type: 'done' }]);
        expect(parseAll(['data: {"type":"done"}\r', '\n\r', '\n'])).toEqual([{ type: 'done' }]);
    });

    it.each([
        ['LF', '\n'],
        ['CR', '\r'],
        ['CRLF', '\r\n'],
    ])('reads the same events with %s line ends, wherever the chunks are cut', (_name, eol) => {
        const all = bytes(['data: {"type":"chunk",', 'data: "content":"a"}', '', ': ping', '', 'data: {"type":"done"}', '', ''].join(eol));
        const events = [{ type: 'chunk', content: 'a' }, { type: 'done' }];
        for (let cut = 0; cut <= all.length; cut++) expect(parseAll([all.slice(0, cut), all.slice(cut)])).toEqual(events);
        expect(parseAll(Array.from(all, (byte) => Uint8Array.of(byte)))).toEqual(events);
    });

    it('searches a large event for its end only once, however many chunks it comes in', () => {
        const all = bytes(`data: {"type":"chunk","content":"${'x'.repeat(200_000)}"}\n\n`);
        const parser = createSseParser();
        const events: unknown[] = [];
        const exec = RegExp.prototype.exec;
        let searched = 0;
        const spy = jest.spyOn(RegExp.prototype, 'exec').mockImplementation(function (this: RegExp, text: string) {
            searched += text.length - this.lastIndex;
            return exec.call(this, text);
        });
        try {
            for (let at = 0; at < all.length; at += 1000) events.push(...parser.push(all.subarray(at, at + 1000)));
        } finally {
            spy.mockRestore();
        }
        expect(events).toHaveLength(1);
        expect(searched).toBeGreaterThan(0);
        expect(searched).toBeLessThan(all.length * 2);
    });

    it('ignores comment and heartbeat lines', () => {
        expect(parseAll([': keep-alive\n\n: ping\ndata: {"type":"done"}\n\n'])).toEqual([{ type: 'done' }]);
    });

    it('joins several data lines of one event with a newline', () => {
        expect(parseAll(['data: {"type":"chunk",\ndata: "content":"a"}\n\n'])).toEqual([
            { type: 'chunk', content: 'a' },
        ]);
    });

    it('delivers a final event the server never closed with a blank line', () => {
        expect(parseAll(['data: {"type":"chunk","content":"a"}\n\ndata: {"type":"done"}\n'])).toEqual([
            { type: 'chunk', content: 'a' },
            { type: 'done' },
        ]);
        expect(parseAll(['data: {"type":"done"}'])).toEqual([{ type: 'done' }]);
    });

    it('delivers event types it does not know, untouched', () => {
        expect(parseAll(['data: {"type":"brand_new","x":1}\n\n'])).toEqual([{ type: 'brand_new', x: 1 }]);
    });

    it('raises on an event that is not JSON', () => {
        expect(() => parseAll(['data: {not json}\n\n'])).toThrow(GaiaStreamError);
    });

    it('raises on JSON with no string type', () => {
        expect(() => parseAll(['data: {"content":"a"}\n\n'])).toThrow(GaiaStreamError);
        expect(() => parseAll(['data: [1]\n\n'])).toThrow(GaiaStreamError);
    });

    it('raises on a final event cut off mid-JSON', () => {
        expect(() => parseAll(['data: {"type":"chunk","con'])).toThrow(GaiaStreamError);
    });
});

describe('parseSseStream', () => {
    it('streams events from a response body', async () => {
        const res = streamResponse(['data: {"type":"chunk","content":"a"}\n\n', 'data: {"type":"done"}\n\n']);
        const events = [];
        for await (const e of parseSseStream(res.body!)) events.push(e);
        expect(events.map((e) => e.type)).toEqual(['chunk', 'done']);
    });

    it.each([
        [true, 100],
        [false, 1000],
    ])('sliced %s: hands out %i events of one large read before another task runs, and loses none', async (sliced, first) => {
        // Long enough to be decoded in several parts, which cut through the characters.
        const events = Array.from({ length: 1000 }, (_, n) => ({ type: 'chunk', content: `مرحبا 😀 ${n}` }));
        const res = streamResponse([events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')]);
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
        try {
            const seen: unknown[] = [];
            void (async () => {
                for await (const e of parseSseStream(res.body!, undefined, sliced)) seen.push(e);
            })();
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(seen).toHaveLength(first);
            await jest.advanceTimersByTimeAsync(100);
            expect(seen).toEqual(events);
        } finally {
            jest.useRealTimers();
        }
    });

    it('goes on without its timer when the app leaves the screen, and leaves no listener behind', async () => {
        const listeners = new Set<(state: AppStateStatus) => void>();
        const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: AppStateStatus) => void) => {
            listeners.add(listener);
            return { remove: () => void listeners.delete(listener) };
        }) as unknown as typeof AppState.addEventListener);
        jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
        const task = () => new Promise<void>((resolve) => setImmediate(resolve));
        try {
            const res = streamResponse([Array.from({ length: 250 }, (_, n) => `data: {"type":"chunk","content":"${n}"}\n\n`).join('')]);
            const seen: unknown[] = [];
            void (async () => {
                for await (const e of parseSseStream(res.body!, undefined, true)) seen.push(e);
            })();
            await task();
            expect(seen).toHaveLength(100);
            expect(listeners.size).toBe(1);
            for (const tell of [...listeners]) tell('background');
            expect(listeners.size).toBe(0);
            await task();
            expect(seen).toHaveLength(200);
            expect(listeners.size).toBe(1);
            // The other way out of the wait: its timer.
            await jest.advanceTimersByTimeAsync(0);
            await task();
            expect(seen).toHaveLength(250);
            expect(listeners.size).toBe(0);
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
            listen.mockRestore();
        }
    });
});
