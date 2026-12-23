// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import { Presence } from '../motion';
import { useT } from '../../i18n/useT';
import type { MessageKey } from '../../i18n/registry';
import { copyText } from '../../utils/clipboard';
import { log } from '../../utils/logger';

export type PaneFailureKind = 'generic' | 'openExternal' | 'clearData' | 'devServer' | 'signedIn' | 'dialog';

export interface PaneFailure {
    kind: PaneFailureKind | 'tabGone';
    detail: string;
    /** The address a Copy address button puts on the clipboard. */
    address?: string;
}

const KEYS: Record<PaneFailure['kind'], MessageKey> = {
    tabGone: 'browserPane.failed.tabGone',
    generic: 'browserPane.failed.generic',
    openExternal: 'browserPane.failed.openExternal',
    clearData: 'browserPane.failed.clearData',
    devServer: 'browserPane.failed.devServer',
    signedIn: 'browserPane.failed.signedIn',
    dialog: 'browserPane.failed.dialog',
};

const TAB_GONE = /no browser pane tab|may have been closed|no_such_tab/i;

export function failureOf(err: unknown, kind: PaneFailureKind = 'generic', address?: string): PaneFailure {
    const detail = err instanceof Error ? err.message : String(err);
    return { kind: kind === 'generic' && TAB_GONE.test(detail) ? 'tabGone' : kind, detail, address };
}

let current: PaneFailure | null = null;
const listeners = new Set<() => void>();
function publish(next: PaneFailure | null): void {
    current = next;
    listeners.forEach((l) => l());
}

/** The toolbar's one status line: the last failed toolbar call, replaced by the next, cleared by the next success. */
export function usePaneFailure(): PaneFailure | null {
    return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current);
}

export function clearPaneFailure(): void {
    if (current !== null) publish(null);
}

/** Run a pane call: a failure is logged and shown in the pane's status line. */
export function runPane(what: string, call: Promise<unknown>, kind: PaneFailureKind = 'generic', address?: string): void {
    call.then(
        () => clearPaneFailure(),
        (err) => {
            log.ui.error(`Browser pane: ${what} failed`, err);
            publish(failureOf(err, kind, address));
        },
    );
}

/** The sentence, a Details disclosure for the raw error, and the action that goes with it. */
export function PaneFailureText({ failure, action }: { failure: PaneFailure; action?: React.ReactNode }) {
    const t = useT();
    const copy = () => copyText(failure.address ?? '').catch((err) => log.ui.error('Browser pane: copying the address failed', err));
    return (
        <>
            <span className="bp-failure-text">{t(KEYS[failure.kind])}</span>
            {failure.kind === 'openExternal' && failure.address && (
                <button type="button" className="bp-chip" onClick={() => void copy()}>{t('browserPane.copyAddress')}</button>
            )}
            {action}
            {failure.detail && (
                <details className="settings-more bp-failure-details">
                    <summary><ChevronDown size={13} className="settings-disclosure-chevron" aria-hidden="true" /> {t('settings.errors.details')}</summary>
                    <bdi dir="ltr" className="settings-notice-raw">{failure.detail}</bdi>
                </details>
            )}
        </>
    );
}

/** The status line under the toolbar. */
export function PaneStatusLine() {
    const failure = usePaneFailure();
    return (
        <Presence show={failure !== null} kind="height">
            {failure ? <div className="bp-failure" role="alert"><PaneFailureText failure={failure} /></div> : null}
        </Presence>
    );
}

/** An inline failure under a menu's list. */
export function InlineFailure({ failure }: { failure: PaneFailure | null }) {
    return (
        <Presence show={failure !== null} kind="height">
            {failure ? <div className="bp-failure is-inline" role="alert"><PaneFailureText failure={failure} /></div> : null}
        </Presence>
    );
}
