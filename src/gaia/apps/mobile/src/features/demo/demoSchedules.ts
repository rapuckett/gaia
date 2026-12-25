// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaClient, ParsedSchedule, Schedule } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';

import type { SampleText } from './sample';

type Parts = Schedule['description_parts'];

interface When {
    seconds: number;
    parts: Parts;
}

const DAY = 86_400;
const DAY_NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const UNITS = { minute: 60, hour: 3600, day: DAY, week: 7 * DAY } as const;
const NOT_READ = 'Use a form like "daily at 8am", "weekdays at 9am" or "every 2 hours".';

const parts = (over: Partial<Parts> & Pick<Parts, 'kind'>): Parts => ({ count: null, unit: null, days: null, time: null, start_hour: null, end_hour: null, ...over });

/** "8am", "9:30 pm" or "21:00" as "HH:MM". */
function clockOf(text: string): string | null {
    const m = /^(\d{1,2})(?::(\d{2}))? ?(am|pm)?$/.exec(text);
    if (!m || (!m[2] && !m[3])) return null;
    const [hour, minute] = [Number(m[1]), Number(m[2] ?? 0)];
    if (minute > 59 || (m[3] ? hour < 1 || hour > 12 : hour > 23)) return null;
    const h = m[3] ? (hour % 12) + (m[3] === 'pm' ? 12 : 0) : hour;
    return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** The PC's common forms, in English as the PC reads them; null for any other wording. */
export function readWhen(input: string): When | null {
    const text = input.toLowerCase().trim().replace(/\s+/g, ' ').replace(/\.$/, '');
    const timed = / ?\bat (.+)$/.exec(text);
    const time = timed ? clockOf(timed[1]!) : null;
    if (timed && !time) return null;
    const head = (timed ? text.slice(0, timed.index) : text).replace(/^(?:every|on) (?=\w+day|\w+end)/, '');

    const days =
        /^weekdays?$/.test(head) ? [0, 1, 2, 3, 4]
        : /^weekends?$/.test(head) ? [5, 6]
        : DAY_NAMES.some((d) => head === d || head === `${d}s`) ? [DAY_NAMES.indexOf(head.replace(/s$/, ''))]
        : null;
    if (days) return { seconds: days.length === 1 ? 7 * DAY : DAY, parts: parts({ kind: 'days', days, time }) };
    if (time) return head === 'daily' || head === 'every day' || head === '' ? { seconds: DAY, parts: parts({ kind: 'daily', time }) } : null;

    const single = { hourly: 'hour', daily: 'day', weekly: 'week' }[head];
    const every = /^every (?:(\d{1,3}) ?)?(minute|min|m|hour|hr|h|day|d|week|w)s?$/.exec(head);
    const unit = (single ?? { m: 'minute', h: 'hour', d: 'day', w: 'week' }[every?.[2]?.[0] ?? '']) as keyof typeof UNITS | undefined;
    const count = Number(every?.[1] ?? 1);
    if (!unit || count < 1) return null;
    return { seconds: count * UNITS[unit], parts: parts({ kind: 'every', count, unit }) };
}

/** When it would run next on the phone's clock. */
export function nextRun({ seconds, parts: { days, time } }: When, now: number): string {
    if (!time && !days) return new Date(now + seconds * 1000).toISOString();
    const [hour, minute] = (time ?? '00:00').split(':').map(Number) as [number, number];
    const at = new Date(now);
    at.setHours(hour, minute, 0, 0);
    // JavaScript's week starts on Sunday, a schedule's on Monday.
    while (at.getTime() <= now || (days && !days.includes((at.getDay() + 6) % 7))) at.setDate(at.getDate() + 1);
    return at.toISOString();
}

/** The sample schedules. They can be added, changed, paused and deleted; none ever runs. */
export class DemoSchedules {
    private schedules: Schedule[] = [];

    constructor(text: SampleText, now: number) {
        this.add(text.morning.name, 'daily at 8:00', text.morning.prompt, now);
        this.add(text.review.name, 'fridays at 16:00', text.review.prompt, now);
    }

    private add(name: string, interval: string, prompt: string, now: number): Schedule {
        if (this.schedules.some((s) => s.name === name)) throw new GaiaApiError(409, `Schedule '${name}' already exists`);
        const schedule: Schedule = {
            id: `demo-schedule-${name}`,
            name,
            prompt,
            status: 'active',
            created_at: new Date(now).toISOString(),
            last_run_at: null,
            last_result: null,
            run_count: 0,
            error_count: 0,
            session_id: null,
            last_error: null,
            ...this.timing(interval, now),
        };
        this.schedules.push(schedule);
        return { ...schedule };
    }

    private timing(interval: string, now: number) {
        const when = readWhen(interval);
        if (!when) throw new GaiaApiError(400, NOT_READ);
        return {
            interval_seconds: when.seconds,
            next_run_at: nextRun(when, now),
            schedule_config: JSON.stringify({ raw_input: interval }),
            description: interval,
            description_parts: when.parts,
        };
    }

    private change(name: string, change: Partial<Schedule>): Schedule {
        const at = this.schedules.findIndex((s) => s.name === name);
        if (at < 0) throw new GaiaApiError(404, `Schedule '${name}' not found`);
        this.schedules[at] = { ...this.schedules[at]!, ...change };
        return { ...this.schedules[at]! };
    }

    methods() {
        return {
            listSchedules: async () => {
                const now = Date.now();
                // Nothing runs here, so a time that has passed moves on to the one after it.
                for (const s of this.schedules) if (s.next_run_at && Date.parse(s.next_run_at) <= now) s.next_run_at = nextRun({ seconds: s.interval_seconds, parts: s.description_parts }, now);
                return { schedules: this.schedules.map((s) => ({ ...s })), total: this.schedules.length };
            },
            createSchedule: async ({ name, interval, prompt }) => this.add(name, interval, prompt, Date.now()),
            parseSchedule: async (input): Promise<ParsedSchedule> => {
                const when = readWhen(input);
                return {
                    interval_seconds: when?.seconds ?? 0,
                    time_of_day: when?.parts.time ?? null,
                    start_hour: null,
                    end_hour: null,
                    days_of_week: when?.parts.days ?? null,
                    description: when ? input : NOT_READ,
                    description_parts: when?.parts ?? null,
                    next_run_at: when ? nextRun(when, Date.now()) : null,
                    valid: when !== null,
                };
            },
            editSchedule: async (name, { interval, prompt }) => this.change(name, { prompt, ...this.timing(interval, Date.now()) }),
            updateScheduleStatus: async (name, status) => this.change(name, { status }),
            listScheduleResults: async (name) => {
                this.change(name, {});
                return { results: [], total: 0 };
            },
            deleteSchedule: async (name) => {
                this.change(name, {});
                this.schedules = this.schedules.filter((s) => s.name !== name);
                return { deleted: true };
            },
        } satisfies Partial<GaiaClient>;
    }
}
