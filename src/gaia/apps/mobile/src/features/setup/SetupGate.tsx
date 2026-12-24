// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { GaiaApiError, GaiaPinMismatchError } from '@/api/errors';
import { useGaiaClient, useSetupGate } from '@/data';
import { gateUnreachable } from '@/data/setup';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { PinMismatchScreen, usePairAgain } from '@/features/pairing';
import { describeErrorWith, serverText, technicalDetail, useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useStartupHoldStore } from '@/state/startupHold';
import { Button, Disclosure, Ltr, Notice, ScreenBannerProvider, Stack, useScreenBanner, Presence } from '@/ui';
import { a11yVisibility } from '@/ui/theme/a11y';

import { isServerDownBanner } from '@/features/banners/pickBanner';
import { isSettingsRoute } from '@/features/banners/settingsRoute';
import { useBannerPick } from '@/features/banners/useBannerPick';

import { registerReopenSetup } from './reopenSetup';
import { GateRecheckProvider } from './gateRecheck';
import { GateReachProvider } from './gateReach';
import { SetupScreen, type SetupScreenProps } from './SetupScreen';
import { StartupCover, WhenSmooth } from './StartupCover';

export { reopenSetup } from './reopenSetup';

const FILL = { flex: 1 } as const;

/** When "Starting GAIA…" gives way without an answer: early enough that a slow phone has drawn the app and faded to it within 2 s. */
export const STARTUP_SHOWN_MS = 900;
/** How long it may also wait for the first screen's last parts from a PC that has answered. */
export const STARTUP_HELD_MS = 1_200;

/** True once `active` has lasted `ms`, counted from the commit that started it, before its first frame. */
function useLasted(active: boolean, ms: number): boolean {
    const [lasted, setLasted] = useState(false);
    useLayoutEffect(() => {
        if (!active) return undefined;
        const timer = setTimeout(() => setLasted(true), ms);
        return () => {
            clearTimeout(timer);
            setLasted(false);
        };
    }, [active, ms]);
    return active && lasted;
}

/**
 * The first-run gate around the app: "Starting GAIA…" for STARTUP_SHOWN_MS while the app mounts beneath it, then the app, whatever
 * the check still waits for. Its result is applied when it arrives: the setup screen in place of the app when setup is needed,
 * the warning sign in the headers when the PC can't be reached, a notice above the app when its model server is down or
 * the check couldn't be answered, nothing when all is well.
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
    // `laid` once the startup screen is on screen and solid; `leaving` while it fades.
    const [cover, setCover] = useState<{ upgrading: boolean; instant: boolean; laid: boolean; leaving: boolean } | null>(null);
    const [started, setStarted] = useState(false);
    if (starting && !cover) {
        setCover({ upgrading, instant: !started, laid: false, leaving: false });
        setStarted(true);
    } else if (starting && cover && (cover.upgrading !== upgrading || cover.leaving)) setCover({ ...cover, upgrading, leaving: false });
    else if (!starting && !started) setStarted(true);
    const laid = useCallback(() => setCover((c) => c && { ...c, laid: true }), []);
    const leave = useCallback(() => setCover((c) => c && { ...c, leaving: true }), []);
    const uncover = useCallback(() => setCover(null), []);
    const heldTooLong = useLasted(cover !== null, STARTUP_HELD_MS);
    const held = useStartupHoldStore((s) => s.held || s.chat) && !heldTooLong;
    const covered = cover !== null && !cover.leaving;
    useLayoutEffect(() => useStartupHoldStore.setState({ up: covered }), [covered]);
    // The app mounts beneath the startup screen, which takes a slow phone a second: neither the limit nor the fade waits for it then.
    const under = (shown: ReactNode) => (
        <>
            <View
                style={FILL}
                collapsable={false}
                pointerEvents={covered ? 'none' : 'auto'}
                {...a11yVisibility({ accessibilityElementsHidden: covered, importantForAccessibility: covered ? 'no-hide-descendants' : 'auto' })}
            >
                {cover && !cover.laid ? null : shown}
            </View>
            {cover?.laid && !cover.leaving && !starting && !held ? <WhenSmooth onSmooth={leave} /> : null}
            {cover ? <StartupCover upgrading={cover.upgrading} instant={cover.instant} leaving={cover.leaving} onLaid={laid} onGone={uncover} /> : null}
        </>
    );
    // These take the app's place, which may already be on screen.
    const instead = (screen: ReactNode) => under(<Presence show style={FILL}>{screen}</Presence>);
    if (passes || gate.state === 'ready') return under(passThrough);
    // An update may still end in setup, so nothing of the app runs meanwhile.
    if (gate.state === 'upgrading') return under(null);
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
    // An unreachable PC has the warning sign in the headers, not a notice.
    const notice = pending || unreachable || serverDownSaid ? null : slow ? (
        <Presence show kind="height">
            <Notice tone="warning" title={t('banner.slow')} message={t('banner.slowHint')} action={{ label: t('setup.unknown.retry'), onPress: () => void recheck(), busy: rechecking }} />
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
        <GateRecheckProvider value={gate.state === 'serverDown' || unreachable ? recheck : null}>
        <ScreenBannerProvider
            banner={
                <Stack gap="md">
                    {notice}
                    {gate.state === 'unknown' && !unreachable && !slow ? <ErrorDetails error={gate.error} /> : null}
                    {gate.state === 'serverDown' && !gate.modelListUnread && !serverDownSaid ? (
                        <Button variant="secondary" label={t('setup.serverDown.setup')} onPress={open} />
                    ) : null}
                    {/* A slow PC is already said by the notice; the connection banner would repeat it. */}
                    {slow ? null : ambientBanner}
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
