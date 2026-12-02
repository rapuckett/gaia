// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The rules of webui's utils/automationSchedule.ts, which can't be imported: it pulls in the web's chat store.

import type { ScheduleDescription } from '@webui/types';

import type { Translate } from '@/i18n/useT';

import { describeSchedule } from './scheduleText';

const DAY_CODES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const UNIT_SECONDS: [NonNullable<ScheduleDescription['unit']>, number][] = [
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
];

const dayIndex = (word: string): number => DAY_CODES.indexOf(word.trim().toLowerCase().slice(0, 3));

/** "mon-fri", "weekdays", "mon,wed,fri" as day numbers (0 = Monday); null for anything else. */
export function parseDays(text: string): number[] | null {
    const raw = text.trim().toLowerCase();
    if (raw === 'weekdays') return [0, 1, 2, 3, 4];
    if (raw === 'weekends') return [5, 6];
    const days = new Set<number>();
    for (const part of raw.split(',')) {
        const [from, to, extra] = part.split('-').map(dayIndex);
        if (from < 0 || extra !== undefined) return null;
        if (to === undefined) {
            days.add(from);
        } else if (to < 0 || to < from) {
            return null;
        } else {
            for (let d = from; d <= to; d++) days.add(d);
        }
    }
    return days.size > 0 ? [...days].sort((a, b) => a - b) : null;
}

/** "1d", "every 30m", "2 hours" as seconds; null for anything else. */
function parseEvery(text: string): number | null {
    const m = /^(?:every\s+)?(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)$/i.exec(text.trim());
    if (!m) return null;
    const unit = m[2].toLowerCase()[0];
    return Number(m[1]) * { m: 60, h: 3600, d: 86400, w: 604800 }[unit]!;
}

/** "8am", "8:30 pm", "17:30" as "HH:MM"; null for anything else (a date, "tomorrow 9am"). */
function parseClock(text: string): string | null {
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
    if (!m) return null;
    let hour = Number(m[1]);
    const minute = Number(m[2] ?? 0);
    const meridiem = m[3]?.toLowerCase();
    if (minute > 59 || hour > 23 || (meridiem && (hour < 1 || hour > 12))) return null;
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function repeatParts(seconds: number, days: number[] | null, time: string | null): ScheduleDescription | null {
    if (seconds <= 0) return null;
    if (seconds === 86400 && time) return { kind: 'days', count: null, unit: null, days: days ?? ALL_DAYS, time, start_hour: null, end_hour: null };
    if (time) return null;
    const unit = UNIT_SECONDS.find(([, size]) => seconds % size === 0);
    if (!unit) return null;
    return { kind: 'every', count: seconds / unit[1], unit: unit[0], days, time: null, start_hour: null, end_hour: null };
}

/** The create_automation arguments as one phrase in the UI language; null when any part isn't one this reads, so the card shows them as sent. */
export function automationArgsPhrase(args: { every: string; at: string; days: string }, t: Translate): string | null {
    const seconds = args.every ? parseEvery(args.every) : null;
    const days = args.days ? parseDays(args.days) : null;
    const time = args.at ? parseClock(args.at) : null;
    if (seconds === null || (args.days && !days) || (args.at && !time)) return null;
    return describeSchedule(repeatParts(seconds, days, time), t);
}
