// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useState } from 'react';
import { Presence } from './motion';

/** One required field: the DOM id to focus, whether it is empty, and what to say when it is. */
export interface NeedRule {
    id: string;
    missing: boolean;
    message: string;
}

export interface FormNeeds {
    /** Tap-time check: marks every empty field, focuses the first, and returns true when nothing is missing. */
    check: (rules: readonly NeedRule[]) => boolean;
    /** The line to show under a field: set by the last failed check, gone once the field has input. */
    line: (id: string, missing: boolean) => string | null;
}

/** The "this is what is missing" state for a form whose button stays enabled. */
export function useFormNeeds(): FormNeeds {
    const [flagged, setFlagged] = useState<Readonly<Record<string, string>>>({});
    const check = useCallback((rules: readonly NeedRule[]) => {
        const empty = rules.filter((r) => r.missing);
        setFlagged(Object.fromEntries(empty.map((r) => [r.id, r.message])));
        if (empty.length === 0) return true;
        document.getElementById(empty[0].id)?.focus();
        return false;
    }, []);
    const line = useCallback((id: string, missing: boolean) => (missing ? flagged[id] ?? null : null), [flagged]);
    return { check, line };
}

/** The line under the field, fading in and out. `id` is the field's id; the line is `${id}-need`. */
export function NeedLine({ id, message, className = 'settings-error' }: { id: string; message: string | null; className?: string }) {
    return (
        <Presence show={!!message} kind="height">
            {message ? <p id={`${id}-need`} className={className} role="alert">{message}</p> : null}
        </Presence>
    );
}

/** Props for the field a line sits under. */
export function needProps(id: string, message: string | null) {
    return { 'aria-invalid': message ? true : undefined, 'aria-describedby': message ? `${id}-need` : undefined } as const;
}
