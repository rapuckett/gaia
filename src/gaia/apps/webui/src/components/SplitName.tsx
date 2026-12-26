// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, type CSSProperties, type ElementType, type HTMLAttributes } from 'react';
import { useCutNamePull } from '../hooks/useCutNamePull';
import { splitName } from '../utils/splitName.core';

export { splitName };

/** A name cut in the middle with "…", so its extension or last segment stays in view. Latin text stays left to right. */
export function SplitName({ name, className, as: Tag = 'span', dir = 'ltr', ...rest }: HTMLAttributes<HTMLElement> & {
    name: string;
    className: string;
    as?: ElementType;
    type?: string;
}) {
    const root = useRef<HTMLElement>(null);
    useCutNamePull(root, '.split-name-head', name);
    const parts = splitName(name);
    if (!parts) return <Tag {...rest} className={className} dir={dir} data-cut="name">{name}</Tag>;
    return (
        <Tag {...rest} ref={root} className={`${className} split-name`} dir="ltr" style={{ ...rest.style, '--tail-ch': Array.from(parts.tail).length } as CSSProperties}>
            <span className="split-name-head" data-cut="name">{parts.head}</span>
            <span className="split-name-tail">{parts.tail}</span>
        </Tag>
    );
}
