// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A finished exchange: what the person asked, and GAIA's answer in Markdown. */
export interface SampleExchange {
    title: string;
    ask: string;
    answer: string;
}

/** The demo's made-up words in one language. Names of files and people are the same in every language. */
export interface SampleText {
    garden: SampleExchange;
    lease: SampleExchange;
    trail: SampleExchange & { stages: [string, string, string] };
    crew: SampleExchange;
    notes: SampleExchange;
    deck: SampleExchange;
    dinner: SampleExchange;
    bike: SampleExchange;
    /** Answers New chat's own recipe example. */
    bread: { title: string; answer: string };
    /** Offered under the garden plan and the call's notes; each leads to an approval. */
    saveChecklist: string;
    saveNotes: string;
    checklistFile: string;
    notesFile: string;
    morning: { name: string; prompt: string };
    review: { name: string; prompt: string };
    memories: { content: string; category: 'preference' | 'fact' | 'reminder'; entity?: string }[];
}
