// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ReactNode } from 'react';
import { Presence } from './Presence';

export interface SwapProps {
    /** Whatever identifies the content (a status, a loaded flag); when it changes the old content fades out as the new fades in. */
    keyed: string | number | boolean;
    className?: string;
    children?: ReactNode;
}

const hasContent = (children: ReactNode) => children !== null && children !== undefined && children !== false && children !== '';

/** Cross-fades between contents, e.g. a skeleton turning into the loaded content or one status line replacing another. */
export function Swap({ keyed, className, children }: SwapProps) {
    const current = String(keyed);
    const first = useRef(current);
    const [prev, setPrev] = useState(current);
    const [leaving, setLeaving] = useState<string[]>([]);
    // What the current key last showed: an empty one has nothing to fade out.
    const [shown, setShown] = useState(hasContent(children));
    if (prev !== current) {
        setPrev(current);
        setShown(hasContent(children));
        if (shown) setLeaving((l) => [...l.filter((k) => k !== current), prev]);
    } else if (shown !== hasContent(children)) {
        setShown(hasContent(children));
    }
    const keys = [...leaving.filter((k) => k !== current), current];
    return (
        <div className={`swap${className ? ` ${className}` : ''}`}>
            {keys.map((k) => (
                <Presence
                    key={k}
                    show={k === current}
                    appear={k !== first.current}
                    onExited={() => setLeaving((l) => l.filter((x) => x !== k))}
                >
                    {k === current ? children : null}
                </Presence>
            ))}
        </div>
    );
}
