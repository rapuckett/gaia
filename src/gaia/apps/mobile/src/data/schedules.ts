// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import type { CreateScheduleRequest, EditScheduleRequest, DeleteScheduleResult, Schedule, ScheduleList, ScheduleResults } from '@/api/client.types';
import { APP_POLL_MS, SCHEDULE_RESULTS_LIMIT, SCHEDULES_POLL_MS } from '@/api/constants';

import { useGaiaClient } from './GaiaClientProvider';
import { failedWithoutData, requireClient } from './queries';

export const scheduleKeys = {
    list: ['schedules'] as const,
    results: (name: string) => ['schedules', name, 'results'] as const,
};

/** A Pause or Resume the PC hasn't answered: what was last asked for, what the PC last confirmed, and the queue that keeps requests in order. */
interface StatusChange {
    wanted: Schedule['status'];
    confirmed: Schedule['status'];
    waiting: number;
    tail: Promise<unknown>;
}

const statusChanges = new WeakMap<QueryClient, Map<string, StatusChange>>();

function changesFor(queryClient: QueryClient): Map<string, StatusChange> {
    let changes = statusChanges.get(queryClient);
    if (!changes) statusChanges.set(queryClient, (changes = new Map()));
    return changes;
}

/** As the person left it: a read made before the PC applied the change must not flip the switch back. */
function asAsked(queryClient: QueryClient, schedule: Schedule): Schedule {
    const change = changesFor(queryClient).get(schedule.name);
    return change ? { ...schedule, status: change.wanted } : schedule;
}

async function readSchedules(queryClient: QueryClient, read: Promise<ScheduleList>): Promise<ScheduleList> {
    const list = await read;
    return { ...list, schedules: list.schedules.map((s) => asAsked(queryClient, s)) };
}

/** The PC's scheduled tasks, re-read while the screen is open (`focused`) so run counts and times follow the PC. */
export function useSchedules({ focused = true }: { focused?: boolean } = {}) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useQuery<ScheduleList>({
        queryKey: scheduleKeys.list,
        enabled: client !== null,
        queryFn: ({ signal }) => readSchedules(queryClient, requireClient(client).listSchedules({ signal })),
        // Each poll would put a failed query with no data back to pending, showing a skeleton for good.
        refetchInterval: (query) => (!focused || failedWithoutData(query) ? false : SCHEDULES_POLL_MS),
    });
}

/**
 * The app-wide read of the schedules, on the same query as the screen's. It re-reads every APP_POLL_MS while the app is
 * active, and skips a tick when the screen's faster poll has already refreshed the data, so the PC is asked once.
 */
export function useSchedulesInApp() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const query = useQuery<ScheduleList>({
        queryKey: scheduleKeys.list,
        enabled: client !== null,
        queryFn: ({ signal }) => readSchedules(queryClient, requireClient(client).listSchedules({ signal })),
    });
    useEffect(() => {
        if (client === null) return;
        const timer = setInterval(() => {
            if (AppState.currentState !== 'active') return;
            queryClient
                .fetchQuery<ScheduleList>({
                    queryKey: scheduleKeys.list,
                    queryFn: ({ signal }) => readSchedules(queryClient, client.listSchedules({ signal })),
                    staleTime: APP_POLL_MS - 1000,
                })
                .catch((err: unknown) => console.warn('Could not re-read the scheduled tasks', err));
        }, APP_POLL_MS);
        return () => clearInterval(timer);
    }, [client, queryClient]);
    return query;
}

/** A schedule's recent runs; `lastRunAt` is in the key so a finished run re-reads the history. */
export function useScheduleResults(name: string, lastRunAt: string | null, enabled: boolean) {
    const client = useGaiaClient();
    return useQuery<ScheduleResults>({
        queryKey: [...scheduleKeys.results(name), lastRunAt],
        enabled: client !== null && enabled,
        queryFn: ({ signal }) => requireClient(client).listScheduleResults(name, SCHEDULE_RESULTS_LIMIT, { signal }),
    });
}

function replaceSchedule(queryClient: QueryClient, updated: Schedule): void {
    const shown = asAsked(queryClient, updated);
    queryClient.setQueryData<ScheduleList>(scheduleKeys.list, (list) =>
        list && { ...list, schedules: list.schedules.map((s) => (s.name === shown.name ? shown : s)) },
    );
}

function setStatus(queryClient: QueryClient, name: string, status: Schedule['status']): void {
    queryClient.setQueryData<ScheduleList>(scheduleKeys.list, (list) =>
        list && { ...list, schedules: list.schedules.map((s) => (s.name === name ? { ...s, status } : s)) },
    );
}

/** Creates a schedule: `mutate({ name, interval, prompt, timezone })`, then re-reads the list. A 409 `GaiaApiError` means the name is taken. */
export function useCreateSchedule() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<Schedule, Error, CreateScheduleRequest>({
        mutationFn: (request) => requireClient(client).createSchedule(request),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: scheduleKeys.list }),
    });
}

/** Edits a schedule in place: `mutate({ name, request })`. */
export function useEditSchedule() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<Schedule, Error, { name: string; request: EditScheduleRequest }>({
        mutationFn: ({ name, request }) => requireClient(client).editSchedule(name, request),
        onSuccess: (updated) => replaceSchedule(queryClient, updated),
    });
}

/**
 * Pauses or resumes a schedule: `mutate({ name, status })`. The list shows the new status at once and goes back if the
 * PC refuses; quick taps reach the PC in order. Use `mutateAsync` to hear about each one.
 */
export function useUpdateScheduleStatus() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const settled = async (name: string, confirmed?: Schedule['status']) => {
        // A read still in flight may predate the answer.
        await queryClient.cancelQueries({ queryKey: scheduleKeys.list });
        const changes = changesFor(queryClient);
        const change = changes.get(name);
        if (!change) return;
        if (confirmed) change.confirmed = confirmed;
        change.waiting -= 1;
        if (change.waiting === 0) changes.delete(name);
        return change;
    };
    return useMutation<Schedule, Error, { name: string; status: 'active' | 'paused' }>({
        mutationFn: ({ name, status }) => {
            const change = changesFor(queryClient).get(name)!;
            const sent = change.tail.then(() => requireClient(client).updateScheduleStatus(name, status));
            change.tail = sent.catch(() => undefined);
            return sent;
        },
        onMutate: async ({ name, status }) => {
            await queryClient.cancelQueries({ queryKey: scheduleKeys.list });
            const changes = changesFor(queryClient);
            const shown = queryClient.getQueryData<ScheduleList>(scheduleKeys.list)?.schedules.find((s) => s.name === name)?.status;
            const change = changes.get(name) ?? { wanted: status, confirmed: shown ?? status, waiting: 0, tail: Promise.resolve() };
            change.wanted = status;
            change.waiting += 1;
            changes.set(name, change);
            setStatus(queryClient, name, status);
        },
        onSuccess: async (updated) => {
            await settled(updated.name, updated.status);
            replaceSchedule(queryClient, updated);
        },
        onError: async (_error, { name }) => {
            const change = await settled(name);
            if (change?.waiting === 0) setStatus(queryClient, name, change.confirmed);
            void queryClient.invalidateQueries({ queryKey: scheduleKeys.list });
        },
    });
}

/** Runs a schedule once now: `mutate(name)`. Rejects with a 409 `GaiaApiError` while a run is in flight. */
export function useRunSchedule() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<Schedule, Error, string>({
        mutationFn: (name) => requireClient(client).runSchedule(name),
        onSuccess: (updated) => replaceSchedule(queryClient, updated),
    });
}

/** Deletes a schedule: `mutate(name)`. */
export function useDeleteSchedule() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<DeleteScheduleResult, Error, string>({
        mutationFn: (name) => requireClient(client).deleteSchedule(name),
        onSuccess: (_result, name) =>
            queryClient.setQueryData<ScheduleList>(scheduleKeys.list, (list) =>
                list && { ...list, schedules: list.schedules.filter((s) => s.name !== name), total: list.total - 1 },
            ),
    });
}
