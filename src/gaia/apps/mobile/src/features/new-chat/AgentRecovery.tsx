// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { AGENT_WHY } from '@webui/components/setup/agentPrograms';

import type { AgentProblem } from '@/api/client.types';
import {
    agentProgramKeys, requireClient, useAgentDownload, useAgentPrograms, useAgentProgramsRefused, useGaiaClient, useHasAgentChoice, useSetFlagshipAgent,
} from '@/data';
import { AgentAlertBox, type AgentAlertTone } from '@/features/settings/panes/model/AgentAlertBox';
import { agentName, failureLine, type AgentLine } from '@/features/settings/panes/model/agentText';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { focusNode } from '@/features/setup/setupScroll';
import { agentDownloadDetail, AgentDownloadRow } from '@/features/setup/steps/AgentDownloadRow';
import { useT } from '@/i18n/useT';
import { Button, Disclosure, Row, Spinner, Stack, Swap, Text, useMotion, useTheme, FirstLine } from '@/ui';
import { Download } from '@/ui/icons';

const NAME = 'gaiacpp';

export interface AgentRecoveryProps {
    problem: AgentProblem;
    /** When the start screen last answered: a fresh answer ends "Starting the agent…". */
    answeredAt: number;
    /** Ask for the start screen again, after a download or a switch. */
    onRetry: () => void;
    /** A message was sent while the agent can't start; it stayed in the box. */
    kept?: boolean;
    /** Told when a download, switch or retry starts and ends, so the host can hold its own buttons. */
    onBusy?: (busy: boolean) => void;
    /** Shown inside a box that is already an alert: no box of its own and no second announcement. */
    nested?: boolean;
    /** Counts taps that point at this card: each moves screen-reader focus to its main button, and pulses the card unless Reduce Motion is on. */
    attention?: number;
    /** The card is a failed reply's only explanation: it always has its own way to try again, and its Details takes in `reported`, what the PC said about the reply. */
    underReply?: { reported: string | null };
}

function Line({ line }: { line: AgentLine }) {
    return (
        <Stack gap="xs">
            {line.text ? <Text role="label" tone={line.tone ?? 'danger'}>{line.text}</Text> : null}
            {line.detail ? <Text role="caption" tone="muted" dir="ltr" align="ltr" selectable>{line.detail}</Text> : null}
        </Stack>
    );
}

function RecoveryBox({ tone, nested, pulse, children }: { tone: AgentAlertTone; nested: boolean; pulse: ComponentProps<typeof Animated.View>['style']; children: ReactNode }) {
    const { colors, radius } = useTheme();
    if (nested) return <View testID="agent-recovery">{children}</View>;
    return (
        <AgentAlertBox tone={tone} testID="agent-recovery">
            <Animated.View
                pointerEvents="none"
                testID="agent-recovery-pulse"
                style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: radius.md, borderWidth: 2, borderColor: tone === 'warning' ? colors.accentYellow : colors.danger }, pulse]}
            />
            {children}
        </AgentAlertBox>
    );
}

/** gaiacpp can't start: why, and the way out. Download again when the PC can get it, else Try again; an older PC also offers its other agent. Nothing changes until the person picks one. */
export function AgentRecovery({ problem, answeredAt, onRetry, kept = false, onBusy, nested = false, attention = 0, underReply }: AgentRecoveryProps) {
    const t = useT();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const refused = useAgentProgramsRefused();
    const programs = useAgentPrograms();
    const twoAgents = useHasAgentChoice();
    const save = useSetFlagshipAgent();
    const [open, setOpen] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [switching, setSwitching] = useState(false);
    const [switchError, setSwitchError] = useState<unknown>(null);
    const [pythonMissing, setPythonMissing] = useState(false);
    const [switchPcOnly, setSwitchPcOnly] = useState(false);
    const primaryRef = useRef<ComponentRef<typeof View>>(null);
    const { reduced, duration } = useMotion();
    const pulse = useSharedValue(0);
    useEffect(() => {
        if (attention === 0) return;
        focusNode(primaryRef.current);
        if (!reduced) pulse.value = withSequence(withTiming(1, { duration: duration.fast }), withTiming(0, { duration: duration.slow }));
    }, [attention, reduced, duration, pulse]);
    const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
    const retryRef = useRef(onRetry);
    useEffect(() => {
        retryRef.current = onRetry;
    });

    const keptText = t('newChat.agent.kept');
    useEffect(() => {
        if (kept && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(keptText);
    }, [kept, keptText]);

    // A fresh answer that still names a problem ends the wait, so the buttons work again.
    const [seenAt, setSeenAt] = useState(answeredAt);
    if (answeredAt !== seenAt) {
        setSeenAt(answeredAt);
        setRetrying(false);
    }

    const download = useAgentDownload(() => {
        setRetrying(true);
        retryRef.current();
    });
    const { follow } = download;
    const listing = programs.data;
    const followed = useRef(false);
    useEffect(() => {
        if (!listing || followed.current) return;
        followed.current = true;
        follow(listing.download);
    }, [listing, follow]);

    const askAgain = () => {
        setRetrying(true);
        onRetry();
    };

    const tryAgain = () => {
        void programs.refetch();
        askAgain();
    };

    const switchToPython = async () => {
        setSwitching(true);
        setSwitchError(null);
        setPythonMissing(false);
        setSwitchPcOnly(false);
        try {
            // Checked before saving: a Python agent that can't start must not replace the gaiacpp choice.
            const now = await queryClient.fetchQuery({ queryKey: agentProgramKeys.list, queryFn: ({ signal }) => requireClient(client).getAgentPrograms({ signal }), staleTime: 0 });
            if (now.programs.find((p) => p.id === 'gaiapy')?.installed !== true) {
                setPythonMissing(true);
                return;
            }
            await save.mutateAsync('gaiapy');
            askAgain();
        } catch (err) {
            if (isPcRefusal(err)) setSwitchPcOnly(true);
            else setSwitchError(err);
        } finally {
            setSwitching(false);
        }
    };

    // The PC keeps both ways out to itself for this phone: say so, and offer only to ask again.
    const pcOnly = refused || isPcRefusal(programs.error) || isPcRefusal(download.failure) || switchPcOnly;
    const job = isPcRefusal(download.failure) ? null : download.job;
    const downloading = job?.state === 'downloading';
    const busy = downloading || switching || retrying;
    const busyRef = useRef(onBusy);
    useEffect(() => {
        busyRef.current = onBusy;
        busyRef.current?.(busy);
    }, [onBusy, busy]);

    const startingText = t('newChat.agent.starting');
    const showStarting = retrying && !downloading;
    useEffect(() => {
        if (showStarting && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(startingText);
    }, [showStarting, startingText]);
    const program = listing?.programs.find((p) => p.id === NAME) ?? null;
    const name = agentName(NAME, twoAgents);
    // On a PC with one agent it is offered again after a download that didn't cure it.
    const canGetIt = program?.can_download === true && (!job || (!twoAgents && job.state === 'done'));
    const code = program && !program.can_download ? program.unavailable_code : null;
    const cantDownload: AgentLine | null = !program || program.can_download ? null
        : code ? { text: t.compose((say) => say('newChat.agent.cantDownload', { name, reason: say(AGENT_WHY[code]) })), tone: 'secondary' }
            : program.unavailable_reason ? { text: t('mobileApp.newChat.agent.cantDownload', { name }), detail: program.unavailable_reason, tone: 'secondary' } : null;
    const checkFailed = programs.error && !isPcRefusal(programs.error) ? failureLine('newChat.agent.checkFailed', programs.error, t, { name: agentName(NAME, twoAgents, 'within') }) : null;
    const switchFailed: AgentLine | null = pythonMissing
        ? { text: t.compose((say) => say('newChat.agent.switchFailed', { error: say('newChat.agent.pythonMissing', { name: say('setup.agent.gaiacpp') }) })) }
        : switchError ? failureLine('newChat.agent.switchFailed', switchError, t) : null;

    // Download is the way forward where it's offered; on an older PC under a failed reply, asking again is one beside the other agent.
    const offersTryAgain = !canGetIt && !downloading && (!twoAgents || !!underReply);
    const downloadSaid = underReply && job?.state === 'failed' ? agentDownloadDetail(job, download.failure, twoAgents) : null;
    const details = [underReply?.reported, downloadSaid].reduce<string>((all, more) => (more && !all.includes(more) ? `${all}\n\n${more}` : all), problem.detail);

    // An agent that fails its check is damaged or altered, even when an update is also on offer.
    const tone = problem.code === 'gaiacpp_missing' ? 'warning' : 'danger';
    return (
        <RecoveryBox tone={tone} nested={nested} pulse={pulseStyle}>
            <Stack gap="sm">
                <Text role="ui" weight="semibold" tone={tone} accessibilityRole={nested ? undefined : 'alert'}>
                    {t(problem.code === 'gaiacpp_invalid' ? 'newChat.agent.invalid' : 'newChat.agent.missing', { name })}
                </Text>
                {kept ? <View accessibilityLiveRegion="polite"><Text role="label" tone="secondary">{keptText}</Text></View> : null}
                {cantDownload && !pcOnly ? <Line line={cantDownload} /> : null}
                {checkFailed ? <Line line={checkFailed} /> : null}
                {job && job.state !== 'idle' ? (
                    <AgentDownloadRow job={job} name={NAME} onRetry={() => void download.start()} interrupted={download.interrupted} failure={download.failure} detailsElsewhere={!!underReply} />
                ) : null}
                {showStarting ? (
                    <Row gap="sm" align="start">
                        <FirstLine role="label">
                            <Spinner size="sm" />
                        </FirstLine>
                        <View accessibilityLiveRegion="polite">
                            <Text role="label" tone="secondary" accessibilityRole="summary">{startingText}</Text>
                        </View>
                    </Row>
                ) : null}
                {pcOnly ? (
                    <Stack gap="sm">
                        <PcOnlyNotice testID="agent-recovery-pc-only" />
                        <Row gap="sm">
                            <Button label={t('settings.key.checkAgain')} variant="secondary" size="sm" disabled={retrying} onPress={askAgain} ref={primaryRef} testID="agent-recovery-check-again" />
                        </Row>
                    </Stack>
                ) : (
                    <Swap keyed={`${canGetIt}-${twoAgents}-${offersTryAgain}`}>
                        <Row gap="sm" wrap stack>
                            {canGetIt ? (
                                <Button
                                    label={twoAgents ? t.bare('newChat.agent.downloadAgain', { name }) : t('mobileApp.agent.downloadAgain')}
                                    accessibilityLabel={twoAgents ? t('newChat.agent.downloadAgain', { name }) : t('mobileApp.agent.downloadAgain')}
                                    icon={Download}
                                    variant="secondary"
                                    size="sm"
                                    disabled={busy}
                                    onPress={() => void download.start()}
                                    ref={twoAgents ? undefined : primaryRef}
                                    testID="agent-recovery-download"
                                />
                            ) : null}
                            {twoAgents ? (
                                <Button
                                    label={t.bare('newChat.agent.usePython')}
                                    accessibilityLabel={t('newChat.agent.usePython')}
                                    variant="secondary"
                                    size="sm"
                                    disabled={busy}
                                    onPress={() => void switchToPython()}
                                    ref={primaryRef}
                                    testID="agent-recovery-use-python"
                                />
                            ) : null}
                            {offersTryAgain ? (
                                <Button
                                    label={t('newChat.tryAgain')}
                                    variant="secondary"
                                    size="sm"
                                    disabled={busy}
                                    onPress={tryAgain}
                                    ref={twoAgents ? undefined : primaryRef}
                                    testID="agent-recovery-try-again"
                                />
                            ) : null}
                        </Row>
                    </Swap>
                )}
                {switchFailed ? <Line line={switchFailed} /> : null}
                <Disclosure title={t('newChat.details')} headerTestID="agent-recovery-details" open={open} onToggle={() => setOpen((v) => !v)}>
                    <Text role="caption" tone="secondary" mono dir="ltr" align="ltr" selectable testID="agent-recovery-details-text">{details}</Text>
                </Disclosure>
            </Stack>
        </RecoveryBox>
    );
}
