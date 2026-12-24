// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, type ReactNode } from 'react';

import { Presence } from '../motion/Presence';

const TagContext = createContext<ReactNode>(null);

/** Puts one tag at the start of every header below it: each screen's, sheet's and full-screen view's. `null` shows none. */
export function HeaderTagProvider({ tag, children }: { tag: ReactNode; children?: ReactNode }) {
    return <TagContext.Provider value={tag}>{children}</TagContext.Provider>;
}

export function useHeaderTag(): ReactNode {
    return useContext(TagContext);
}

/** The app's tag, where a header draws it, fading in with it. It keeps its width, so a title beside it is cut first. */
export function HeaderTag() {
    const tag = useHeaderTag();
    return (
        <Presence show={!!tag} style={{ flexShrink: 0 }}>
            {tag}
        </Presence>
    );
}
