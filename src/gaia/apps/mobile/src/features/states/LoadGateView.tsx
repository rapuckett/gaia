// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';

import { GaiaNetworkError } from '@/api/errors';
import type { LoadGate } from '@/data/loadGate';
import { NeedsPc } from '@/features/pairing/NeedsPc';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { usePcReach, useWaitsForPc } from '@/state/pcReach';
import { ErrorState, Swap } from '@/ui';

import { WaitsForPc } from './WaitsForPc';

/**
 * One screen for each way a list's first read can end that isn't the list: no PC (the pair prompt), still
 * loading (the skeleton), the PC out of reach (one calm line), and failed or unanswered (the reason and Try again). `children` is the loaded view.
 */
export function LoadGateView({
    gate,
    skeleton,
    failedTitle,
    describe,
    children,
}: {
    gate: LoadGate;
    skeleton: ReactNode;
    /** A screen-specific headline for the failed screen; the reason then goes under it. */
    failedTitle?: string;
    /** The screen's own wording for a failure; the default is the app's. */
    describe?: (error: unknown) => { text: string; detail?: string };
    children?: ReactNode;
}) {
    const t = useT();
    const reach = usePcReach();
    const pcAway = useWaitsForPc();
    if (gate.phase === 'ready' && !children) return null;
    // A read that failed because the PC isn't there is not the list's failure, and it is asked again once the PC is back.
    const waiting = (pcAway || reach === 'unknown') && (gate.phase === 'loading' || gate.phase === 'failed') ? (pcAway ? 'unreachable' : 'unknown') : null;
    let body: ReactNode;
    if (gate.phase === 'ready') body = children;
    else if (gate.phase === 'noPc') body = <NeedsPc />;
    else if (waiting === 'unreachable') body = <WaitsForPc />;
    else if (gate.phase === 'failed' && !waiting) {
        const failure = describe ? describe(gate.error) : describeHttpFailure(gate.error, t);
        if (!failedTitle && !describe && gate.error instanceof GaiaNetworkError) {
            body = <ErrorState title={t('mobileApp.error.networkTitle')} message={t('mobileApp.error.networkBody')} onRetry={gate.retry} />;
        } else if (failedTitle) {
            body = <ErrorState title={failedTitle} message={failure.text} detail={failure.detail} onRetry={gate.retry} />;
        } else {
            body = <ErrorState title={failure.text} detail={failure.detail} onRetry={gate.retry} />;
        }
    } else body = skeleton;
    return <Swap keyed={waiting ?? gate.phase}>{body}</Swap>;
}
