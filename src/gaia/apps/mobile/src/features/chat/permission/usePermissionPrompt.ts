// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react';

import type { MessageKey } from '@webui/i18n/registry';
import type { GaiaNotification } from '@webui/types/agent';
import { isChatOnlyGrant, repeatedAllowCount } from '@webui/utils/permissionPrompts.core';
import { permissionRequestNotification } from '@webui/utils/toolEvents.core';

import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { useConfirmTool, useSystemStatus } from '@/data';
import { isPcRefusal } from '@/features/settings/PcOnlyNotice';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { deadlineFor, recordAnsweredPrompt, useAnsweredPrompts } from '@/state/permissionPrompts';
import { isUnconfirmed, markPromptResolved, permissionAnswered, readTurn, updateTurn, useChatStreamStore } from '@/state/chatStreams';

import { drawablePrompt } from './PermissionPrompt';

export type PermissionChoice = 'once' | 'always' | 'always_changes' | 'deny';

/** Why an answer didn't go through, as a line to say, and whether the request still waits for one. */
export interface Refusal {
    line: MessageKey;
    open: boolean;
}

/** The PC has no such request waiting, or won't take this answer to it. */
const isRefused = (error: unknown) => error instanceof GaiaApiError && (error.status === 404 || error.status === 409);
/** The PC sent an object with no message in it: nothing a person can read. */
const wordless = (error: unknown) => error instanceof GaiaApiError && !!error.body && typeof error.body.message !== 'string';
/** The PC says the request isn't all here, whatever this app was sent. */
const isCutShort = (error: unknown) => error instanceof GaiaApiError && error.body?.code === 'request_cut_short';
/** The PC took no answer, because this one didn't name its request; the request still waits. */
const isUnnamed = (error: unknown) => error instanceof GaiaApiError && error.body?.code === 'approval_needs_id';
/** `unsure`: an earlier answer may have reached the PC, so an ended request doesn't mean none was needed. */
const refusalLine = (error: unknown, unsure: boolean): MessageKey =>
    isCutShort(error) ? 'mobileApp.voice.tooLong' : error instanceof GaiaNetworkError ? 'mobileApp.error.network' : error instanceof GaiaApiError && error.status === 404 && !unsure ? 'notifications.answerExpired' : 'mobileApp.error.httpNoDetail';

export interface PermissionPromptState {
    prompt: GaiaNotification;
    /** The PC's request itself: another object each time it asks. */
    request: object;
    /** The phone is reconnecting and can't know whether the request still waits: only a deny is sent. */
    unconfirmed: boolean;
    repeats: number;
    busy: boolean;
    error: string | null;
    errorDetail: string | null;
    /** The PC refused an allow kept for every chat from this device: it is made on the PC. */
    errorPcOnly: boolean;
    /** Whether Always allow keeps the grant for every chat. */
    everywhere: boolean;
    /** Unset where the PC won't take a grant for every chat from this device, so the choice isn't offered. */
    onEverywhere?(on: boolean): void;
    /** False only once the PC is known not to be Windows: until then the card says how cmd reads `^` escapes. */
    windowsPc: boolean;
    /** `done` is told once the PC took the answer (null) or refused it. */
    onAnswer(choice: PermissionChoice, done?: (refusal: Refusal | null) => void): void;
    onExpired(): void;
}

/** Whether a tool approval card is waiting in this chat: what usePermissionPrompt shows, without its answer wiring. */
export function useApprovalWaiting(sessionId: string): boolean {
    return useChatStreamStore((state) => {
        const event = state.turns[sessionId]?.pendingPermission;
        return !!event && !(event.confirm_id && state.resolved[sessionId]?.[event.confirm_id]);
    });
}

/** The tool approval the chat's turn waits on, or null. Feeds the permission card's props. */
export function usePermissionPrompt(sessionId: string): PermissionPromptState | null {
    const t = useT();
    const event = useChatStreamStore((state) => state.turns[sessionId]?.pendingPermission ?? null);
    const unconfirmed = useChatStreamStore((state) => !!state.turns[sessionId] && isUnconfirmed(state.turns[sessionId]));
    const settled = useChatStreamStore((state) => (event?.confirm_id ? state.resolved[sessionId]?.[event.confirm_id] : undefined));
    const history = useAnsweredPrompts(sessionId);
    const confirm = useConfirmTool();
    const savedOn = useAlwaysEverywhere((s) => s.on);
    const setSaved = useAlwaysEverywhere((s) => s.set);
    // A grant for every chat is guarded like the saved list's own routes: the PC or a device it allowed.
    const everywhereRefused = useDeviceRefused('DELETE', ENDPOINTS.chatPermissionsSaved);
    const windowsPc = (useSystemStatus().data?.host_os ?? 'windows') === 'windows';

    // The request the PC called cut short: only a deny is left, even after a later answer fails some other way.
    const [cutShort, setCutShort] = useState<string | null>(null);
    // The request an answer may have reached with its reply lost, until the request closes.
    const [unsure, setUnsure] = useState<string | null>(null);
    const prompt = useMemo(() => {
        if (!event || settled) return null;
        const whole = drawablePrompt(permissionRequestNotification(event, sessionId, [...history], t), t, windowsPc);
        const built = cutShort === whole.id ? { ...whole, argsTruncated: true } : whole;
        if (built.expiresAt === undefined && built.timeoutSeconds && built.timeoutSeconds > 0) {
            return { ...built, expiresAt: deadlineFor(sessionId, built.id, built.timeoutSeconds) };
        }
        return built;
    }, [event, settled, sessionId, history, t, windowsPc, cutShort]);

    if (!prompt || !event) return null;
    // The PC refuses "every chat" for a prompt it can't name, so one without an id isn't offered it.
    const offerEverywhere = !everywhereRefused && !!prompt.confirmId;
    const everywhere = savedOn && offerEverywhere;

    // The card itself says so once it is marked.
    const failed = !isCutShort(confirm.error) && confirm.isError && confirm.variables?.confirm_id === prompt.confirmId;
    // The backend already denied it; nothing to send.
    const onExpired = () => {
        markPromptResolved(sessionId, prompt.id, { state: 'expired' });
        updateTurn(sessionId, (turn) => permissionAnswered(turn, prompt.confirmId));
    };
    const refusedBefore = failed && isRefused(confirm.error);
    const onAnswer = (choice: PermissionChoice, done?: (refusal: Refusal | null) => void) => {
        // As the chat stands now, not as it was drawn.
        const turn = readTurn(sessionId);
        if (choice !== 'deny' && (turn.pendingPermission !== event || isUnconfirmed(turn))) {
            const open = turn.pendingPermission !== null;
            done?.({ line: open ? 'mobileApp.voice.notYet' : 'notifications.answerExpired', open });
            return;
        }
        const always = choice.startsWith('always');
        // The PC also refuses it for an answer that only covers this chat; the one for changes to files may still carry it.
        const forEvery = everywhere && (choice === 'always_changes' || (choice === 'always' && !isChatOnlyGrant(prompt)));
        confirm.mutate(
            { session_id: sessionId, approved: choice !== 'deny', always, ...(forEvery ? { everywhere: true } : {}), ...(choice === 'always_changes' ? { changes: true } : {}), confirm_id: prompt.confirmId },
            {
                onSuccess: () => {
                    recordAnsweredPrompt(sessionId, prompt, choice === 'deny' ? 'deny' : 'allow');
                    done?.(null);
                },
                onError: (error) => {
                    if (isCutShort(error)) setCutShort(prompt.id);
                    if (!isRefused(error) && !isUnnamed(error)) setUnsure(prompt.id);
                    // A request still waiting always takes a deny. The first refusal is shown, since it may have been answered elsewhere,
                    // or here by an answer whose reply was lost; after it, Deny closes the card.
                    const over = choice === 'deny' && refusedBefore && isRefused(error);
                    if (over) onExpired();
                    done?.({ line: refusalLine(error, unsure === prompt.id), open: !over });
                },
            },
        );
    };
    const pcOnly = failed && !!confirm.variables?.everywhere && isPcRefusal(confirm.error);

    return {
        prompt,
        request: event,
        unconfirmed,
        repeats: repeatedAllowCount([...history], prompt),
        busy: confirm.isPending,
        error: failed && !pcOnly ? describeHttpFailure(confirm.error, t).text : null,
        errorDetail: failed && !pcOnly && !wordless(confirm.error) ? (describeHttpFailure(confirm.error, t).detail ?? null) : null,
        errorPcOnly: pcOnly,
        everywhere,
        ...(offerEverywhere ? { onEverywhere: setSaved } : {}),
        windowsPc,
        onAnswer,
        onExpired,
    };
}
