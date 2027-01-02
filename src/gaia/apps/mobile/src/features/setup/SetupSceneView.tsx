// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import type { ScrollView } from 'react-native';

import { GaiaClientProvider, useSetupPlan, useSetupStatus } from '@/data';
import { useT } from '@/i18n/useT';
import { Screen, ScreenBannerProvider, Stack, UIProvider } from '@/ui';

import { setupSceneClient, type ConfirmScene, type SetupScene } from './devScenes';
import type { SetupStage } from './flow';
import { DownloadChip } from './DownloadChip';
import { useConfirmSheet } from './sheets/ConfirmSheet';
import { lowDiskRequest, noFitRequest, serverConfirmRequest, type ConfirmRequest } from './sheets/setupConfirm';
import { useKeyAccepted } from './keyAccepted';
import { useQueuedModels } from './optionalModels';
import { SeedAgentCompare } from '@/features/settings/panes/model/AgentChoice';
import { AgentWait } from './steps/AgentWait';
import type { useAgentFirst } from './steps/useAgentFirst';
import { SetupFooterBar, SetupFooterProvider } from './SetupFooter';
import { SETUP_KEYBOARD_CLEARANCE, SetupScrollContext } from './setupScroll';
import { SetupScreen, type SetupStepContext } from './SetupScreen';
import { SETUP_STEPS } from './steps';
import { SeedOffer } from './steps/CheckOffer';
import { SeedModelsFolder } from './steps/ModelsFolderForm';
import { SeedOtherServer } from './steps/OtherServerForm';
import { usePlanScreenRequest } from './steps/planScreenRequest';
import { usePlanSelection } from './steps/planSelection';

const noop = () => undefined;

function SceneStep({ stage }: { stage: SetupStage }) {
    const run = useSetupStatus().data ?? null;
    const plan = useSetupPlan().data;
    const Step = SETUP_STEPS[stage];
    if (!Step) throw new Error(`Setup has no body registered for the ${stage} step.`);
    const ctx: SetupStepContext = { stage, run, plan, locked: false, again: false, goTo: noop, startedRun: noop, finish: noop };
    return <Step ctx={ctx} />;
}

/** The agent wait on a fixture, since the real one needs a held run. */
function SceneAgentWait({ kind }: { kind: 'failed' | 'interrupted' }) {
    const agent: ReturnType<typeof useAgentFirst> = {
        pick: { id: 'gaiacpp', download: true, current: 'gaiapy' },
        setPick: noop,
        held: true,
        job: { state: 'failed', bytes_done: 4_200_000, bytes_total: 9_400_000, error: kind === 'failed' ? 'gaiacpp-0.4.1-macos-arm64.tar.gz: checksum does not match the release manifest' : null },
        interrupted: kind === 'interrupted',
        failure: null,
        error: null,
        saving: false,
        begin: () => Promise.resolve(),
        carryOn: noop,
        cancel: noop,
        retry: noop,
        retryDownload: () => Promise.resolve(),
    };
    return <AgentWait agent={agent} />;
}

/** Each confirm sheet worded by the same builders the steps ask with. */
function confirmRequest(kind: ConfirmScene, t: ReturnType<typeof useT>): ConfirmRequest {
    switch (kind) {
        case 'low-disk':
            return lowDiskRequest({ needGb: 30.4, freeGb: 2.1, freeUpGb: 28.3 }, t);
        case 'no-fit-one':
            return noFitRequest([{ name: 'Qwen3.6 35B A3B (Multimodal)', why: 'needs 26.8 GB and this PC has 16 GB for models' }], t);
        case 'no-fit-tight':
            return noFitRequest([{ name: 'Qwen3.6 35B A3B (Multimodal)', why: t('setup.models.warn.tight'), tight: true }], t);
        case 'no-fit-many':
            return noFitRequest(
                [
                    { name: 'Qwen3.6 35B A3B (Multimodal)', why: 'needs 26.8 GB and this PC has 16 GB for models' },
                    { name: 'Gemma 4 E4B (NPU)', why: 'needs an AMD Ryzen AI NPU and its driver' },
                ],
                t,
            );
        case 'server-low-disk':
            return serverConfirmRequest({
                code: 'low_disk', acknowledge: 'acknowledge_low_disk', drop: ['Qwen3.6-35B-A3B-GGUF'],
                message: 'Needs 30.4 GB; only 20.1 GB free on D:\\models. Free 20.3 GB to keep 10 GB spare, or skip Qwen3.6-35B-A3B-GGUF (saves 23.3 GB).',
            }, t);
        case 'server-no-fit':
            return serverConfirmRequest({ code: 'no_fit', acknowledge: 'acknowledge_no_fit', message: 'Qwen3.6 35B A3B needs 26.8 GB and this PC has 16 GB for models.' }, t);
    }
}

function ConfirmOpen({ kind }: { kind: ConfirmScene }) {
    const t = useT();
    const { ask, sheet } = useConfirmSheet();
    useEffect(() => {
        void ask(confirmRequest(kind, t));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once, on arrival
    }, []);
    return <>{sheet}</>;
}

/** One setup scene on a fake PC: a step body, or the whole setup screen, with a sheet or the chip when the scene has one. */
export function SetupSceneView({ found }: { found: SetupScene }) {
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => setupSceneClient(found));
    const [seeded, setSeeded] = useState(false);
    // The stores are global and the scene being replaced may still be subscribed: seed them after the commit, never during render; the steps mount once they are seeded.
    useLayoutEffect(() => {
        // The plan step opens this screen on arrival, as it does when another step asks for it.
        useQueuedModels.setState({ ids: found.queued ?? [] });
        useKeyAccepted.getState().set(!!found.keyAccepted);
        // A scene seeds its own selection from its plan.
        usePlanSelection.getState().setSelection(null);
        if (found.screen) usePlanScreenRequest.getState().request({ screen: found.screen, from: 'check' });
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the steps must not mount before the stores are seeded
        setSeeded(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- a scene is seeded once, on arrival
    }, []);
    // The store is global: leave it as other scenes and tests expect it.
    useEffect(() => () => useKeyAccepted.getState().set(false), []);
    if (!seeded) return null;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <ScreenBannerProvider banner={null}>
                        {found.shell ? (
                            <SetupScreen onReady={noop} onClose={found.shell.again ? noop : undefined} initialViewing={found.shell.viewing} />
                        ) : (
                            <SetupFooterProvider>
                              <SetupScrollContext.Provider value={scrollRef}>
                                <Screen width="flow" scroll scrollRef={scrollRef} scrollTestID="setup-scroll" keyboard="avoid" keyboardOffset={SETUP_KEYBOARD_CLEARANCE} footer={<SetupFooterBar />}>
                                    <Stack gap="lg" padding="lg">
                                        {found.chip ? <DownloadChip onPress={noop} /> : null}
                                        <SeedOffer.Provider value={found.offer ?? null}>
                                          <SeedOtherServer.Provider value={found.otherServer ?? null}>
                                          <SeedModelsFolder.Provider value={found.modelsFolder ?? null}>
                                            <SeedAgentCompare.Provider value={!!found.agentCompareOpen}>
                                                {found.agentWait ? <SceneAgentWait kind={found.agentWait} /> : <SceneStep stage={found.stage} />}
                                            </SeedAgentCompare.Provider>
                                          </SeedModelsFolder.Provider>
                                          </SeedOtherServer.Provider>
                                        </SeedOffer.Provider>
                                        {found.confirm ? <ConfirmOpen kind={found.confirm} /> : null}
                                    </Stack>
                                </Screen>
                              </SetupScrollContext.Provider>
                            </SetupFooterProvider>
                        )}
                    </ScreenBannerProvider>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
