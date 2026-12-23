// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useFlagshipAgent, type FlagshipInstallState } from '@/data';
import { technicalDetail, useT } from '@/i18n/useT';
import { isPcRefusal } from '@/features/settings/PcOnlyNotice';
import { Notice, Presence } from '@/ui';

/** Shown above a chat while the PC has no GAIA agent: says why chat can't start, and offers the install. */
export function FlagshipAgentBanner({ initialState }: { /** Dev gallery only. */ initialState?: FlagshipInstallState } = {}) {
    const t = useT();
    const { missing, noBuild, state, install } = useFlagshipAgent(initialState);
    const refused = useDeviceRefused('POST', ENDPOINTS.agentsInstall);
    // The PC keeps the install to itself for this phone: say so rather than offer a button it would refuse.
    const pcOnly = refused || (state.kind === 'failed' && isPcRefusal(state.error));
    const failed = state.kind === 'failed';
    return (
        <Presence show={missing} kind="height">
            {!missing ? null : pcOnly ? (
                <Notice tone="warning" message={`${t('agentNotice.missing')} ${t('mobileApp.settings.pcOnly')}`} testID="flagship-notice" />
            ) : noBuild ? (
                <Notice tone="warning" message={t('agentNotice.noBuild')} testID="flagship-notice" />
            ) : state.kind === 'installing' ? (
                <Notice tone="warning" message={t('agentNotice.installing', { percent: Math.round(state.percent) })} testID="flagship-notice" />
            ) : (
                <Notice
                    tone="warning"
                    message={failed ? t('mobileApp.agentNotice.failed') : t('agentNotice.missing')}
                    detail={failed ? technicalDetail(state.error) : undefined}
                    action={{ label: failed ? t('agentNotice.retry') : t('agentNotice.install'), onPress: () => void install() }}
                    testID="flagship-notice"
                />
            )}
        </Presence>
    );
}

// A Stack around it hands its gap on to the Presence inside.
FlagshipAgentBanner.takesStackGap = true;
