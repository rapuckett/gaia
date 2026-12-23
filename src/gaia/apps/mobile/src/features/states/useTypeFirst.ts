// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useT } from '@/i18n/useT';

/** A line for a field whose Return key was pressed while it was empty; `flag()` shows it and typing clears it. */
export function useTypeFirst(value: string, message?: string): { error: string | undefined; tone: 'warning'; flag: () => void } {
    const t = useT();
    const [flaggedAt, setFlaggedAt] = useState<string | null>(null);
    // Flagged while empty; any text ends it, and clearing the field again doesn't bring it back.
    if (flaggedAt !== null && value !== flaggedAt) setFlaggedAt(null);
    return { error: flaggedAt !== null && !value.trim() ? (message ?? t('mobileApp.field.typeFirst')) : undefined, tone: 'warning', flag: () => setFlaggedAt(value) };
}
