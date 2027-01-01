// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { harnessKeys, memoryKeys, modelMenuKeys, permissionsKeys, runModeKeys } from '@/data';

/** What each screen re-reads on focus: state the PC changes on its own side (Settings, Features, Run mode). */
export const COMPOSER_FOCUS_KEYS = [runModeKeys.all, modelMenuKeys.active, harnessKeys.all] as const;
/** A new chat also starts in the PC's own mode, which Settings there may have changed. */
export const NEW_CHAT_FOCUS_KEYS = [...COMPOSER_FOCUS_KEYS, permissionsKeys.overview] as const;
export const DOCUMENTS_FOCUS_KEYS = [harnessKeys.all] as const;
export const MEMORY_FOCUS_KEYS = [harnessKeys.all, memoryKeys.all] as const;
export const SETTINGS_FOCUS_KEYS = [harnessKeys.all, runModeKeys.all, modelMenuKeys.active] as const;
