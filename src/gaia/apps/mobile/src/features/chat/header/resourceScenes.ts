// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ChatPerformance, ResourceUsage, TurnPerformance } from '@webui/types';
import { ALL_KINDS, HARDWARE_KINDS, initialChoices, type Choices, type TileKind } from '@webui/utils/resourceChoices.core';

import { createFakeClient } from '@/api/fake';
import type { GaiaClient } from '@/api/client.types';

/** What a resource-strip scene shows: the PC's reading, the chat's answers, the saved choices, and the sheet open at the start. */
export interface ResourceScene {
    usage: ResourceUsage;
    turns?: TurnPerformance[];
    choices?: Partial<Choices>;
    initial?: { chooser?: boolean; tip?: TileKind };
}

const wave = (n: number) => Array.from({ length: 20 }, (_, i) => Math.round(n + ((i * 7) % 11) - 5));

const USAGE: ResourceUsage = {
    interval_ms: 1000,
    ready: true,
    cpu: { percent: 20, ghz: 4.7, history: wave(20) },
    memory: { used_bytes: 45 * 1024 ** 3, total_bytes: 63.6 * 1024 ** 3, percent: 71, history: wave(71) },
    devices: [
        { id: 'gpu0', name: 'AMD Radeon 8060S', kind: 'gpu', percent: 14, memory_used_bytes: 6 * 1024 ** 3, history: wave(14) },
        { id: 'npu0', name: 'AMD XDNA 2 NPU', kind: 'npu', percent: 0, memory_used_bytes: null, history: [0, 0] },
    ],
    networks: [{ id: 'eth0', name: 'Ethernet', description: 'Realtek 2.5GbE', kind: 'ethernet', send_bps: 0, recv_bps: 8000, send_history: [0, 0], recv_history: [4000, 8000] }],
    power: { watts: 34, source: 'chip', history: [30, 32, 34] },
    temperature: { celsius: 64, level: null, throttled: false, speed_percent: 100, source: 'board', history: [60, 62, 64] },
    on_battery: null,
};

function turn(id: number, over: Partial<TurnPerformance> = {}): TurnPerformance {
    return {
        message_id: id,
        created_at: '2026-12-02T10:00:00Z',
        model: 'Qwen3.6-35B-A3B-GGUF',
        time: { wall_seconds: 9.8, model_seconds: 7.6, gaia_seconds: 2.2, tool_seconds: 1.9, waiting_seconds: 0, own_seconds: 0.3 },
        first_token_seconds: 0.9,
        prefill_tokens_per_second: 790,
        generation_tokens_per_second: 41.2,
        model_calls: 2,
        tokens_in: 20000,
        tokens_new: 5000,
        tokens_cached: 15000,
        tokens_out: 400,
        last_prompt_tokens: 10500,
        tool_calls: 1,
        tools: [],
        loads: [],
        cost: { kind: 'local', usd: 0 },
        ...over,
    };
}

const LOCAL = [turn(1, { generation_tokens_per_second: 38 }), turn(2)];
const CLOUD = [turn(3, { cost: { kind: 'estimate', usd: 0.0412 }, model: 'claude-sonnet-4-5' })];
const EVERY: Partial<Choices> = { shown: [...ALL_KINDS], hint: 'seen', hintSeen: true };

export const RESOURCE_SCENES: Record<string, ResourceScene> = {
    all: { usage: USAGE, turns: LOCAL, choices: EVERY },
    chooser: { usage: USAGE, turns: LOCAL, choices: { ...EVERY, off: ['network'], shown: ALL_KINDS.filter((k) => k !== 'cost' && k !== 'network') }, initial: { chooser: true } },
    cloud: { usage: USAGE, turns: CLOUD, choices: EVERY },
    hint: { usage: USAGE, turns: LOCAL, choices: { shown: [...HARDWARE_KINDS, 'speed'], hint: 'showing' } },
    'none-shown': { usage: USAGE, turns: LOCAL, choices: { shown: [], off: [...ALL_KINDS], auto: false, hint: 'seen', hintSeen: true } },
    'no-gpu-power': {
        usage: { ...USAGE, devices: [], devices_error: 'GPU counters need Windows 11.', npus_error: 'No NPU driver found.', power: null, power_error: 'Power meters need administrator rights.', temperature: null },
        turns: LOCAL,
        choices: EVERY,
    },
    'on-battery-slowing': {
        usage: {
            ...USAGE,
            on_battery: true,
            power: { watts: 8.4, source: 'battery', history: [9, 8.8, 8.4] },
            temperature: { celsius: 92, level: null, throttled: true, speed_percent: 70, source: 'cpu', history: [88, 90, 92] },
        },
        turns: LOCAL,
        choices: EVERY,
    },
    slowing: {
        usage: { ...USAGE, temperature: { celsius: 92, level: null, throttled: true, speed_percent: 70, source: 'cpu', history: [88, 90, 92] } },
        turns: LOCAL,
        choices: EVERY,
    },
    'tile-tip': { usage: USAGE, turns: LOCAL, choices: EVERY, initial: { tip: 'speed' } },
    'tile-hidden': { usage: USAGE, turns: LOCAL, choices: { ...EVERY, closed: ['gpu'], lastClosed: 'gpu', closes: 1 } },
    'tiles-hidden-twice': { usage: USAGE, turns: LOCAL, choices: { ...EVERY, closed: ['gpu', 'npu'], lastClosed: 'npu', closes: 2 } },
};

function performance(turns: TurnPerformance[]): ChatPerformance {
    return {
        latest_message_id: turns.length ? turns[turns.length - 1]!.message_id : null,
        turns,
        totals: { turns: turns.length, wall_seconds: null, model_seconds: null, gaia_seconds: null, tokens_in: null, tokens_cached: null, tokens_out: null, tool_calls: null, loads: 0, load_seconds: null, usd: null, unpriced_turns: 0 },
        now: { model: null, provider: 'local', loaded: null, device: null, backend: null, ctx_size: null, weights_gb: null, kv_cache_gb: null, free_gb: null, error: null },
    };
}

export function resourceSceneClient(scene: ResourceScene): GaiaClient {
    return createFakeClient({
        resources: scene.usage,
        chatPerformance: performance(scene.turns ?? []),
        activeModel: { provider: 'local', model: 'Qwen3.6-35B-A3B-GGUF', display_name: 'Qwen3.6 35B A3B', label: 'Qwen3.6 35B A3B', remote: false, is_default: true },
    });
}

export function sceneChoices(scene: ResourceScene): Choices {
    return { ...initialChoices(), ...scene.choices };
}
