// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo } from 'react';

import type { GaiaNotification } from '@webui/types/agent';
import { chatOnlyScope, repeatedAllowCount } from '@webui/utils/permissionPrompts.core';
import { permissionRequestNotification } from '@webui/utils/toolEvents.core';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useConfirmTool, useSystemStatus } from '@/data';
import { isPcRefusal } from '@/features/settings/PcOnlyNotice';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { deadlineFor, recordAnsweredPrompt, useAnsweredPrompts } from '@/state/permissionPrompts';
import { markPromptResolved, permissionAnswered, updateTurn, useChatStreamStore } from '@/state/chatStreams';

export type PermissionChoice = 'once' | 'always' | 'always_changes' | 'deny';

export interface PermissionPromptState {
    prompt: GaiaNotification;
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
    onAnswer(choice: PermissionChoice): void;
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
    const settled = useChatStreamStore((state) => (event?.confirm_id ? state.resolved[sessionId]?.[event.confirm_id] : undefined));
    const history = useAnsweredPrompts(sessionId);
    const confirm = useConfirmTool();
    const savedOn = useAlwaysEverywhere((s) => s.on);
    const setSaved = useAlwaysEverywhere((s) => s.set);
    // A grant for every chat is guarded like the saved list's own routes: the PC or a device it allowed.
    const everywhereRefused = useDeviceRefused('DELETE', ENDPOINTS.chatPermissionsSaved);
    const windowsPc = (useSystemStatus().data?.host_os ?? 'windows') === 'windows';

    const prompt = useMemo(() => {
        if (!event || settled) return null;
        const built = permissionRequestNotification(event, sessionId, [...history], t);
        if (built.expiresAt === undefined && built.timeoutSeconds && built.timeoutSeconds > 0) {
            return { ...built, expiresAt: deadlineFor(sessionId, built.id, built.timeoutSeconds) };
        }
        return built;
    }, [event, settled, sessionId, history, t]);

    if (!prompt) return null;
    // The PC refuses "every chat" for a prompt it can't name and for an answer that only covers this chat, so neither is offered it.
    const offerEverywhere = !everywhereRefused && !!prompt.confirmId && !chatOnlyScope(prompt.alwaysScope);
    const everywhere = savedOn && offerEverywhere;

    const onAnswer = (choice: PermissionChoice) => {
        const always = choice.startsWith('always');
        confirm.mutate(
            { session_id: sessionId, approved: choice !== 'deny', always, ...(always && everywhere ? { everywhere: true } : {}), ...(choice === 'always_changes' ? { changes: true } : {}), confirm_id: prompt.confirmId },
            { onSuccess: () => recordAnsweredPrompt(sessionId, prompt, choice === 'deny' ? 'deny' : 'allow') },
        );
    };
    // The backend already denied it; nothing to send.
    const onExpired = () => {
        markPromptResolved(sessionId, prompt.id, { state: 'expired' });
        updateTurn(sessionId, (turn) => permissionAnswered(turn, prompt.confirmId));
    };
    const failed = confirm.isError && confirm.variables?.confirm_id === prompt.confirmId;
    const pcOnly = failed && !!confirm.variables?.everywhere && isPcRefusal(confirm.error);

    return {
        prompt,
        repeats: repeatedAllowCount([...history], prompt),
        busy: confirm.isPending,
        error: failed && !pcOnly ? describeHttpFailure(confirm.error, t).text : null,
        errorDetail: failed && !pcOnly ? (describeHttpFailure(confirm.error, t).detail ?? null) : null,
        errorPcOnly: pcOnly,
        everywhere,
        ...(offerEverywhere ? { onEverywhere: setSaved } : {}),
        windowsPc,
        onAnswer,
        onExpired,
    };
}
