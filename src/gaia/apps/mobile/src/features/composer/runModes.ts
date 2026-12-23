// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GATEWAY_PROVIDER, runModeOfProvider } from '@webui/utils/providerText';

import type { RunModeId } from '@/api/client.types';
import type { ProviderRow } from '@/data';
import type { ChatHue } from '@/ui';
import { Building2, Cloud, Cpu, type LucideIcon } from '@/ui/icons';

/** Local, AMD LLM Gateway and Cloud, in the desktop's order. */
export const RUN_MODES: RunModeId[] = ['local', 'gateway', 'cloud'];

export const MODE_ICONS: Record<RunModeId, LucideIcon> = { local: Cpu, gateway: Building2, cloud: Cloud };

/** The place hues (Local, Gateway, Cloud), the generated `hue*` tokens; the desktop sets no place hue on its chip yet, so Design's call. */
export const PLACE_HUE: Record<RunModeId, ChatHue> = { local: 'teal', gateway: 'sky', cloud: 'violet' };

/**
 * Whether the phone's model lists show *p*, as the desktop's `shownInModelMenus` does from the PC's provider rows:
 * the gateway where its host answers (by its connection where the PC couldn't check), Fireworks always, so its key
 * can be asked for, and any other provider once connected or held off by Local only.
 */
export function shownInPhoneMenus(p: ProviderRow): boolean {
    if (p.id === GATEWAY_PROVIDER && p.network?.reachable != null) return p.network.reachable;
    return !p.remote || p.configured || p.blocked || p.id === 'fireworks';
}

/** The run mode the active model runs in, or null with no model. */
export function activeRunMode(active: { model?: string | null; provider?: string | null; remote?: boolean | null } | null | undefined): RunModeId | null {
    if (!active?.model) return null;
    return runModeOfProvider({ id: active.provider ?? '', remote: !!active.remote });
}

/** Whether a mode's row or card shows: the gateway only where its provider is listed or it is the mode in use. */
export function modeShown(mode: RunModeId, providers: readonly ProviderRow[], inUse: RunModeId | null): boolean {
    if (mode !== 'gateway') return true;
    return inUse === 'gateway' || providers.some((p) => runModeOfProvider(p) === 'gateway' && shownInPhoneMenus(p));
}
