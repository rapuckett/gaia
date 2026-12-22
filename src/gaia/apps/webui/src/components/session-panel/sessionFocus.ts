// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The session panel's reading of the chat; the rules live in sessionFocus.core so the phone shares them. */

import { useMemo } from 'react';
import { consolidateSteps, stagesOf, withoutStageLists, type PlanItemStatus } from '../AgentActivity';
import { isErrorContent, SERVER_CANCELLED_TEXT, turnEnding } from '../MessageBubble';
import { railState } from '../SideRail';
import { useChatStore } from '../../stores/chatStore';
import { useScheduleStore } from '../../stores/scheduleStore';
import { useSessionPanelStore } from '../../stores/sessionPanelStore';
import { useSessionEnvironment } from '../../hooks/useSessionEnvironment';
import type { AgentStep, Message } from '../../types';
import {
    commandsRun, focusFacets, sameFile, sitesContacted, turnHasDetails,
    type ChatDocument, type LivePlan, type SessionFocus,
} from '../../utils/sessionFocus.core';

export * from '../../utils/sessionFocus.core';

// The stage-aware plan reading needs the transcript's stage rules, which live with the component.

/** The latest plan among *steps* and how far it got; *running* says whether its turn is still going. */
function planOf(steps: AgentStep[], running: boolean, stoppedShort = false): LivePlan | null {
    const stages = stagesOf(steps, running, stoppedShort);
    if (stages) return { steps: stages.texts, statuses: stages.statuses };
    // A stage list the transcript doesn't draw (one stage, or no work done under it) is no plan here either.
    const rows = consolidateSteps(withoutStageLists(steps), running);
    for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (row.type !== 'plan' || !row.planSteps || row.planSteps.length === 0) continue;
        const lines = row.planNarrations?.length === row.planSteps.length ? row.planNarrations : row.planSteps;
        // A plan with no step under way yet has started nothing.
        const statuses = row.planStatuses ?? row.planSteps.map((): PlanItemStatus => 'pending');
        return { steps: lines, statuses };
    }
    return null;
}

/** The plan the running turn is working through, if it made one. */
export function livePlan(steps: AgentStep[]): LivePlan | null {
    return planOf(steps, true);
}

/**
 * The plan the latest answer worked through, kept until the next message so a
 * long task ends on what it finished and where it failed or was stopped.
 * Nothing once the person has moved on, or for an answer that made no plan.
 */
export function finishedPlan(messages: Message[]): LivePlan | null {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant') return null;
    const stopState = last.stopState ?? (last.content.trim() === SERVER_CANCELLED_TEXT ? 'stopped' : undefined);
    const failed = last.failed === true || last.stalled === true || isErrorContent(last.content);
    const endedShort = turnEnding(last.content, stopState, failed) !== undefined;
    const plan = planOf(last.agentSteps ?? [], false, endedShort);
    return plan ? { ...plan, finished: true } : null;
}

export function useSessionFocus(sessionId: string, messages: Message[], busy: boolean): SessionFocus {
    const session = useChatStore((s) => s.sessions.find((x) => x.id === sessionId));
    const library = useChatStore((s) => s.documents);
    const steps = useChatStore((s) => s.agentSteps);
    const allSchedules = useScheduleStore((s) => s.schedules);
    const signals = useSessionPanelStore((s) => s.signals[sessionId]);
    const { env } = useSessionEnvironment(sessionId);

    return useMemo(() => {
        const documents: ChatDocument[] = (env?.folders ?? [])
            .filter((f) => f.kind === 'file' && f.source === 'document')
            .map((entry) => ({ entry, doc: library.find((d) => sameFile(d.filepath, entry.path)) ?? null }));
        const schedules = allSchedules.filter((s) => s.session_id === sessionId && s.status !== 'cancelled');
        // Busy also covers comparing two answers, when no turn is streaming: the last plan stays.
        const plan = (busy ? livePlan(steps) : null) ?? finishedPlan(messages);
        const commands = commandsRun(messages, busy ? steps : []);
        const answer = railState(messages, busy);
        // A turn that used nothing but the local model has nothing to report.
        const showAnswer = answer?.kind === 'turn' && !!answer.turn.turnSummary && turnHasDetails(answer.turn.turnSummary);
        const { facets, coding } = focusFacets({
            agentType: session?.agent_type,
            sessionKind: session?.kind,
            schedules,
            commands,
            documents: documents.length,
            plan,
            sites: sitesContacted(messages),
            showAnswer,
            changedFiles: signals?.changedFiles ?? 0,
            changedCode: signals?.changedCode ?? 0,
            skills: signals?.skills ?? [],
        });
        return { facets, documents, schedules, plan, commands, coding, showAnswer };
    }, [allSchedules, busy, env, library, messages, session?.agent_type, session?.kind, sessionId, signals, steps]);
}
