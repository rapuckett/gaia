// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { StreamEvent } from '@/api/client.types';

export type Approval = 'allowed' | 'denied' | 'expired' | 'stopped';

/** One running answer: it goes on while nobody watches, and a screen that comes back gets it from the start. */
export class LiveTurn {
    readonly events: StreamEvent[] = [];
    private readonly waiting = new Set<() => void>();
    private readonly stopping = new AbortController();
    private closed = false;
    private asked: { id: string; settle: (answer: Approval) => void } | null = null;

    get stopped(): boolean {
        return this.stopping.signal.aborted;
    }

    push(event: StreamEvent): void {
        this.events.push(event);
        this.wake();
    }

    close(): void {
        this.closed = true;
        this.wake();
    }

    stop(): void {
        this.stopping.abort();
        this.asked?.settle('stopped');
    }

    /** Cut short by a stop. */
    pause(ms: number): Promise<void> {
        if (ms <= 0 || this.stopped) return Promise.resolve();
        return new Promise((resolve) => {
            const timer = setTimeout(done, ms);
            const { signal } = this.stopping;
            function done() {
                clearTimeout(timer);
                signal.removeEventListener('abort', done);
                resolve();
            }
            signal.addEventListener('abort', done, { once: true });
        });
    }

    ask(id: string, timeoutMs: number): Promise<Approval> {
        return new Promise((resolve) => {
            const timer = setTimeout(() => settle('expired'), timeoutMs);
            const settle = (answer: Approval) => {
                clearTimeout(timer);
                this.asked = null;
                resolve(answer);
            };
            this.asked = { id, settle };
        });
    }

    isAsking(id: string | null | undefined): boolean {
        return !!this.asked && this.asked.id === id;
    }

    answer(allowed: boolean): void {
        this.asked?.settle(allowed ? 'allowed' : 'denied');
    }

    async *follow(signal?: AbortSignal): AsyncGenerator<StreamEvent> {
        for (let i = 0; ; ) {
            while (i < this.events.length) yield this.events[i++]!;
            if (this.closed || signal?.aborted) return;
            await new Promise<void>((resolve) => {
                const go = () => {
                    this.waiting.delete(go);
                    signal?.removeEventListener('abort', go);
                    resolve();
                };
                this.waiting.add(go);
                signal?.addEventListener('abort', go, { once: true });
            });
        }
    }

    private wake(): void {
        for (const go of [...this.waiting]) go();
    }
}
