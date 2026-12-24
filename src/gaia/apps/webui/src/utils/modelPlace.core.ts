// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SystemStatus } from '../types';

export type ModelPlace = 'this_pc' | 'cloud' | 'unknown';

/**
 * Where the chat model runs: on this PC only with the backend's proof. A backend
 * from before `default_model_place` says only cloud or not, which proves nothing.
 * Null when no model is named.
 */
export function defaultModelPlace(
    status: Pick<SystemStatus, 'default_model_place' | 'default_model_is_cloud' | 'default_model_name'>,
): ModelPlace | null {
    if (status.default_model_place !== undefined) return status.default_model_place;
    if (status.default_model_is_cloud) return 'cloud';
    return status.default_model_name ? 'unknown' : null;
}
