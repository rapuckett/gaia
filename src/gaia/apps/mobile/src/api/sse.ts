// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { AppState } from 'react-native';

import type { StreamEvent } from '@webui/types';

import { GaiaStreamError, GaiaStreamStalledError } from './errors';
import { createUtf8Decoder } from './utf8';

export interface SseParser {
    push(chunk: Uint8Array): StreamEvent[];
    /** Call once when the body ends: delivers an event the server never closed with a blank line. */
    end(): StreamEvent[];
}

const LINE_END = /\r\n|\n|\r/g;

function toEvent(data: string): StreamEvent {
    const preview = data.slice(0, 100);
    let parsed: unknown;
    try {
        parsed = JSON.parse(data);
    } catch (cause) {
        throw new GaiaStreamError('mobileApp.error.badEvent', { preview }, { cause });
    }
    if (parsed === null || typeof parsed !== 'object' || typeof (parsed as { type?: unknown }).type !== 'string') {
        throw new GaiaStreamError('mobileApp.error.badEvent', { preview });
    }
    // Types this app doesn't know yet are delivered as they came.
    return parsed as StreamEvent;
}

export function createSseParser(): SseParser {
    const decoder = createUtf8Decoder();
    /** The last line, still without its end: already searched, so never searched again. */
    let unfinished = '';
    /** A CR that ended the last chunk: maybe the first half of a CRLF. */
    let heldCr = '';
    let dataLines: string[] = [];
    let sawData = false;

    function dispatch(out: StreamEvent[]): void {
        if (!sawData) return;
        const data = dataLines.join('\n');
        dataLines = [];
        sawData = false;
        if (data.trim() === '') return;
        out.push(toEvent(data));
    }

    function handleLine(line: string, out: StreamEvent[]): void {
        if (line === '') return dispatch(out);
        if (line.startsWith(':')) return;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        if (field !== 'data') return;
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        dataLines.push(value);
        sawData = true;
    }

    function read(text: string, out: StreamEvent[]): void {
        let from = 0;
        for (const end of text.matchAll(LINE_END)) {
            const line = unfinished + text.slice(from, end.index);
            unfinished = '';
            from = end.index + end[0].length;
            handleLine(line, out);
        }
        unfinished += text.slice(from);
    }

    return {
        push(chunk) {
            const out: StreamEvent[] = [];
            const text = heldCr + decoder.push(chunk);
            heldCr = text.endsWith('\r') ? '\r' : '';
            read(heldCr ? text.slice(0, -1) : text, out);
            return out;
        },
        end() {
            const out: StreamEvent[] = [];
            read(heldCr + decoder.end(), out);
            heldCr = '';
            if (unfinished !== '') {
                handleLine(unfinished, out);
                unfinished = '';
            }
            dispatch(out);
            return out;
        },
    };
}

/** Milliseconds of silence allowed before the next chunk, chosen from the last event read. */
export type IdleLimit = (last: StreamEvent | undefined) => number;

async function readWithin(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    idleMs: number | undefined,
): Promise<ReadableStreamReadResult<Uint8Array>> {
    if (idleMs === undefined) return reader.read();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new GaiaStreamStalledError(idleMs)), idleMs);
    });
    try {
        return await Promise.race([reader.read(), stalled]);
    } finally {
        clearTimeout(timer);
    }
}

/** How many events of one read, and for how long, may keep the app busy before a touch gets its turn. */
const SLICE_EVENTS = 100;
const SLICE_MS = 16;
/** Decoded at a time: a phone that fell behind gets everything that arrived meanwhile in one read. */
const SLICE_BYTES = 16 * 1024;

/** Lets touches and drawing in. Leaving the app ends the wait too: Android stops the timer in the background. */
const nextTask = () =>
    new Promise<void>((resolve) => {
        const goOn = () => {
            clearTimeout(timer);
            leaving.remove();
            resolve();
        };
        const timer = setTimeout(goOn, 0);
        const leaving = AppState.addEventListener('change', goOn);
    });

/**
 * The body's events as they arrive. With `idleLimit`, silence past it raises
 * GaiaStreamStalledError; the caller then drops the connection. `sliced` lets touches
 * in between the events of one read, so the caller may leave before it has seen them all.
 */
export async function* parseSseStream(
    body: ReadableStream<Uint8Array>,
    idleLimit?: IdleLimit,
    sliced = false,
): AsyncGenerator<StreamEvent> {
    const parser = createSseParser();
    const reader = body.getReader();
    let last: StreamEvent | undefined;
    for (;;) {
        const { done, value } = await readWithin(reader, idleLimit?.(last));
        if (done) break;
        let since = Date.now();
        let seen = 0;
        for (let at = 0; at < value.length; at += SLICE_BYTES) {
            for (const event of parser.push(value.subarray(at, at + SLICE_BYTES))) {
                // Nobody can touch an app in the background, and Android stops its timers there.
                if (sliced && (seen >= SLICE_EVENTS || Date.now() - since >= SLICE_MS) && AppState.currentState !== 'background') {
                    await nextTask();
                    since = Date.now();
                    seen = 0;
                }
                seen += 1;
                last = event;
                yield event;
            }
        }
    }
    yield* parser.end();
}
