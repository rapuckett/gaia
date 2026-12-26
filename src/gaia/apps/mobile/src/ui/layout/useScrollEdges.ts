// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** Whether a scroller has more above and below what it shows. */
export function useScrollEdges() {
    const at = useRef({ view: 0, content: 0, offset: 0 });
    const [more, setMore] = useState({ above: false, below: false });
    const measure = (now: Partial<typeof at.current>) => {
        const { view, content, offset } = Object.assign(at.current, now);
        const overflowing = view > 0 && content > view + 1;
        const above = overflowing && offset > 1;
        const below = overflowing && offset < content - view - 1;
        setMore((was) => (was.above === above && was.below === below ? was : { above, below }));
    };
    return { at, more, measure, scrolled: (e: NativeSyntheticEvent<NativeScrollEvent>) => measure({ offset: e.nativeEvent.contentOffset.y }) };
}
