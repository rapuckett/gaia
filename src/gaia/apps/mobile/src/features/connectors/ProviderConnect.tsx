// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import type { ConnectorRow, ConnectorSignInTarget } from '@/api/client.types';
import { useDeviceSignIn } from '@/data';
import { DemoConnect } from '@/features/demo/DemoConnect';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useAnnounce } from '@/platform/useAnnounce';
import { useInDemo } from '@/state/demo';
import { Button, Notice, Stack } from '@/ui';
import { ExternalLink } from '@/ui/icons';

import { BrowserSignInWaiting, browserSignInNotice } from './BrowserSignInBlock';
import { useBrowserSignIn, useBrowserSignInAvailable } from './browserSignIn';
import { GOOGLE_CONNECTOR_ID } from './connectorList';
import { DeviceCodeBlock, signInEndedNotice } from './DeviceCodeSignIn';
import { useNeedsPc } from '@/features/states/useNeedsPc';

export interface ProviderConnectProps {
    connectorId: string;
    /** The connector as the PC lists it; without it, or without `supports_device_code`, sign-in is the browser's (Google on a paired phone) or the PC's. */
    row?: ConnectorRow;
    label: string;
    /** The label once a sign-in started here stopped without connecting. */
    againLabel?: string;
    /** What the sign-in asks for; everything the connector offers when unset. */
    scopes?: string[];
    /** Takes over saying why a sign-in stopped; without it the button says so itself. */
    onEnded?(why: 'cancelled' | 'failed'): void;
    onStarted?(): void;
    /** The person ended the sign-in with GAIA's own Cancel. */
    onCancelled?(): void;
    /** Which account a browser sign-in is for: another one, or a stored one again. A sign-in with a code takes none and adds the account that signs in. */
    target?: ConnectorSignInTarget;
    /** What a screen reader says instead of the label, e.g. naming the account being reconnected. */
    accessibilityLabel?: string;
    /** Replaces `connect-<id>`, for a connector that shows several of these. */
    testID?: string;
    /** A second button beside one for the same connector: it shares that sign-in, so the first one shows its wait and failure. */
    secondary?: boolean;
    /** The button's single-line height, to sit in a row of small buttons; without it the label may wrap on tall padding. */
    compact?: boolean;
}

/** One provider's Connect button: a sign-in with a code where the PC offers one, Google's in this phone's browser, else the PC-only note. */
export function ProviderConnect(props: ProviderConnectProps) {
    const browserAvailable = useBrowserSignInAvailable();
    const demo = useInDemo();
    if (demo) return <DemoConnect name={props.row?.display_name ?? props.connectorId} label={props.label} accessibilityLabel={props.accessibilityLabel} testID={props.testID ?? `connect-${props.connectorId}`} />;
    if (props.row?.supports_device_code) return <CodeConnect {...props} row={props.row} />;
    if (props.row && props.connectorId === GOOGLE_CONNECTOR_ID && browserAvailable) return <BrowserConnect {...props} row={props.row} />;
    return <PcOnlyConnect {...props} />;
}

function PcOnlyConnect({ connectorId, label, accessibilityLabel, testID, compact }: ProviderConnectProps) {
    const pc = useNeedsPc();
    const t = useT();
    const [shown, setShown] = useState(false);
    return (
        <Stack gap="sm">
            <Stack align="start">
                <Button locked={pc} size="sm" variant="secondary" icon={ExternalLink} wrap={!compact} label={label} accessibilityLabel={accessibilityLabel} onPress={() => setShown(true)} testID={testID ?? `connect-${connectorId}`} />
            </Stack>
            {shown ? <Notice tone="info" role="status" message={t('mobileApp.connectCard.onPc')} /> : null}
        </Stack>
    );
}

function CodeConnect({ connectorId, row, label, againLabel, scopes, onEnded, onStarted, onCancelled, target, accessibilityLabel, testID, compact }: ProviderConnectProps & { row: ConnectorRow }) {
    const pc = useNeedsPc();
    const t = useT();
    const { signIn, startFor, cancel } = useDeviceSignIn(row, scopes);
    const [tried, setTried] = useState(false);
    const why = signIn.state === 'expired' ? 'failed' : signIn.state === 'ended' ? signIn.why : null;
    useEffect(() => {
        if (why) onEnded?.(why);
    }, [why, onEnded]);

    if (signIn.state === 'waiting') return <DeviceCodeBlock code={signIn.code} onCancel={() => { cancel(); onCancelled?.(); }} />;
    return (
        <Stack gap="sm">
            <Stack align="start">
                <Button locked={pc}
                    size="sm"
                    variant="secondary"
                    icon={ExternalLink}
                    wrap={!compact}
                    label={tried && againLabel ? againLabel : label}
                    accessibilityLabel={accessibilityLabel}
                    busy={signIn.state === 'starting'}
                    onPress={() => {
                        setTried(true);
                        onStarted?.();
                        startFor(target);
                    }}
                    testID={testID ?? `connect-${connectorId}`}
                />
            </Stack>
            {signIn.state === 'failed' ? <Notice tone="danger" message={describeHttpFailure(signIn.error, t).text} detail={describeHttpFailure(signIn.error, t).detail} /> : null}
            {signIn.state === 'ended' && (signIn.error || !onEnded) ? <Notice tone="danger" {...signInEndedNotice(signIn, t)} /> : null}
            {signIn.state === 'expired' && !onEnded ? <Notice tone="danger" message={t('connectCard.failed')} /> : null}
        </Stack>
    );
}

function BrowserConnect({ connectorId, row, label, againLabel, scopes, onEnded, onStarted, onCancelled, target, accessibilityLabel, testID, secondary, compact }: ProviderConnectProps & { row: ConnectorRow }) {
    const pc = useNeedsPc();
    const t = useT();
    const { signIn, startFor, cancel } = useBrowserSignIn(row, scopes);
    const [tried, setTried] = useState(false);
    const closed = signIn.state === 'failed' && signIn.reason === 'closed';
    useEffect(() => {
        if (closed) onEnded?.('cancelled');
    }, [closed, onEnded]);
    // With onEnded the caller shows and speaks the line.
    useAnnounce(closed && !onEnded ? t('connectCard.cancelled') : null);

    if (signIn.state === 'done') return null;
    if (signIn.state === 'browser' || signIn.state === 'finishing') return secondary ? null : <BrowserSignInWaiting state={signIn.state} name={row.display_name} onCancel={() => { cancel(); onCancelled?.(); }} />;
    return (
        <Stack gap="sm">
            <Stack align="start">
                <Button locked={pc}
                    size="sm"
                    variant="secondary"
                    icon={ExternalLink}
                    wrap={!compact}
                    label={tried && againLabel ? againLabel : label}
                    accessibilityLabel={accessibilityLabel}
                    busy={signIn.state === 'starting'}
                    onPress={() => {
                        setTried(true);
                        onStarted?.();
                        startFor(target);
                    }}
                    testID={testID ?? `connect-${connectorId}`}
                />
            </Stack>
            {signIn.state === 'failed' && !secondary && (!closed || !onEnded) ? (
                <Notice tone={closed ? 'info' : 'danger'} {...browserSignInNotice(signIn, row.display_name, t)} />
            ) : null}
        </Stack>
    );
}
