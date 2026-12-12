// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { catalogOf, isEmbedding } from '@webui/components/setup/selection';
import type { SetupCatalogEntry, SetupPlan, SetupRunStatus } from '@webui/types';

/** The memory model a cloud setup may leave out, and with it the llama.cpp backend; one already here is no choice. */
export function localSearchModels(plan: SetupPlan | null | undefined): SetupCatalogEntry[] {
    return catalogOf(plan ?? null).filter((e) => isEmbedding(e) && (e.planned || e.skipped) && !e.downloaded);
}

/** Every memory model was left out and none is on the PC, so memory and document search stay off. */
export function localTurnedOff(plan: SetupPlan | null | undefined): boolean {
    const models = catalogOf(plan ?? null).filter(isEmbedding);
    return models.length > 0 && models.every((e) => e.skipped && !e.downloaded);
}

/** What the memory model and the backend it needs would download, or null when a size is unknown. */
export function localSearchSize(plan: SetupPlan | null | undefined, models: SetupCatalogEntry[]): number | null {
    const backend = plan?.components?.find((c) => c.id === 'backend' && c.installed !== true);
    if (models.some((e) => e.size_gb == null) || (backend && backend.size_gb == null)) return null;
    return models.reduce((sum, e) => sum + (e.size_gb ?? 0), backend?.size_gb ?? 0);
}

/**
 * webui's `localLeft`: a cloud run that stopped only on the backend or the memory model, which hold back memory and
 * document search, not chat. The memory models "Finish without it" leaves out; empty when that isn't the case.
 */
export function localLeft(run: SetupRunStatus | null | undefined, plan: SetupPlan | null | undefined, active: boolean): string[] {
    if (!run?.skip_chat_model || run.state !== 'failed' || active || run.problem) return [];
    const catalog = catalogOf(plan ?? null);
    const isLocal = (id: string) => catalog.some((e) => e.id === id && isEmbedding(e));
    const components = Object.entries(run.components ?? {});
    const localFailed = run.components?.backend === 'failed' || (run.models ?? []).some((m) => m.state === 'failed' && isLocal(m.id));
    if (!localFailed || components.some(([id, state]) => id !== 'backend' && state === 'failed')) return [];
    return catalog.filter((e) => isEmbedding(e) && e.planned).map((e) => e.id);
}

/** A cloud setup with memory and search turned off downloads no backend, so the contents leave it out. */
export function contentsPlan(plan: SetupPlan, cloud: boolean): SetupPlan {
    return cloud && localTurnedOff(plan) ? { ...plan, components: plan.components?.filter((c) => c.id !== 'backend') } : plan;
}
