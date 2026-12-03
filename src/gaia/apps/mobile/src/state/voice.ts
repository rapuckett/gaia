// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { VOICE_IDLE, type VoiceState as WebVoiceState } from '@webui/stores/voiceStore';
import type { VoiceFailure } from '@webui/voice/protocol';

import type { VoiceStatus } from '@/api/client.types';

export type { VoiceCaption, VoiceLogKind, VoiceLogRow, VoicePhase } from '@webui/stores/voiceStore';

/** Why voice mode is paused; every cause but `user` leaves the phone's mic and audio already stopped. */
export type VoicePausedBy = 'user' | 'background' | 'interruption' | 'route' | 'standby';

/** `denied` can still be asked; `blocked` only the system settings can change. */
export type MicPermission = 'undetermined' | 'granted' | 'denied' | 'blocked';

/** The web's failures, plus the phone's own: voice works only over a paired, pinned connection. */
export type PhoneVoiceFailure = VoiceFailure | { code: 'needs_paired_pc'; detail?: string };

/** What the voice screen shows: the web's state, less its phone notice (the mic explainer replaces it), plus the phone's own. */
export interface VoiceState extends Omit<WebVoiceState, 'phoneNotice' | 'status' | 'error'> {
    status: VoiceStatus | null;
    error: PhoneVoiceFailure | null;
    pausedBy: VoicePausedBy | null;
    micPermission: MicPermission;
}

export interface VoiceActions {
    /** A session opens: everything resets to warming, keeping what the phone knows about the mic. */
    begin(sessionId: string, init?: Partial<Pick<VoiceState, 'status' | 'pushToTalk' | 'captions' | 'muted'>>): void;
    /** Mic and audio are off until `resume`; the screen keeps the last words and answer. */
    pause(by: VoicePausedBy): void;
    resume(): void;
    setMicPermission(permission: MicPermission): void;
    /** Back to idle, closed; the mic permission stays. */
    reset(): void;
}

const { phoneNotice: _dropped, ...WEB_IDLE } = VOICE_IDLE;

export const VOICE_START: VoiceState = { ...WEB_IDLE, status: null, pausedBy: null, micPermission: 'undetermined' };

export const useVoiceStore = create<VoiceState & VoiceActions>((set) => ({
    ...VOICE_START,
    begin: (sessionId, init = {}) =>
        set((s) => ({ ...VOICE_START, micPermission: s.micPermission, open: true, sessionId, ...init })),
    pause: (by) => set({ phase: 'paused', pausedBy: by, holding: false, heardPartial: false }),
    resume: () => set({ phase: 'warming', pausedBy: null }),
    setMicPermission: (micPermission) => set({ micPermission }),
    reset: () => set((s) => ({ ...VOICE_START, micPermission: s.micPermission })),
}));
