// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaClient, MemoryActivityDay, MemoryKnowledgePage, MemorySettings } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';

import type { SampleText } from './sample';

type Entry = MemoryKnowledgePage['items'][number];

const DAY_MS = 86_400_000;

const entry = (over: Partial<Entry> & Pick<Entry, 'id' | 'content' | 'category' | 'created_at'>): Entry => ({
    domain: null,
    source: 'user',
    context: 'global',
    entity: null,
    sensitive: false,
    updated_at: over.created_at,
    due_at: null,
    confidence: 0.9,
    metadata: null,
    use_count: 0,
    last_used: null,
    reminded_at: null,
    superseded_by: null,
    has_embedding: true,
    ...over,
});

/** What the sample PC remembers: view, add, change and forget, until the demo ends. */
export class DemoMemory {
    private items: Entry[];
    private settings: MemorySettings = { memory_enabled: true, mcp_memory_enabled: false, system_discovery_consent: false };
    private added = 0;

    constructor(text: SampleText, now: number) {
        this.items = text.memories.map((m, i) =>
            entry({
                id: `demo-memory-${i}`,
                ...m,
                entity: m.entity ?? null,
                created_at: new Date(now - (i + 1) * DAY_MS).toISOString(),
                due_at: m.category === 'reminder' ? new Date(now + 3 * DAY_MS).toISOString() : null,
            }),
        );
    }

    private at(id: string): number {
        const at = this.items.findIndex((i) => i.id === id);
        if (at < 0) throw new GaiaApiError(404, `Knowledge entry ${id} not found`);
        return at;
    }

    private count(key: 'category' | 'context'): Record<string, number> {
        const counts: Record<string, number> = {};
        for (const item of this.items) counts[item[key] ?? ''] = (counts[item[key] ?? ''] ?? 0) + 1;
        return counts;
    }

    private entities() {
        const seen = new Map<string, { entity: string; count: number; last_updated: string }>();
        for (const { entity, updated_at } of this.items) {
            if (!entity) continue;
            const was = seen.get(entity);
            seen.set(entity, { entity, count: (was?.count ?? 0) + 1, last_updated: was && was.last_updated > updated_at ? was.last_updated : updated_at });
        }
        return [...seen.values()];
    }

    private coverage() {
        const total = this.items.length;
        return { total_items: total, with_embedding: total, without_embedding: 0, coverage_pct: 100 };
    }

    methods() {
        return {
            listMemoryKnowledge: async (params) => {
                const categories = ([] as string[]).concat(params.category ?? []);
                const needle = params.search?.toLowerCase();
                const rows = this.items
                    .filter((i) => params.include_sensitive || !i.sensitive)
                    .filter((i) => categories.length === 0 || categories.includes(i.category))
                    .filter((i) => !params.context || i.context === params.context)
                    .filter((i) => !params.entity || i.entity === params.entity)
                    .filter((i) => !needle || i.content.toLowerCase().includes(needle))
                    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
                const from = params.offset ?? 0;
                return { items: rows.slice(from, from + (params.limit ?? rows.length)), total: rows.length };
            },
            listMemoryEntities: async () => this.entities(),
            addMemoryKnowledge: async (body) => {
                const id = `demo-memory-new-${++this.added}`;
                const { category = 'fact', content, ...rest } = body;
                this.items.push(entry({ id, content, category, created_at: new Date().toISOString(), ...rest }));
                return { status: 'stored', knowledge_id: id };
            },
            updateMemoryKnowledge: async (id, body) => {
                const at = this.at(id);
                this.items[at] = { ...this.items[at]!, ...body, updated_at: new Date().toISOString() };
                return { status: 'updated', knowledge_id: id };
            },
            deleteMemoryKnowledge: async (id) => {
                this.items.splice(this.at(id), 1);
                return { status: 'deleted' };
            },
            clearAllMemory: async () => {
                const knowledge = this.items.length;
                this.items = [];
                return { knowledge, tool_history: 0, conversations: 0 };
            },
            getMemoryStats: async () => {
                const dates = this.items.map((i) => i.created_at).sort();
                return {
                    knowledge: {
                        total: this.items.length,
                        total_retrievals: 0,
                        by_category: this.count('category'),
                        by_context: this.count('context'),
                        sensitive_count: this.items.filter((i) => i.sensitive).length,
                        entity_count: this.entities().length,
                        avg_confidence: this.items.length ? 0.9 : null,
                        oldest: dates[0] ?? null,
                        newest: dates.at(-1) ?? null,
                    },
                    conversations: { total_turns: 0, total_sessions: 0, first_session: null, last_session: null },
                    tools: { total_calls: 0, unique_tools: 0, overall_success_rate: null, total_errors: 0 },
                    temporal: { upcoming_count: this.items.filter((i) => i.due_at).length, overdue_count: 0 },
                    embedding: this.coverage(),
                    db_size_bytes: null,
                };
            },
            getMemoryActivity: async (days) =>
                Array.from({ length: days }, (_, i): MemoryActivityDay => {
                    const date = new Date(Date.now() - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
                    return { date, conversations: 0, tool_calls: 0, errors: 0, knowledge_added: this.items.filter((k) => k.created_at.startsWith(date)).length };
                }),
            getMemoryTools: async () => [],
            getMemoryUpcoming: async () =>
                this.items.flatMap(({ id, content, category, due_at, reminded_at, context, created_at }) =>
                    due_at ? [{ id, content, category, due_at, reminded_at, context: context ?? 'global', created_at }] : [],
                ),
            listMemoryConversations: async () => [],
            searchMemoryConversations: async () => [],
            getEmbeddingCoverage: async () => this.coverage(),
            getMemorySettings: async () => ({ ...this.settings }),
            updateMemorySettings: async (change) => {
                this.settings = { ...this.settings, ...change };
                return { ...this.settings };
            },
            getMemoryStore: async () => ({ agent: 'gaiacpp', supports: { goals: false } }),
        } satisfies Partial<GaiaClient>;
    }
}
