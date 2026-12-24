// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { GaiaApiError, GaiaPinMismatchError } from '@/api/errors';
import { useGaiaClient, useSetupGate } from '@/data';
import { gateUnreachable } from '@/data/setup';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { OfflineUnreachableLine, useOfflineUnreachable } from '@/features/offline';
import { PinMismatchScreen, usePairAgain } from '@/features/pairing';
import { hasTailnetRoute } from '@/features/pairing/routes';
import { describeErrorWith, serverText, technicalDetail, useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { Button, Disclosure, Ltr, Notice, ScreenBannerProvider, Stack, useScreenBanner, Presence } from '@/ui';

import { isServerDownBanner } from '@/features/banners/pickBanner';
import { isSettingsRoute } from '@/features/banners/settingsRoute';
import { useBannerPick } from '@/features/banners/useBannerPick';

import { registerReopenSetup } from './reopenSetup';
import { GateRecheckProvider } from './gateRecheck';
import { GateReachProvider } from './gateReach';
import { SetupScreen, type SetupScreenProps } from './SetupScreen';
import { StartupScreen } from './StartupScreen';

export { reopenSetup } from './reopenSetup';

const COVER = { position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 } as const;
const FILL = { flex: 1 } as const;

/** When "Starting GAIA…" gives way without an answer: early enough that the app is up and the fade is over within 2 s of its first frame. */
export const STARTUP_SHOWN_MS = 1_300;

/** True once `active` has lasted `ms`. */
function useLasted(active: boolean, ms: number): boolean {
    const [lasted, setLasted] = useState(false);
    useEffect(() => {
        if (!active) return undefined;
        const timer = setTimeout(() => setLasted(true), ms);
        return () => {
            clearTimeout(timer);
            setLasted(false);
        };
    }, [active, ms]);
    return active && lasted;
}

/** Tells its parent once what mounted beside it is on screen: the second frame after the commit can only run when the first was drawn. */
function Drawn({ onDrawn }: { onDrawn: () => void }) {
    useEffect(() => {
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(onDrawn);
        });
        return () => cancelAnimationFrame(frame);
    }, [onDrawn]);
    return null;
}

/**
 * The first-run gate around the app: "Starting GAIA…" for STARTUP_SHOWN_MS at most, then the app, whatever the check
 * still waits for. Its result is applied when it arrives: the setup screen in place of the app when setup is needed,
 * a notice above the app when the PC's model server is down or the check couldn't be answered, nothing when all is well.
 * With no PC connected the app shows its own state.
 * `route` is the root layout's path: a gallery build lets its `/dev/*` scenes past the gate, which need no PC.
 */
export function SetupGate({
    children,
    renderStep,
    route,
}: {
    children: ReactNode;
    renderStep?: SetupScreenProps['renderStep'];
    route?: string;
}) {
    const client = useGaiaClient();
    const t = useT();
    const connection = useConnectionStore((s) => s.connection);
    const { gate, recheck, rechecking, finish, open } = useSetupGate(connection?.pcId ?? null);
    const pairAgain = usePairAgain(useCallback(() => void recheck(), [recheck]));
    const ambientBanner = useScreenBanner();
    const serverBanner = isServerDownBanner(useBannerPick().picked);
    const offline = useOfflineUnreachable();

    useEffect(() => registerReopenSetup(open), [open]);

    // Same provider stack as the notice path below, so the navigator never remounts when the gate changes state.
    const passThrough = (
        <GateReachProvider value={null}>
            <GateRecheckProvider value={null}>
                <ScreenBannerProvider banner={ambientBanner}>{children}</ScreenBannerProvider>
            </GateRecheckProvider>
        </GateReachProvider>
    );
    const passes = !client || (!!route?.startsWith('/dev/') && devGalleryEnabled());
    const waitedOut = useLasted(!passes && gate.state === 'checking', STARTUP_SHOWN_MS);
    const upgrading = gate.state === 'upgrading';
    const starting = !passes && ((gate.state === 'checking' && !waitedOut) || upgrading);
    // The startup screen stays until what replaces it is drawn beneath: mounting the app takes longer than the fade does.
    const [cover, setCover] = useState<{ upgrading: boolean } | null>(null);
    if (starting && cover?.upgrading !== upgrading) setCover({ upgrading });
    const uncover = useCallback(() => setCover(null), []);
    // The startup screen lies over what replaces it, so it fades out instead of being cut; the app itself is never animated or remounted.
    const under = (shown: ReactNode) => (
        <>
            {shown}
            {cover && !starting ? <Drawn onDrawn={uncover} /> : null}
            <Presence show={starting || cover !== null} style={COVER}>
                <StartupScreen upgrading={starting ? upgrading : !!cover?.upgrading} />
            </Presence>
        </>
    );
    // These take the app's place, which may already be on screen.
    const instead = (screen: ReactNode) => under(<Presence show style={FILL}>{screen}</Presence>);
    if (passes || gate.state === 'ready') return under(passThrough);
    if (starting) return under(null);
    if (gate.state === 'needed') return instead(<SetupScreen onReady={finish} renderStep={renderStep} />);
    if (gate.state === 'addingLocal') return instead(<SetupScreen onReady={finish} onClose={finish} renderStep={renderStep} />);

    // A PC whose certificate changed is a hard stop: the only way on is to pair again.
    if (gate.state === 'unknown' && gate.error instanceof GaiaPinMismatchError) {
        return instead(
            <PinMismatchScreen
                onPairAgain={pairAgain.run}
                checking={pairAgain.state === 'checking' || rechecking}
                unreachablePc={pairAgain.state === 'unreachable' ? pairAgain.pcName : null}
                otherDevicePc={pairAgain.otherDevice?.name ?? null}
                onForget={pairAgain.forget}
                forgetting={pairAgain.forgetting}
                forgetError={pairAgain.forgetError}
            />,
        );
    }
    const pending = gate.state === 'checking';
    const unreachable = gateUnreachable(gate);
    const slow = gate.state === 'unknown' && !!gate.slow;

    // One cause, one message: the server card in the app banner says it on chat and home, the Model pane on Settings.
    const serverDownSaid = gate.state === 'serverDown' && !gate.modelListUnread && (serverBanner || isSettingsRoute(route));
    const retry = { label: t('mobileApp.pairing.off.retry'), onPress: () => void recheck(), busy: rechecking };
    const notice = pending || serverDownSaid ? null : unreachable ? (
        <Presence show kind="height">
            <Notice
                tone="warning"
                title={t('mobileApp.pairing.off.title')}
                message={t(hasTailnetRoute(connection) ? 'mobileApp.pairing.unreachable.away' : 'mobileApp.pairing.unreachable.body')}
                action={offline ? undefined : retry}
            >
                {offline ? <OfflineUnreachableLine retry={retry} /> : null}
            </Notice>
        </Presence>
    ) : slow ? (
        <Presence show kind="height">
            <Notice tone="warning" title={t('banner.slow')} message={t('banner.slowHint')} action={{ ...retry, label: t('setup.unknown.retry') }} />
        </Presence>
    ) :
        gate.state === 'serverDown' ? (
            <Presence show kind="height">
                <Notice
                    tone="warning"
                    message={t(gate.modelListUnread ? 'setup.modelListUnread.notice' : 'setup.serverDown.notice')}
                    action={{ label: t('setup.unknown.retry'), onPress: () => void recheck(), busy: rechecking }}
                />
            </Presence>
        ) : (
            <Presence show kind="height">
            <Notice
                tone="danger"
                message={
                    gate.upgradeFailed
                        ? serverText(gate.error)
                            ? t('setup.upgrading.failedNoReason')
                            : t.compose((say) => say('setup.upgrading.failed', { error: describeErrorWith(gate.error, say) }))
                        : gate.error instanceof GaiaApiError
                          ? t('mobileApp.error.httpNoDetail')
                          : t.compose((say) => say('setup.unknown.failed', { error: describeErrorWith(gate.error, say) }))
                }
                detail={gate.upgradeFailed || gate.error instanceof GaiaApiError ? serverText(gate.error) : undefined}
                action={{
                    label: t(gate.upgradeFailed ? 'setup.upgrading.retry' : 'setup.unknown.retry'),
                    onPress: () => void recheck(),
                    busy: rechecking,
                }}
            />
            </Presence>
        );
    // The notice rides the ambient banner slot, so each main-pane screen shows it above its own header and the sidebar (banner={null}) never does.
    return under(
        <GateReachProvider value={pending ? 'unknown' : unreachable ? 'unreachable' : null}>
        <GateRecheckProvider value={gate.state === 'serverDown' ? recheck : null}>
        <ScreenBannerProvider
            banner={
                <Stack gap="md">
                    {notice}
                    {gate.state === 'unknown' && !unreachable && !slow ? <ErrorDetails error={gate.error} /> : null}
                    {gate.state === 'serverDown' && !gate.modelListUnread && !serverDownSaid ? (
                        <Button variant="secondary" label={t('setup.serverDown.setup')} onPress={open} />
                    ) : null}
                    {/* An unreachable or slow PC is already said by the notice; the connection banner would repeat it. */}
                    {unreachable || slow ? null : ambientBanner}
                </Stack>
            }
        >
            {children}
        </ScreenBannerProvider>
        </GateRecheckProvider>
        </GateReachProvider>,
    );
}

function ErrorDetails({ error }: { error: unknown }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Disclosure title={t('setup.progress.details')} open={open} onToggle={() => setOpen((o) => !o)}>
            <Ltr>{technicalDetail(error)}</Ltr>
        </Disclosure>
    );
}
