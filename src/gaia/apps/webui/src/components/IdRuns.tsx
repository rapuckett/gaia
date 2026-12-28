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

function IdUnit({ id }: { id: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    const [flow, setFlow] = useState(false);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const measure = () => setFlow(widerThanLine(el));
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const watch = new ResizeObserver(measure);
        watch.observe(lineBox(el));
        return () => watch.disconnect();
    }, [id]);
    return <span ref={ref} className={flow ? 'id-unit id-flow' : 'id-unit'} dir="ltr">{id}</span>;
}

const idUnit = (id: string) => <IdUnit id={id} />;

/** Running text whose `markLtr(id)` params each become one unit: wrapped whole to the next line, flowing inline only when wider than the line, the punctuation after it always beside it. */
export function IdRuns({ text }: { text: string }) {
    return <MarkedText text={text} piece={idUnit} hold />;
}
