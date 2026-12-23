// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolateUnit } from '@webui/i18n/registry';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';

import type { DeviceTestPushResult } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useSendTestPush } from '@/data/deviceChanges';
import { describeErrorWith, useT } from '@/i18n/useT';
import { Button, Notice, Presence, Stack, Text } from '@/ui';
import { Monitor } from '@/ui/icons';

import { usePushStore } from './pushStore';
import { TEST_SENT_MS } from './LocalTestBanner';

export type PcTestOutcome =
    | { kind: 'result'; result: DeviceTestPushResult }
    | { kind: 'tooSoon'; seconds: number }
    | { kind: 'failed'; error: unknown }
    | null;

export interface PcTestBannerViewProps {
    outcome: PcTestOutcome;
    busy: boolean;
    /** Notifications are blocked in the phone's Settings, so setting up means opening them. */
    blocked: boolean;
    onTest: () => void;
    onSetUp: () => void;
}

/** "Send a test from your PC": the PC sends this phone a banner through its push relay, the path real alerts take. */
export function PcTestBannerView({ outcome, busy, blocked, onTest, onSetUp }: PcTestBannerViewProps) {
    const t = useT();
    const status = outcome?.kind === 'result' ? outcome.result.status : null;
    const rejected = outcome?.kind === 'result' && outcome.result.reason_code === 'relay_rejected';
    const setUpLabel = t(blocked ? 'mobileApp.push.row.openSettings' : 'mobileApp.push.ask.allow');
    return (
        <Stack gap="sm">
            <Button
                icon={Monitor}
                label={t(busy ? 'mobileApp.notify.testPcSending' : 'mobileApp.notify.testPc')}
                onPress={onTest}
                busy={busy}
                testID="notify-test-pc"
            />
            <Text role="label" tone="muted">
                {t('mobileApp.notify.testPc.help')}
            </Text>
            <Presence show={status === 'sent'} kind="height">
                <Text role="label" tone="secondary" testID="notify-test-pc-sent">
                    {`${t('mobileApp.notify.testPcSent')} ${t('mobileApp.notify.testNoBanner')}`}
                </Text>
            </Presence>
            <Presence show={status === 'not_set_up'} kind="height">
                <Notice
                    tone="warning"
                    message={t('mobileApp.notify.testPcNotSetUp')}
                    action={{ label: setUpLabel, onPress: onSetUp }}
                    testID="notify-test-pc-not-set-up"
                />
            </Presence>
            <Presence show={status === 'relay_error' && !rejected} kind="height">
                <Notice tone="danger" message={outcome?.kind === 'result' ? outcome.result.reason : ''} testID="notify-test-pc-relay-error" />
            </Presence>
            <Presence show={rejected} kind="height">
                <Notice
                    tone="warning"
                    message={t('mobileApp.notify.testPcRejected')}
                    action={{ label: t('mobileApp.notify.testPcSetUpAgain'), onPress: onSetUp }}
                    testID="notify-test-pc-rejected"
                />
            </Presence>
            <Presence show={outcome?.kind === 'tooSoon'} kind="height">
                <Text role="label" tone="secondary" testID="notify-test-pc-too-soon">
                    {outcome?.kind === 'tooSoon' ? t('mobileApp.notify.testPcTooSoon', { wait: isolateUnit(t('mobileApp.notify.testPcWait', { seconds: String(outcome.seconds) })) }) : ''}
                </Text>
            </Presence>
            <Presence show={outcome?.kind === 'failed'} kind="height">
                <Notice tone="danger" {...failure(outcome, t)} testID="notify-test-pc-failed" />
            </Presence>
        </Stack>
    );
}

/** The PC's own refusal reads as our sentence with its words underneath; anything else (an unreachable PC) in our wording. */
function failure(outcome: PcTestOutcome, t: ReturnType<typeof useT>): { message: string; detail?: string } {
    if (outcome?.kind !== 'failed') return { message: '' };
    if (outcome.error instanceof GaiaApiError) return { message: t('mobileApp.notify.testPcFailed'), detail: outcome.error.detail || undefined };
    const error = outcome.error;
    return { message: t.compose((say) => describeErrorWith(error, say)) };
}

/** Seconds a 429 asks to wait: the body's `retry_after`, else `Retry-After`. */
function retryAfter(error: GaiaApiError): number | null {
    const body = error.body?.retry_after;
    if (typeof body === 'number' && Number.isFinite(body) && body > 0) return Math.ceil(body);
    return error.retryAfterSeconds !== null ? Math.ceil(error.retryAfterSeconds) : null;
}

export function PcTestBanner() {
    const send = useSendTestPush();
    const permission = usePushStore((s) => s.permission);
    const openExplainer = usePushStore((s) => s.openExplainer);
    const [outcome, setOutcome] = useState<PcTestOutcome>(null);

    useEffect(() => {
        if (outcome?.kind !== 'result' || outcome.result.status !== 'sent') return;
        const timer = setTimeout(() => setOutcome(null), TEST_SENT_MS);
        return () => clearTimeout(timer);
    }, [outcome]);

    const test = async () => {
        setOutcome(null);
        try {
            setOutcome({ kind: 'result', result: await send.mutateAsync() });
        } catch (error) {
            const seconds = error instanceof GaiaApiError && error.status === 429 ? retryAfter(error) : null;
            if (seconds !== null) {
                setOutcome({ kind: 'tooSoon', seconds });
                return;
            }
            console.error("Couldn't ask the PC to send a test banner", error);
            setOutcome({ kind: 'failed', error });
        }
    };

    return (
        <PcTestBannerView
            outcome={outcome}
            busy={send.isPending}
            blocked={permission === 'denied'}
            onTest={() => void test()}
            onSetUp={() => {
                if (permission === 'denied') {
                    Linking.openSettings().catch((error: unknown) => console.error("Couldn't open this app's page in the phone's Settings", error));
                    return;
                }
                openExplainer(false);
            }}
        />
    );
}
