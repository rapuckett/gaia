// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GATEWAY_PROVIDER, runModeOfProvider } from '@webui/utils/providerText';

import type { ActiveModel, RunModeId } from '@/api/client.types';
import type { ProviderRow } from '@/data';
import { placeOfActive } from '@/features/cloud-consent/guard';
import { Building2, Cloud, Cpu, type LucideIcon } from '@/ui/icons';

/** Local, AMD LLM Gateway and Cloud, in the desktop's order. */
export const RUN_MODES: RunModeId[] = ['local', 'gateway', 'cloud'];

export const MODE_ICONS: Record<RunModeId, LucideIcon> = { local: Cpu, gateway: Building2, cloud: Cloud };

/**
 * Whether the phone's model lists show *p*, as the desktop's `shownInModelMenus` does from the PC's provider rows:
 * the gateway where its host answers (by its connection where the PC couldn't check), Fireworks always, so its key
 * can be asked for, and any other provider once connected or held off by Local only.
 */
export function shownInPhoneMenus(p: ProviderRow): boolean {
    if (p.id === GATEWAY_PROVIDER && p.network?.reachable != null) return p.network.reachable;
    return !p.remote || p.configured || p.blocked || p.id === 'fireworks';
}

/** The run mode the active model runs in; null with no model, and when the PC can't say where it runs. */
export function activeRunMode(active: ActiveModel | null | undefined): RunModeId | null {
    if (!active?.model) return null;
    // A lost model is in a mode only where the PC still says it was a cloud one.
    if (active.lost && active.place !== 'cloud') return null;
    const place = placeOfActive(active);
    if (place.where === 'unknown') return null;
    if (place.where === 'local') return 'local';
    return runModeOfProvider({ id: active.provider === GATEWAY_PROVIDER ? GATEWAY_PROVIDER : (place.provider ?? ''), remote: true });
}

/** Whether a mode's row or card shows: the gateway only where its provider is listed or it is the mode in use. */
export function modeShown(mode: RunModeId, providers: readonly ProviderRow[], inUse: RunModeId | null): boolean {
    if (mode !== 'gateway') return true;
    return inUse === 'gateway' || providers.some((p) => runModeOfProvider(p) === 'gateway' && shownInPhoneMenus(p));
}
