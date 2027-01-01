// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { consolidateSteps, matchesStepFilter, stepsSummary, toolRowText } from '@webui/utils/agentActivity.core';

import type { StreamEvent } from '@/api/client.types';
import { translator } from '@/i18n/useT';
import { stampArrival } from '@/state/eventArrival';

import { liveStatusLine } from '../liveStatus';
import { endRunningSteps, stepsFromEvents } from './stepsFromEvents';
import { TERMINAL_HARD_CAP_CHARS, terminalWindow } from './terminalText';

const t = translator('en');

function event(partial: Partial<StreamEvent> & { type: string }): StreamEvent {
    return partial as StreamEvent;
}

describe('a turn with a tool call, a declined call and an error', () => {
    const events = [
        event({ type: 'tool_start', tool: 'web_search', detail: 'query: cats', narration: 'Searching web: cats' }),
        event({ type: 'tool_result', success: true, summary: 'Found 3 results', latency_ms: 800 }),
        event({ type: 'tool_start', tool: 'read_file', detail: 'path: notes.txt' }),
        event({ type: 'tool_result', status: 'denied', success: false, summary: 'Denied' }),
        event({ type: 'agent_error', content: 'The model stopped responding' }),
    ];

    it('folds to the step summary and the row texts', () => {
        const rows = consolidateSteps(stepsFromEvents(events, t), false);
        expect(rows.map((r) => r.type)).toEqual(['tool', 'tool', 'error']);
        expect(rows[0]).toMatchObject({ result: 'Found 3 results', success: true, active: false });
        expect(rows[1]).toMatchObject({ declined: true, active: false });
        expect(toolRowText(rows[0]!, t)).toBe('Searched web: cats');
        expect(toolRowText(rows[1]!, t)).toBe('You declined: Reading file');
        expect(stepsSummary(rows, t)).toBe('Searched the web, you declined a step, hit an error');
    });
});

describe("a skill's own tool", () => {
    it.each([
        ['en', 'Running skill tool', 'Ran skill tool'],
        ['de', 'Führt Skill-Tool aus', 'Skill-Tool ausgeführt'],
        ['es-419', 'Ejecutando una herramienta de la skill', 'Ejecutó una herramienta de la skill'],
        ['pt-BR', 'Executando ferramenta da skill', 'Executou ferramenta da skill'],
        ['ar', 'تشغيل أداة مهارة', 'شغّل أداة مهارة'],
    ] as const)('is named in %s, never by its id', (locale, running, done) => {
        const say = translator(locale);
        const events = [
            event({ type: 'tool_start', tool: 'run_skill_tool' }),
            event({ type: 'tool_result', success: true, summary: 'Done' }),
        ];
        expect(toolRowText(consolidateSteps(stepsFromEvents(events.slice(0, 1), say), true)[0]!, say)).toContain(running);
        expect(toolRowText(consolidateSteps(stepsFromEvents(events, say), false)[0]!, say)).toContain(done);
    });
});

describe('documents added, then searched', () => {
    it('folds to the words the desktop chat uses', () => {
        const events = [
            event({ type: 'tool_start', tool: 'index_documents' }),
            event({ type: 'tool_result', success: true, summary: 'Added 2 documents' }),
            event({ type: 'tool_start', tool: 'query_documents', detail: 'query: budget' }),
            event({ type: 'tool_result', success: true, summary: 'Found 3 passages' }),
        ];
        expect(stepsSummary(consolidateSteps(stepsFromEvents(events, t), false), t)).toBe('Added documents, searched your documents');
    });
});

describe('a stage list', () => {
    it("shows the agent's own ticks while the turn runs, whatever calls succeed", () => {
        const stages = (current_step: number, stage_statuses: StreamEvent['stage_statuses']) =>
            event({ type: 'plan', steps: ['Build the scene', 'Check it'], current_step, stage_statuses });
        const marks = (events: StreamEvent[]) => consolidateSteps(stepsFromEvents(events, t), true)[0]!.planStatuses;
        const events = [
            stages(0, ['in_progress', 'pending']),
            event({ type: 'tool_start', tool: 'load_skill', detail: 'name: web-page' }),
            event({ type: 'tool_result', success: true, summary: 'Loaded' }),
        ];
        expect(marks(events)).toEqual(['running', 'pending']);
        expect(marks([...events, stages(1, ['completed', 'in_progress'])])).toEqual(['done', 'running']);
    });
});

describe('a status with no text', () => {
    it('is labeled in the chosen language', () => {
        const de = translator('de');
        const quiet = event({ type: 'status', status: 'working', message: '' });
        const labels = (events: StreamEvent[]) => stepsFromEvents(events, de).map((s) => s.label);
        expect(labels([event({ type: 'status', status: 'working', message: 'Reading' }), quiet])).toEqual([de('activity.working')]);
        expect(labels([event({ type: 'thinking', content: 'hm' }), quiet])).toEqual([de('activity.thinking')]);
    });
});

describe('a model retry', () => {
    const retry = (n: number) => `The model service is busy — retrying in 3s (${n}/4)`;
    const notice = (n: number) => [
        event({ type: 'status', status: 'warning', message: retry(n) }),
        event({ type: 'status', status: 'working', phase: 'model_retry', message: retry(n) }),
    ];

    it('is one live line that a second retry replaces, and not a step per retry', () => {
        const events = [...notice(1), ...notice(2)];
        expect(liveStatusLine(events, { waitingOnPerson: false, answering: false }, t)).toBe(retry(2));
        expect(stepsFromEvents(events, t)).toEqual([]);
    });

    it('is gone once the turn moves on', () => {
        const events = [...notice(1), event({ type: 'thinking', content: 'hm' })];
        expect(liveStatusLine(events, { waitingOnPerson: false, answering: false }, t)).toBeNull();
    });
});

describe('waiting for the GPU', () => {
    const queued = event({ type: 'status', status: 'working', phase: 'queued', queue_position: 2, message: 'Waiting for the GPU \u2014 2nd in line' });
    const state = { waitingOnPerson: false, answering: false };

    it('says the place in line in English', () => {
        expect(liveStatusLine([queued], state, t)).toBe('Waiting for the GPU, #\u20662\u2069 in line');
    });

    it('says it in Arabic with the number kept left to right', () => {
        const line = liveStatusLine([queued], state, translator('ar'));
        expect(line).toContain('\u0641\u064a \u0627\u0646\u062a\u0638\u0627\u0631');
        expect(line).toMatch(/\u20662\u2069/);
        expect(line).not.toContain('2nd');
    });

    it('keeps the raw message for another phase', () => {
        const other = event({ type: 'status', status: 'working', phase: 'warming', message: 'Warming up the model' });
        expect(liveStatusLine([other], state, t)).toBe('Warming up the model');
    });
});

describe('a call Auto checks before it runs', () => {
    const call = event({ type: 'tool_start', tool: 'run_shell_command', narration: 'Checking folder sizes' });
    const check = event({ type: 'status', status: 'working', phase: 'auto_check', message: 'Checking whether this needs your OK…' });
    const decided = event({ type: 'status', status: 'working', phase: 'auto_checked', message: 'Checking folder sizes' });
    const line = (events: StreamEvent[]) => liveStatusLine(events, { waitingOnPerson: false, answering: false }, t);

    it('says so only until Auto has decided, and adds no step', () => {
        expect(line([call, check])).toBe('Checking whether this needs your OK…');
        expect(line([call, check, decided])).toBe('Checking folder sizes');
        expect(stepsFromEvents([call, check, decided], t)).toHaveLength(1);
    });

    it('keeps the Auto notice in the timeline while the live line names each running call', () => {
        const notice = event({ type: 'status', status: 'warning', message: "Auto mode is on, so GAIA didn't ask first. Checking folder sizes" });
        const events: StreamEvent[] = [];
        for (let n = 1; n <= 2; n++) {
            events.push(call, check);
            expect(line(events)).toBe(check.message);
            events.push(decided, notice);
            expect(line(events)).toBe(call.narration);
            const steps = stepsFromEvents(events, t);
            expect(steps).toHaveLength(2 * n);
            expect(steps.at(-2)).toMatchObject({ type: 'tool', active: true });
            expect(steps.at(-1)).toMatchObject({ type: 'status', label: notice.message, success: false });
            events.push(event({ type: 'tool_result', success: true, summary: 'Done' }));
            expect(line(events)).toBeNull();
        }
        const warning = event({ type: 'status', status: 'warning', message: 'No folders found' });
        expect(line([warning])).toBe(warning.message);
    });
});

describe('the steps filter', () => {
    const rows = consolidateSteps(
        stepsFromEvents(
            [
                event({ type: 'tool_start', tool: 'web_search', detail: 'query: cats' }),
                event({ type: 'tool_result', success: true, summary: 'ok' }),
                event({ type: 'tool_start', tool: 'read_file', detail: 'path: a.txt' }),
                event({ type: 'tool_result', success: false, summary: 'missing' }),
            ],
            t,
        ),
        false,
    );
    const kept = (name: string, status: 'all' | 'success' | 'error') =>
        rows.filter((r) => matchesStepFilter(r, name, status, t)).map((r) => r.tool);

    it('sifts tool rows by name and by outcome, together', () => {
        expect(kept('', 'all')).toEqual(['web_search', 'read_file']);
        expect(kept('READ', 'all')).toEqual(['read_file']);
        expect(kept('', 'success')).toEqual(['web_search']);
        expect(kept('', 'error')).toEqual(['read_file']);
        expect(kept('read', 'success')).toEqual([]);
    });
});

describe('terminal output window', () => {
    const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n');

    it('folds a long log to a preview and expands to the whole', () => {
        expect(terminalWindow('ok', false)).toMatchObject({ text: 'ok', collapsible: false });
        const folded = terminalWindow(long, false);
        expect(folded.collapsible).toBe(true);
        expect(folded.text.split('\n').length).toBeLessThan(25);
        expect(terminalWindow(long, true).text).toBe(long);
    });

    it('never renders past the hard cap, even expanded', () => {
        const huge = 'x'.repeat(TERMINAL_HARD_CAP_CHARS * 5);
        const view = terminalWindow(huge, true);
        expect(view.text.length).toBe(TERMINAL_HARD_CAP_CHARS);
        expect(view.capped).toBe(true);
    });
});

describe('a step still running when the turn ends', () => {
    const steps = stepsFromEvents([event({ type: 'tool_start', tool: 'sleep', narration: 'Waiting' })], t);

    it('stops and keeps the time it had run', () => {
        expect(steps[0]!.active).toBe(true);
        const [ended] = endRunningSteps(steps, steps[0]!.timestamp + 13_000);
        expect(ended).toMatchObject({ active: false, latencyMs: 13_000 });
    });

    it('keeps its spinner in a live turn, where nothing ends it', () => {
        expect(consolidateSteps(steps, true)[0]).toMatchObject({ active: true });
    });
});

describe('a step\'s time comes from when its event arrived', () => {
    const start = stampArrival(event({ type: 'tool_start', tool: 'sleep', narration: 'Waiting' }), 50_000);

    it('freezes at the real duration even when the steps are rebuilt later', () => {
        const rebuilt = stepsFromEvents([start, stampArrival(event({ type: 'agent_error', content: 'Connection lost' }), 62_000)], t);
        const [ended] = endRunningSteps(rebuilt, 62_000);
        expect(ended).toMatchObject({ active: false, latencyMs: 12_000 });
    });

    it('does not move a live step when a later event arrives', () => {
        const later = stampArrival(event({ type: 'status', status: 'working', message: 'Still going' }), 58_000);
        expect(stepsFromEvents([start], t)[0]!.timestamp).toBe(50_000);
        expect(stepsFromEvents([start, later], t).find((s) => s.type === 'tool')!.timestamp).toBe(50_000);
    });
});
