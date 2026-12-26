// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createFakeClient, type FakeClientData } from '@/api/fake';
import type { ScheduleDescription, UnreadImages, UnreadImagesItem } from '@webui/types';

import type { Automation, GaiaClient, Schedule, ScheduleResult } from '@/api/client.types';

import type { SchedulesDevStart } from './SchedulesScreen';

/** The Schedules screen in one state: the fake PC's schedules and what a tap would have opened. */
export interface SchedulesScene {
    data: FakeClientData;
    dev?: SchedulesDevStart;
}

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const every = (count: number, unit: ScheduleDescription['unit']): ScheduleDescription => ({ kind: 'every', count, unit, days: null, time: null, start_hour: null, end_hour: null });
const daily = (time: string): ScheduleDescription => ({ kind: 'daily', count: null, unit: null, days: null, time, start_hour: null, end_hour: null });
const weekdays: ScheduleDescription = { kind: 'days', count: null, unit: null, days: [0, 1, 2, 3, 4], time: '08:00', start_hour: null, end_hour: null };

const schedule = (name: string, over: Partial<Schedule> = {}): Schedule => ({
    id: `id-${name}`, name, interval_seconds: 3600, prompt: 'Summarize my unread email and list what needs a reply.', status: 'active',
    created_at: hoursFromNow(-200), last_run_at: hoursFromNow(-3), next_run_at: hoursFromNow(5), last_result: 'Done', run_count: 12, error_count: 0,
    session_id: `chat-${name}`, schedule_config: null, description: 'Every day at 8:00 AM', description_parts: daily('08:00'), last_error: null, ...over,
});

const DAILY = schedule('daily-summary');
const WEEKDAYS = schedule('standup-notes', { prompt: 'Collect yesterday\'s commits and write the standup note.', description_parts: weekdays, description: 'Weekdays at 8:00 AM', run_count: 40 });
const PAUSED = schedule('weekly-backup-check', { status: 'paused', next_run_at: null, description_parts: every(1, 'week'), description: 'Every week', prompt: 'Check that the weekend backup finished.' });
const FAILED = schedule('inbox-triage', { run_count: 9, error_count: 3, last_error: 'The step "send email" needs approval, so the run stopped.', description_parts: every(2, 'hour'), description: 'Every 2 hours' });
const RUNNING = schedule('news-digest', { running: true, description_parts: every(30, 'minute'), description: 'Every 30 minutes', prompt: 'Read the day\'s headlines and write a three-line digest.' });
const SOON = schedule('water-reminder', { next_run_at: new Date(Date.now() + 40_000).toISOString(), description_parts: every(1, 'hour'), description: 'Every hour', prompt: 'Remind me to drink water.' });
const LONG = schedule('quarterly-report-with-a-very-long-schedule-name-that-wraps', { prompt: 'Pull every revenue figure from the finance folder, compare it with the previous quarter, flag anything that moved by more than ten percent, and draft three paragraphs for the board pack. '.repeat(2) });

const run = (id: string, hours: number, over: Partial<ScheduleResult> = {}): ScheduleResult => ({
    id, task_id: 'x', executed_at: hoursFromNow(-hours), result: 'You have 4 unread emails. Two need a reply: the invoice from Acme and the dentist.', error: null, ...over,
});

/** What a run left out, as the PC sends it. */
const leftOut = (kind: UnreadImagesItem['kind'], files: string[], provider: string | null, why: string, more = false): UnreadImages => ({
    text: `Images GAIA didn't read: ${files.join(', ')}${more ? ', …' : ''}. ${why}`,
    items: [{ kind, files, more, provider }],
});
const TO_FIREWORKS = 'When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in Settings › Models › Reading images.';
const LEFT_OUT = leftOut('not_picked', ['chart.png'], 'Fireworks AI', TO_FIREWORKS);
const LEFT_OUT_MANY = leftOut('not_picked', ['harbor-sunrise.jpg', 'receipt-scan-2026-11-02.png', 'whiteboard-planning-session.jpg', 'plant-label.png', 'scan-of-the-quarterly-board-report-final-version-2.pdf', 'floor-plan.png', 'passport-form.pdf', 'menu.jpg', 'invoice-acme-1042.pdf', 'team-photo.jpg'], 'Fireworks AI', TO_FIREWORKS, true);
const LEFT_OUT_UNPLACED = leftOut('not_picked', ['chart.png'], null, "When GAIA works on its own, it sends images to a model it can't place only if you choose that model in Settings › Models › Reading images.");
const LEFT_OUT_KEPT = leftOut('file_rule', ['chart.png'], null, 'They were added for a different model. To have the model you use now read them, open Documents and read them again.');
/** A run that never started, on an agent too old to leave images unread. */
const NOT_RUN: UnreadImages = {
    text: "This job didn't run. The GAIA agent on your PC is too old to leave images unread, and a model from Fireworks AI would read them. Update GAIA on your PC in Settings › General › Updates. You can also choose an image model that runs on your PC, or the one that reads images now, in Settings › Models › Reading images.",
    items: [{ kind: 'not_run', files: [], more: false, provider: 'Fireworks AI', fixes: ['update', 'local_model', 'pick_model'] }],
};
const endedBy = (result: string, unread_images: UnreadImages) => ({ result: [result, unread_images.text].filter(Boolean).join('\n\n'), unread_images });

const RESULTS: Record<string, ScheduleResult[]> = {
    'daily-summary': [run('r1', 3), run('r2', 27, { result: '' }), run('r3', 51, { error: 'The PC was asleep, so this run was missed.' })],
    'inbox-triage': [run('r4', 2, { result: null, error: 'The step "send email" needs approval, so the run stopped.' }), run('r5', 4)],
    'weekly-backup-check': [],
};

const secondsFromNow = (h: number) => Math.round((Date.now() + h * 3_600_000) / 1000);
const chatMade = (id: string, name: string, over: Partial<Automation>): Automation => ({
    id, name, kind: 'reminder', heartbeat: false, paused: false, every_seconds: 0, next_at: secondsFromNow(3), last_run_at: 0, runs: 0,
    prompt: '', say: '', check: '', quiet: '', days: '', failures: 0, ...over,
});
const STRETCH = chatMade('a1b2c3d4', 'Stretch break', { say: 'Time to stretch.', every_seconds: 86400, days: 'mon,tue,wed,thu,fri', runs: 6, last_run_at: secondsFromNow(-20) });
const INBOX = chatMade('b2c3d4e5', 'Inbox digest', { kind: 'summary', every_seconds: 86400, prompt: 'Summarize what came into my inbox today.', runs: 12, last_run_at: secondsFromNow(-9) });
const CHAT_PAUSED = chatMade('e5f6a7b8', 'Rainier weather', { kind: 'alert', every_seconds: 3600, prompt: 'Tell me if the Rainier forecast drops below freezing.', paused: true });

const COMMON: FakeClientData = { schedules: [DAILY, WEEKDAYS, PAUSED], scheduleResults: RESULTS, automations: { automations: [] } };

const scene = (over: Partial<SchedulesScene> = {}): SchedulesScene => ({ ...over, data: { ...COMMON, ...over.data } });

export const SCHEDULE_SCENES = {
    list: scene({ data: { schedules: [DAILY, WEEKDAYS, PAUSED, FAILED, RUNNING] } }),
    empty: scene({ data: { schedules: [] } }),
    paused: scene({ data: { schedules: [PAUSED, DAILY] } }),
    failed: scene({ data: { schedules: [FAILED, DAILY] } }),
    running: scene({ data: { schedules: [RUNNING, DAILY] } }),
    countdown: scene({ data: { schedules: [SOON, DAILY] } }),
    'long-text': scene({ data: { schedules: [LONG, DAILY] } }),
    // Made in chat (schedules.fromChat): a reminder and a summary beside the schedules, a paused one, only chat-made rows, the delete confirmation, and Discord not paired.
    'chat-made': scene({ data: { schedules: [DAILY, PAUSED], automations: { automations: [STRETCH, INBOX] } } }),
    'chat-made-paused': scene({ data: { schedules: [DAILY], automations: { automations: [CHAT_PAUSED, STRETCH] } } }),
    'chat-made-only': scene({ data: { schedules: [], automations: { automations: [STRETCH] } } }),
    'chat-made-delete': scene({ data: { schedules: [DAILY], automations: { automations: [STRETCH, INBOX] } }, dev: { deletedChat: { id: 'a1b2c3d4', name: 'Stretch break' } } }),
    'new-empty': scene({ dev: { form: { when: '', name: '', prompt: '' } } }),
    'new-valid': scene({ dev: { form: { when: 'every weekday at 8am', name: 'standup-notes', prompt: 'Write the standup note from yesterday\'s commits.' } } }),
    'new-invalid': scene({ dev: { form: { when: 'whenever', name: 'standup-notes', prompt: 'Write the standup note.' } } }),
    edit: scene({ data: { schedules: [DAILY, PAUSED] }, dev: { form: { when: 'Every day at 8:00 AM', name: 'daily-summary', prompt: DAILY.prompt } } }),
    'edit-open': scene({ data: { schedules: [DAILY, PAUSED] }, dev: { editing: 'daily-summary' } }),
    'edit-saving': scene({ data: { schedules: [DAILY, PAUSED], editScheduleError: 'saving' }, dev: { editing: 'daily-summary' } }),
    'edit-failed': scene({ data: { schedules: [DAILY, PAUSED], editScheduleError: new Error('The schedule scheduler is busy: lock timeout') }, dev: { editing: 'daily-summary' } }),
    'delete-undo': scene({ dev: { deleted: 'daily-summary' } }),
    history: scene({ dev: { historyOpen: 'daily-summary' } }),
    'history-failed': scene({ data: { schedules: [FAILED, DAILY] }, dev: { historyOpen: 'inbox-triage' } }),
    // A run that left images out: one, a long list, a reader GAIA can't place, and a failed run.
    'history-images': scene({ data: { scheduleResults: { 'daily-summary': [run('i1', 3, endedBy('Two orders came in.', LEFT_OUT)), run('i2', 27, endedBy('', LEFT_OUT_UNPLACED)), run('i4', 51, endedBy('No orders came in.', LEFT_OUT_KEPT))] } }, dev: { historyOpen: 'daily-summary' } }),
    'history-images-many': scene({ data: { scheduleResults: { 'daily-summary': [run('i3', 3, endedBy('Two orders came in.', LEFT_OUT_MANY))] } }, dev: { historyOpen: 'daily-summary' } }),
    'failed-images': scene({ data: { schedules: [{ ...FAILED, last_error: `The run stopped.\n\n${LEFT_OUT.text}`, last_unread_images: LEFT_OUT }, DAILY] } }),
    'history-not-run': scene({ data: { schedules: [{ ...FAILED, last_error: NOT_RUN.text, last_unread_images: NOT_RUN }, DAILY], scheduleResults: { 'inbox-triage': [run('i5', 2, { result: null, error: NOT_RUN.text, unread_images: NOT_RUN }), run('i6', 4)] } }, dev: { historyOpen: 'inbox-triage' } }),
    'failed-not-run': scene({ data: { schedules: [{ ...FAILED, last_error: NOT_RUN.text, last_unread_images: NOT_RUN }, DAILY] } }),
    'history-empty': scene({ dev: { historyOpen: 'weekly-backup-check' } }),
    'action-error': scene({ dev: { error: "Schedule 'daily-summary' is already running" } }),
} satisfies Record<string, SchedulesScene>;

export type ScheduleSceneName = keyof typeof SCHEDULE_SCENES;

export function schedulesSceneClient(found: SchedulesScene): GaiaClient {
    const client = createFakeClient(found.data);
    // The fake parser answers "every hour" to any text; give the weekday sentence its own reading.
    return {
        ...client,
        parseSchedule: async (input, tz, options) =>
            /weekday/i.test(input)
                ? { interval_seconds: 86_400, time_of_day: '08:00', start_hour: null, end_hour: null, days_of_week: [0, 1, 2, 3, 4], description: 'Weekdays at 8:00 AM', description_parts: weekdays, next_run_at: hoursFromNow(5), valid: true }
                : client.parseSchedule(input, tz, options),
    };
}
