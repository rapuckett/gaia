// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { AllPermissions, DefaultPermissionMode } from '@/api/client.types';
import { useAllPermissions } from '@/data';

// Every mode the PC's setting can name; `satisfies` fails the build when it gains one.
const START_MODES = { ask: true, auto: true, full_access: true } satisfies Record<DefaultPermissionMode, true>;

/** Whether a phone chat starts in Full access when the PC's setting says so. While false it starts in Ask, and Permissions says so. */
export const STARTS_IN_FULL_ACCESS: boolean = false;

/**
 * The PC's "New chats start in", as last read: it stays in use while the PC can't be reached, until a read ends in an error.
 * Ask before the first answer, after such an error, and for a value this app doesn't know.
 */
export function useStartMode(): DefaultPermissionMode {
    const { data, isSuccess } = useAllPermissions();
    // What the PC sent: an older or newer one may send nothing, no mode, or another.
    const mode: unknown = isSuccess ? (data as Partial<AllPermissions> | null)?.default_mode : undefined;
    if (typeof mode !== 'string' || !Object.hasOwn(START_MODES, mode)) return 'ask';
    return mode === 'full_access' && !STARTS_IN_FULL_ACCESS ? 'ask' : (mode as DefaultPermissionMode);
}
