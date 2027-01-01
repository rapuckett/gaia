// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type PointerEvent } from 'react';
import { durationMs, prefersReducedMotion } from '../utils/motion';
import { ArrowUpRight, ChefHat, Code, FileText, History, ListChecks, Mail, Receipt, ScrollText, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import './StartCards.css';
import { StarterPrint } from './StarterPrint';
import { cardPrompt, cardText } from './startCardText';
import { useT } from '../i18n/useT';
import type { MessageKey } from '../i18n/registry';
import type { StartCard } from '../types';
import { TRY_EXAMPLE_KEYS, pickStarters } from './tryChips.core';
import { stripSoftHyphens } from '../utils/softHyphen';

export { CARDS_SHOWN, STARTERS_SHOWN } from './tryChips.core';

interface TryExample {
    icon: LucideIcon;
    label: MessageKey;
    prompt: MessageKey;
}

const EXAMPLE_ICONS: readonly LucideIcon[] = [ChefHat, ListChecks, Receipt];

export const TRY_EXAMPLES: readonly TryExample[] = TRY_EXAMPLE_KEYS.map((keys, i) => ({ icon: EXAMPLE_ICONS[i], ...keys }));

const CARD_ICONS: Record<string, LucideIcon> = {
    'document-brief': FileText,
    'inbox-triage': Mail,
    'research-report': Search,
    coding: Code,
    summarize: ScrollText,
    'check-in': History,
};

interface TryChipsProps {
    /** Tasks for what this PC is set up to do (`/api/onboarding/start`). */
    cards?: StartCard[];
    /** Every pick fills the box to edit or send; none sends by itself. */
    onPick: (prompt: string) => void;
    disabled?: boolean;
    /** The tasks haven't arrived yet: hold the row's space, unseen, so the screen doesn't jump when they do. */
    pending?: boolean;
}

/** Move one starter into the gap, preserving the order of its neighbors. */
export function moveStarter<T>(items: readonly T[], from: number, to: number): T[] {
    const next = items.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
}

interface Drag {
    id: number;
    start: number;
    step: number;
    from: number;
    to: number;
    moved: boolean;
}

export function TryChips({ cards = [], onPick, disabled, pending = false }: TryChipsProps) {
    const t = useT();
    const [order, setOrder] = useState([0, 1, 2]);
    const drag = useRef<Drag | null>(null);
    const suppressClick = useRef(false);
    const { tasks, examples } = pickStarters(cards);
    const starters = [
        ...tasks.map((card) => {
            const { title, note } = cardText(card, t);
            const prompt = cardPrompt(card, t);
            const preview = card.needs_input ? `${prompt.trimEnd()}…` : prompt;
            return { topic: card.skill, title, prompt, preview, tooltip: `${note}\n${preview}`, Icon: CARD_ICONS[card.skill] ?? ArrowUpRight };
        }),
        ...examples.map((keys) => {
            const example = TRY_EXAMPLES.find((e) => e.label === keys.label)!;
            const prompt = t.bare(example.prompt);
            return { topic: example.label, title: t(example.label), prompt, preview: prompt, tooltip: prompt, Icon: example.icon };
        }),
    ];

    function start(e: PointerEvent<HTMLButtonElement>, from: number) {
        suppressClick.current = false;
        if (disabled || e.button !== 0 || !e.isPrimary || drag.current) return;
        const button = e.currentTarget;
        const row = button.parentElement!;
        const step = (row.children[1] as HTMLElement).offsetLeft - (row.children[0] as HTMLElement).offsetLeft;
        if (!step || row.clientWidth < 480) return;
        button.setPointerCapture(e.pointerId);
        button.style.setProperty('--grip', String(e.nativeEvent.offsetX / button.offsetWidth - .5));
        drag.current = { id: e.pointerId, start: e.clientX, step, from, to: from, moved: false };
    }

    function move(e: PointerEvent<HTMLButtonElement>) {
        const held = drag.current;
        if (!held || held.id !== e.pointerId) return;
        const dx = e.clientX - held.start;
        if (!held.moved && Math.abs(dx) < 5) return;
        held.moved = true;
        const button = e.currentTarget;
        const pos = held.from + dx / held.step;
        const bounded = Math.max(0, Math.min(order.length - 1, pos));
        const over = (pos - bounded) * held.step;
        const x = (bounded - held.from) * held.step + 24 * Math.tanh(over / 24);
        button.classList.add('is-held');
        button.style.translate = `${x}px -8px`;
        if (held.to === Math.round(bounded)) return;
        held.to = Math.round(bounded);
        const preview = moveStarter(order, held.from, held.to);
        Array.from(button.parentElement!.children).forEach((node, index) => {
            if (node !== button) (node as HTMLElement).style.translate = `${(preview.indexOf(order[index]) - index) * held.step}px`;
        });
    }

    function release(e: PointerEvent<HTMLButtonElement>, cancelled = false) {
        const held = drag.current;
        if (!held || held.id !== e.pointerId) return;
        drag.current = null;
        if (!held.moved) return;
        suppressClick.current = true;
        const button = e.currentTarget;
        const remaining = parseFloat(button.style.translate) - (cancelled ? 0 : (held.to - held.from) * held.step);
        button.classList.remove('is-held');
        for (const node of Array.from(button.parentElement!.children)) {
            const item = node as HTMLElement;
            // The DOM takes over the preview order at release, including tab order.
            if (!cancelled) item.style.transition = 'none';
            item.style.translate = '';
        }
        if (!cancelled) setOrder(moveStarter(order, held.from, held.to));
        const row = button.parentElement!;
        requestAnimationFrame(() => {
            for (const node of Array.from(row.children)) (node as HTMLElement).style.transition = '';
        });
        if (!cancelled && !prefersReducedMotion() && button.animate) {
            button.animate([{ translate: `${remaining}px -8px` }, { translate: '0 0' }],
                { duration: durationMs('--duration'), easing: getComputedStyle(button).getPropertyValue('--ease-spring').trim() });
        }
    }

    return (
        <div className={`try-chips${pending ? ' is-pending' : ''}`} role="group"
            aria-label={t('newChat.cardsLabel')} aria-hidden={pending || undefined} inert={pending || undefined}>
            {order.map((id, index) => {
                const { Icon, title, prompt, preview, tooltip, topic } = starters[id];
                return (
                    <button
                        key={id}
                        type="button"
                        className="try-chip"
                        data-scene={id}
                        title={tooltip}
                        aria-label={`${title}: ${preview}`}
                        aria-disabled={disabled || undefined}
                        onPointerDown={(e) => start(e, index)}
                        onPointerMove={move}
                        onPointerUp={(e) => release(e)}
                        onLostPointerCapture={(e) => release(e, true)}
                        onPointerCancel={(e) => release(e, true)}
                        onKeyDown={(e) => {
                            if (!e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
                            e.preventDefault();
                            const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
                            const to = index + ((e.key === 'ArrowRight') !== rtl ? 1 : -1);
                            if (to >= 0 && to < order.length) setOrder(moveStarter(order, index, to));
                        }}
                        onClick={(e) => {
                            if ((!suppressClick.current || !e.detail) && !disabled) onPick(stripSoftHyphens(prompt));
                            suppressClick.current = false;
                        }}
                    >
                        <span className="try-print" aria-hidden="true" data-preview={preview}>
                            <StarterPrint topic={topic} />
                        </span>
                        <Icon size={14} aria-hidden="true" />
                        <span><bdi>{title}</bdi></span>
                    </button>
                );
            })}
        </div>
    );
}
