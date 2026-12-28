// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useRef, useState } from 'react';
import { MarkedText } from './MarkedText';

/** The nearest ancestor that lays out lines, whose width a unit's line can use. */
function lineBox(el: HTMLElement): HTMLElement {
    let box = el.parentElement;
    while (box && box.parentElement && getComputedStyle(box).display.startsWith('inline')) box = box.parentElement;
    return box ?? el;
}

/** True when the unit (with the punctuation held beside it) is wider than one line of its block, measured on a nowrap clone. */
export function widerThanLine(unit: HTMLElement): boolean {
    // A clamped or no-wrap label keeps its name atomic: flowing would fill its first line up to the icon beside it.
    for (let el: HTMLElement | null = unit.parentElement; el; el = el.parentElement) {
        const { webkitLineClamp, whiteSpace } = getComputedStyle(el) as CSSStyleDeclaration & { webkitLineClamp?: string };
        if ((webkitLineClamp && webkitLineClamp !== 'none') || /^(nowrap|pre)$/.test(whiteSpace)) return false;
        if (el === lineBox(unit)) break;
    }
    const held = unit.closest<HTMLElement>('.id-held');
    const subject = held ?? unit;
    const box = lineBox(subject);
    const style = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (!(room > 0)) return false;
    const clone = subject.cloneNode(true) as HTMLElement;
    for (const el of [clone, ...clone.querySelectorAll<HTMLElement>('.id-unit')]) el.classList.remove('id-flow');
    clone.style.cssText = 'position: absolute; visibility: hidden; display: inline-block; white-space: nowrap; max-width: none;';
    subject.parentElement!.append(clone);
    const wide = clone.getBoundingClientRect().width > room + 0.5;
    clone.remove();
    return wide;
}

/** A file name's last ".ext" (not a version like "Qwen3.6", which has no letter after the dot). */
const FILE_NAME = /^(.*[^.\s])(\.[A-Za-z0-9]{1,5})$/;

function IdUnit({ id }: { id: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    const [flow, setFlow] = useState(false);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const measure = () => setFlow(widerThanLine(el));
        measure();
        // A web font arriving changes the name's width but not its line's, so the observer below never sees it.
        const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
        fonts?.addEventListener('loadingdone', measure);
        const watch = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
        watch?.observe(lineBox(el));
        return () => {
            fonts?.removeEventListener('loadingdone', measure);
            watch?.disconnect();
        };
    }, [id]);
    const [, stem, ext] = FILE_NAME.exec(id) ?? [];
    return <span ref={ref} className={flow ? 'id-unit id-flow' : 'id-unit'} dir="ltr">{ext && /[A-Za-z]/.test(ext) ? <>{stem}<span className="id-ext">{ext}</span></> : id}</span>;
}

const idUnit = (id: string) => <IdUnit id={id} />;

/** Running text whose `markLtr(id)` params each become one unit: wrapped whole to the next line, flowing inline only when wider than the line, the punctuation after it always beside it. */
export function IdRuns({ text }: { text: string }) {
    return <MarkedText text={text} piece={idUnit} hold />;
}
