// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { DocsBar, type DocsFit } from './DocsBar';
import { HeaderError } from './HeaderError';

/** The documents bar for a screen that draws it apart from the header, with its own failure above it. */
export function ChatDocs({ sessionId, onManage, onErrorHeight, ...fit }: { sessionId: string; onManage?: () => void; onErrorHeight?(height: number): void } & DocsFit) {
    const [error, setError] = useState<{ text: string; detail?: string } | null>(null);
    useEffect(() => {
        if (!error) onErrorHeight?.(0);
    }, [error, onErrorHeight]);
    return (
        <>
            {error ? (
                <View onLayout={(e) => onErrorHeight?.(e.nativeEvent.layout.height)} testID="chat-docs-error">
                    <HeaderError error={error} onDismiss={() => setError(null)} />
                </View>
            ) : null}
            <DocsBar sessionId={sessionId} onFailed={setError} onManage={onManage} {...fit} />
        </>
    );
}
