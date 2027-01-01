// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { AGENT_WHY, agentInstalled } from '@webui/components/setup/agentPrograms';
import { isolate, ref, type MessageKey, type Param, type Params, type Say } from '@webui/i18n/registry';

import type { AgentProgram } from '@/api/client.types';
import { GaiaApiError, GaiaError } from '@/api/errors';
import { serverText, type Translate } from '@/i18n/useT';

/** A sentence the person reads, and the PC's own text for the muted line under it. */
export interface AgentLine {
    text: string;
    detail?: string;
    /** Secondary text for a line that explains rather than reports a failure; red when unset. */
    tone?: 'secondary';
}

/**
 * An agent's name as the person knows it: "Fast and light", "Full-featured"; any other id as is. Where the PC has no second agent
 * (`choice` false) it is "the GAIA agent", with its article for the start of a sentence or as the subject within one.
 */
export function agentName(id: string, choice = true, place: 'start' | 'within' = 'start'): Param {
    if (!choice) return ref(place === 'start' ? 'mobileApp.agent.nameStart' : 'mobileApp.agent.nameWithin');
    if (id === 'gaiacpp') return ref('setup.agent.gaiacpp');
    if (id === 'gaiapy') return ref('setup.agent.gaiapy');
    return id;
}

const SAVE_ERRORS: Record<string, MessageKey> = {
    agent_switch_chat_busy: 'setup.agent.error.chatBusy',
    agent_switch_setup_busy: 'setup.agent.error.setupBusy',
    agent_switch_terminal_busy: 'setup.agent.error.terminalBusy',
    gaiacpp_not_installed: 'setup.agent.error.notInstalled',
};

const REFUSALS: Record<string, MessageKey> = {
    gaiacpp_update_chat_busy: 'setup.agent.refused.updateChatBusy',
    gaiacpp_update_setup_busy: 'setup.agent.refused.updateSetupBusy',
    gaiacpp_already_installed: 'setup.agent.refused.alreadyInstalled',
};

// "updating {name}" takes another case in German, so the one agent has whole sentences.
const ONE_AGENT_REFUSALS: Record<string, MessageKey> = {
    ...REFUSALS,
    gaiacpp_update_chat_busy: 'mobileApp.agent.refused.updateChatBusy',
    gaiacpp_update_setup_busy: 'mobileApp.agent.refused.updateSetupBusy',
};

/** The code the PC gave a refusal, from its error body. */
function reasonCode(err: unknown): string | null {
    const reason = err instanceof GaiaApiError ? err.body?.reason : null;
    return typeof reason === 'string' ? reason : null;
}

/** A chat with a turn in flight, which an agent switch would cut off. */
export interface BusyChat {
    id: string;
    title: string;
    /** Paused on an approval or a question only the person can answer. */
    waiting: boolean;
}

/** The chats a refused switch names; none when the PC named none. */
export function busyChats(err: unknown): BusyChat[] {
    const chats = reasonCode(err) === 'agent_switch_chat_busy' && err instanceof GaiaApiError ? err.body?.chats : null;
    if (!Array.isArray(chats)) return [];
    return chats.flatMap((c: Record<string, unknown>) => (
        typeof c?.id === 'string' ? [{ id: c.id, title: typeof c.title === 'string' ? c.title : '', waiting: c.waiting === true }] : []
    ));
}

/** The catalog key for a refused download or update, when the PC gave a code for it. */
export function downloadRefusal(err: unknown, choice = true): MessageKey | undefined {
    const code = reasonCode(err);
    return code ? (choice ? REFUSALS : ONE_AGENT_REFUSALS)[code] : undefined;
}

/** Our own words for a failure, for an `{error}` slot; the PC's text never goes inside the sentence. */
export function reasonFreeWith(err: unknown, say: Say): string {
    const code = reasonCode(err);
    const key = code ? SAVE_ERRORS[code] : undefined;
    if (key) {
        const chats = busyChats(err);
        if (chats.length > 0 && chats.every((c) => c.waiting)) {
            return say(chats.length === 1 ? 'setup.agent.error.chatWaiting.one' : 'setup.agent.error.chatWaiting.other', { n: chats.length });
        }
        return say(key, { name: say('setup.agent.gaiacpp') });
    }
    if (code === 'agent_stop_failed' && err instanceof GaiaApiError && typeof err.body?.agent === 'string' && typeof err.body?.error === 'string') {
        return say('setup.agent.error.stopFailed', { agent: err.body.agent, error: err.body.error });
    }
    if (err instanceof GaiaApiError && err.messageKey === 'mobileApp.error.auth') return say('mobileApp.error.authNoDetail');
    if (err instanceof GaiaError) return say(err.messageKey, err.params);
    return say('msg.error');
}

/** `key`'s sentence with our words for the failure in `{error}`, and the PC's text, if any, as the detail. */
export function failureLine(key: MessageKey, err: unknown, t: Translate, params: Params = {}): AgentLine {
    // The catalogs name the slot `{error}` in some messages and `{reason}` in others.
    const text = t.compose((say) => {
        const reason = reasonFreeWith(err, say);
        return say(key, { ...params, error: reason, reason });
    });
    return { text, detail: serverText(err) };
}

/** The name of an agent program inside a sentence, kept whole in Arabic. */
export function programName(id: string): string {
    return isolate(id, 'ltr');
}

/** Why gaiacpp can't be picked: our words for a reason the PC coded, else its own text on the detail line. */
export function blockedLine(cpp: AgentProgram, t: Translate): AgentLine {
    const code = cpp.unavailable_code;
    if (code) return { text: t.compose((say) => say('setup.agent.cantDownload', { reason: say(AGENT_WHY[code]) })) };
    return { text: t('setup.agent.notInstalledMore'), detail: cpp.unavailable_reason ?? undefined };
}

/** What Update does for a gaiacpp from another GAIA release; null when it is this release's, or can't be had. `choice` is false where the PC has no second agent. */
export function updateNote(cpp: AgentProgram | undefined, t: Translate, choice = true): string | null {
    if (!cpp?.installed || cpp.update_available !== true || !cpp.can_download) return null;
    const name: Params = choice ? { name: agentName('gaiacpp') } : {};
    return cpp.version && cpp.release_version
        ? t(choice ? 'setup.agent.outdated' : 'mobileApp.agent.outdated', { ...name, found: isolate(cpp.version, 'ltr'), expected: isolate(cpp.release_version, 'ltr') })
        : t(choice ? 'setup.agent.outdatedNoVersion' : 'mobileApp.agent.outdatedNoVersion', name);
}

/** What a gaiacpp that isn't here but can be downloaded does, in Settings (its Download button) or setup (the Download step). */
export function downloadNote(cpp: AgentProgram | undefined, inSettings: boolean, t: Translate): string | null {
    if (!cpp || agentInstalled(cpp) || !cpp.can_download) return null;
    return t(inSettings ? 'setup.agent.downloadsOnButton' : 'setup.agent.downloadsLater');
}
