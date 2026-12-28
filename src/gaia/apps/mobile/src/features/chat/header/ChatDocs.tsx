// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { DocsBar, type DocsFit } from './DocsBar';
import { HeaderError } from './HeaderError';

/** The documents bar for a screen that draws it apart from the header, with its own failure above it. */
export function ChatDocs({ sessionId, onManage, ...fit }: { sessionId: string; onManage?: () => void } & DocsFit) {
    const [error, setError] = useState<{ text: string; detail?: string } | null>(null);
    return (
        <>
            {error ? <HeaderError error={error} onDismiss={() => setError(null)} /> : null}
            <DocsBar sessionId={sessionId} onFailed={setError} onManage={onManage} {...fit} />
        </>
    );
}
