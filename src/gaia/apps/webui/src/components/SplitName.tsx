// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, type ElementType, type HTMLAttributes } from 'react';
import { useCutNamePull } from '../hooks/useCutNamePull';

const SHORT_NAME = 24;

/** Where a name splits so its last part (extension, or last folder or file of a path) never gets cut. */
export function splitName(name: string): { head: string; tail: string } | null {
    // Code points, so an emoji at the cut isn't split into two broken halves.
    const chars = Array.from(name);
    let tail: number;
    const sep = Math.max(name.lastIndexOf('/', name.length - 2), name.lastIndexOf('\\', name.length - 2));
    if (sep > 0) {
        // A path keeps its last segment, with the separator before it.
        tail = Math.min(Array.from(name.slice(sep)).length, 24);
    } else {
        const ext = Array.from(/\.[^.\s]{1,10}$/.exec(name)?.[0] ?? '').length;
        tail = Math.max(ext + 4, 8);
    }
    // A short name ends in "…" like any other; only a long one is worth a tail.
    if (chars.length <= SHORT_NAME) return null;
    return { head: chars.slice(0, -tail).join(''), tail: chars.slice(-tail).join('') };
}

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
        <Tag {...rest} ref={root} className={`${className} split-name`} dir="ltr">
            <span className="split-name-head" data-cut="name">{parts.head}</span>
            <span className="split-name-tail">{parts.tail}</span>
        </Tag>
    );
}
