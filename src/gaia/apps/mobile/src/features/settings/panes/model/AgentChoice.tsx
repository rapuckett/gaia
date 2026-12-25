// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { createContext, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { View } from 'react-native';

import {
    AGENT_OPTIONS, agentInstalled, agentNeedsDownload, agentOff, type AgentOption, type AgentPick,
} from '@webui/components/setup/agentPrograms';
import { formatBytes } from '@webui/components/setup/format';
import { isolate } from '@webui/i18n/registry';

import type { AgentProgram, FlagshipAgent } from '@/api/client.types';
import { useAgentDownload, useAgentPrograms, useAgentProgramsRefused, useSetFlagshipAgent } from '@/data';
import { AgentDownloadRow } from '@/features/setup/steps/AgentDownloadRow';
import { useReadError } from '@/features/states/WaitsForPc';
import { useWaitsForPc } from '@/state/pcReach';
import { useT } from '@/i18n/useT';
import type { MessageKey } from '@webui/i18n/registry';
import { Badge, Button, Card, Disclosure, Pressable, Row, Spinner, Stack, Surface, Text, LockBox, LockReason, useLockable, type Locked, Presence } from '@/ui';
import { Download } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { agentName, blockedLine, busyChats, downloadNote, failureLine, programName, type AgentLine } from './agentText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** What changes for the person on Fast and light, each checked against the agent. */
const DIFFERENCES: MessageKey[] = [
    'setup.agent.diff.undo',
    'setup.agent.diff.search',
    'setup.agent.diff.media',
    'setup.agent.diff.context',
];

/** Developer gallery only: opens "Compare the two" on arrival. */
export const SeedAgentCompare = createContext(false);

export interface AgentChoiceProps {
    /** In Settings: a gaiacpp not on the PC has a Download button, and the PC switches to it once that finishes. */
    inSettings?: boolean;
    disabled?: boolean;
    /** Setup: the agent picked here, held until Continue; null keeps the one in use. */
    pending?: FlagshipAgent | null;
    onPending?: (pick: AgentPick | null) => void;
    /** Setup: the heading's node, so "Change" can move screen-reader focus here. */
    headingRef?: Ref<ComponentRef<typeof View>>;
}

interface RowProps {
    option: AgentOption;
    program: AgentProgram | undefined;
    selected: boolean;
    pickable: boolean;
    /** Why the row can't be picked, or what picking it does: read with the row. */
    hint?: string;
    /** The agent this release recommends: gaiacpp, or gaiapy where gaiacpp can't be had. */
    recommended: boolean;
    /** A gaiacpp that can be had says it isn't downloaded yet. */
    showNotDownloaded: boolean;
    /** A copy from another GAIA release: still runs, and Update replaces it. */
    outOfDate?: boolean;
    /** Dimmed only when it can't be had here or the card is busy; a downloadable row stays at full strength. */
    dimmed: boolean;
    /** Sits under the row's text inside its frame, and pressing it does not select the row. */
    action?: ReactNode;
    locked: Locked;
    onPress: () => void;
}

/** One full-width radio row: the program's name, what it is, its size and tags. */
function AgentRow({ option, program, selected, pickable, dimmed, hint, recommended, showNotDownloaded, outOfDate, action, locked, onPress }: RowProps) {
    const t = useT();
    const lock = useLockable(locked);
    const off = agentOff(program);
    const size = program?.size_bytes ?? null;
    return (
        <Surface tone={selected ? 'accent' : 'card'} border={selected ? 'accent' : true} radius="md" padding="md">
            <Stack gap="sm">
                <Pressable
                    onPress={() => (lock.held ? lock.press() : onPress())}
                    disabled={!pickable && !lock.held}
                    locked={lock.held}
                    dimmed={lock.held ? false : dimmed}
                    accessibilityRole="radio"
                    accessibilityLabel={`${t(option.label)} ${programName(option.id)}`}
                    accessibilityHint={lock.held ? locked.reason : hint}
                    aria-checked={selected}
                    testID={`agent-choice-${option.id}`}
                >
                    <Row gap="sm" align="start">
                        <LockBox locked={locked}>
                            <Text tone={selected ? 'accent' : 'muted'}>{selected ? '\u25CF' : '\u25CB'}</Text>
                        </LockBox>
                        <Stack gap="xs" flex={1}>
                            <Row gap="sm" wrap align="center">
                                <Text role="ui" weight="semibold" tone={off || lock.away ? 'muted' : undefined}>{t(option.label)}</Text>
                                <Text role="caption" mono tone="muted">{programName(option.id)}</Text>
                                {size != null ? <Text role="caption" tone="muted">{isolate(formatBytes(size), 'ltr')}</Text> : null}
                            </Row>
                            <Row gap="sm" wrap>
                                {recommended ? <Badge tone="accent" label={t.bare('setup.offer.recommended')} accessibilityLabel={t('setup.offer.recommended')} /> : null}
                                {off ? <Badge label={t.bare('setup.agent.notInstalled')} accessibilityLabel={t('setup.agent.notInstalled')} /> : null}
                                {outOfDate ? <Badge label={t.bare('setup.agent.outOfDate')} accessibilityLabel={t('setup.agent.outOfDate')} /> : null}
                                {showNotDownloaded ? <Badge label={t.bare('settings.model.notDownloaded')} accessibilityLabel={t('settings.model.notDownloaded')} /> : null}
                            </Row>
                        </Stack>
                    </Row>
                </Pressable>
                <LockReason reason={lock.shown?.reason ?? null} />
                {action}
            </Stack>
        </Surface>
    );
}

function Line({ line, tone = 'secondary' }: { line: AgentLine; tone?: 'secondary' | 'danger' }) {
    return (
        <Stack gap="xs">
            <Text role="caption" tone={tone}>{line.text}</Text>
            {line.detail ? <Text role="caption" tone="muted" dir="ltr" align="ltr" selectable>{line.detail}</Text> : null}
        </Stack>
    );
}

/** Which program runs the GAIA agent on the PC: the Python one or the native C++ one. */
export function AgentChoice({ inSettings = false, disabled = false, pending = null, onPending, headingRef }: AgentChoiceProps) {
    const pc = useNeedsPc();
    const t = useT();
    const refused = useAgentProgramsRefused();
    const programs = useAgentPrograms();
    const save = useSetFlagshipAgent();
    const [open, setOpen] = useState(useContext(SeedAgentCompare));
    const [saveFailure, setSaveFailure] = useState<unknown>(null);
    const [savePcOnly, setSavePcOnly] = useState(false);
    const router = useRouter();
    const listing = programs.data;
    const readError = useReadError(programs.error);
    const away = useWaitsForPc();

    const switchTo = (id: FlagshipAgent) => {
        setSaveFailure(null);
        setSavePcOnly(false);
        save.mutate(id, { onError: (err) => (isPcRefusal(err) ? setSavePcOnly(true) : setSaveFailure(err)) });
    };

    // Switch only after a download started here with Download; one followed in is only shown.
    const { refetch } = programs;
    // An Update, or a download followed in, never switches.
    const switchAfter = useRef(false);
    const download = useAgentDownload((startedHere) => {
        void refetch().then(() => {
            if (startedHere && switchAfter.current) switchTo('gaiacpp');
        });
    });
    const startDownload = (thenSwitch: boolean) => {
        switchAfter.current = thenSwitch;
        void download.start();
    };
    const { follow } = download;

    // A download already running (from the PC, or setup) is followed, not started again.
    const followed = useRef(false);
    useEffect(() => {
        if (!inSettings || !listing || followed.current) return;
        followed.current = true;
        follow(listing.download);
    }, [inSettings, listing, follow]);

    const title = (
        <Row gap="sm" align="center">
            {headingRef ? (
                <View ref={headingRef} accessible accessibilityRole="header" collapsable={false}>
                    <Text role="ui" weight="semibold">{t('setup.agent.title')}</Text>
                </View>
            ) : (
                <Text role="ui" weight="semibold" accessibilityRole="header">{t('setup.agent.title')}</Text>
            )}
            {save.isPending || (!listing && programs.isFetching) ? <Spinner size="sm" /> : null}
        </Row>
    );
    const frame = (children: ReactNode) => (
        <Stack gap="md" testID="agent-choice">
            {title}
            {children}
        </Stack>
    );
    const card = (children: ReactNode) => (inSettings ? <Card padding="md">{frame(children)}</Card> : frame(children));

    if (refused || isPcRefusal(readError)) return card(<PcOnlyNotice testID="agent-choice-pc-only" />);
    if (readError) return card(<Line line={failureLine('setup.agent.loadFailed', readError, t)} tone="danger" />);
    // The model card beside this one already says the PC is away.
    if (!listing) return <Presence show={!away} kind="height">{card(null)}</Presence>;

    // A Download the PC refused for this phone puts the row back as it was, with "Change this on the PC".
    const downloadPcOnly = isPcRefusal(download.failure);
    const job = downloadPcOnly ? null : download.job;
    const downloading = job?.state === 'downloading';
    const program = (id: FlagshipAgent) => listing.programs.find((p) => p.id === id);
    const selected = pending ?? listing.current;
    const cpp = program('gaiacpp');
    const note = downloadNote(cpp, inSettings, t);
    const outdated = !!cpp && cpp.installed && cpp.update_available === true && cpp.can_download;
    const outdatedNote = !outdated ? null
        : cpp.version && cpp.release_version
          ? t('setup.agent.outdated', { name: agentName('gaiacpp'), found: isolate(cpp.version, 'ltr'), expected: isolate(cpp.release_version, 'ltr') })
          : t('setup.agent.outdatedNoVersion', { name: agentName('gaiacpp') });
    const blocked = cpp && agentOff(cpp) ? blockedLine(cpp, t) : null;
    // Where this release has no gaiacpp to offer, the default is gaiapy, so that one is recommended.
    const recommended: FlagshipAgent = agentOff(cpp) ? 'gaiapy' : 'gaiacpp';
    const busy = inSettings && (save.isPending || downloading);
    // A terminal session can start the other program than the one saved here.
    const otherRuns = !!listing.running && listing.running !== listing.current;

    const choose = (id: FlagshipAgent) => {
        const p = program(id);
        if (!p || disabled || agentOff(p)) return;
        // Setup saves nothing here: Continue gets the agent and saves it before setup's own test runs.
        if (!inSettings) {
            onPending?.(id === listing.current ? null : { id, download: !agentInstalled(p), current: listing.current, sizeBytes: p.size_bytes });
            return;
        }
        if (busy || agentNeedsDownload(p, true)) return;
        if (id !== listing.current || otherRuns) switchTo(id);
    };

    return (
        <Presence show kind="height">
            {card(
                <>
                    <Stack gap="sm" accessibilityRole="radiogroup">
                        {AGENT_OPTIONS.map((o) => {
                            const p = program(o.id);
                            const off = agentOff(p);
                            const getIt = agentNeedsDownload(p, inSettings);
                            // While its download runs, or after it failed, the block below the rows has the bar or Retry instead.
                            const idle = !downloading && job?.state !== 'failed';
                            const old = o.id === 'gaiacpp' && outdated;
                            const showDownload = (getIt || old) && !off && idle;
                            const row = (
                                <AgentRow locked={pc}
                                    key={o.id}
                                    option={o}
                                    program={p}
                                    selected={selected === o.id}
                                    pickable={!!p && !off && !getIt && !disabled && !busy}
                                    dimmed={!p || off || disabled || busy}
                                    hint={off ? blocked?.text : o.id === 'gaiacpp' ? (note ?? undefined) : undefined}
                                    recommended={o.id === recommended}
                                    showNotDownloaded={!!p && !agentInstalled(p) && !off}
                                    outOfDate={old && !showDownload}
                                    action={showDownload ? (
                                        <Row gap="sm">
                                            <Button locked={pc}
                                                label={old ? t('setup.agent.update') : t('setup.agent.download')}
                                                accessibilityLabel={t(old ? 'setup.agent.updateNamed' : 'setup.agent.downloadNamed', { name: agentName(o.id) })}
                                                icon={Download}
                                                variant="secondary"
                                                size="sm"
                                                disabled={save.isPending || disabled}
                                                onPress={() => startDownload(!old)}
                                                testID="agent-choice-download"
                                            />
                                        </Row>
                                    ) : undefined}
                                    onPress={() => choose(o.id)}
                                />
                            );
                            if (old && !off) {
                                return (
                                    <Stack key={o.id} gap="xs">
                                        {row}
                                        {outdatedNote ? <Text role="caption" tone="secondary">{outdatedNote}</Text> : null}
                                    </Stack>
                                );
                            }
                            // A greyed-out row that doesn't say why reads as broken.
                            if (off && blocked) {
                                return (
                                    <Stack key={o.id} gap="xs">
                                        {row}
                                        <Line line={blocked} />
                                    </Stack>
                                );
                            }
                            return row;
                        })}
                    </Stack>
                    {inSettings && otherRuns && !save.isPending ? (
                        <View accessibilityLiveRegion="polite" testID="agent-choice-running-other">
                            <Text role="caption" tone="secondary">
                                {t('settings.agent.runningOther', { running: programName(listing.running ?? ''), current: programName(listing.current) })}
                            </Text>
                        </View>
                    ) : null}
                    {downloadPcOnly ? <PcOnlyNotice testID="agent-choice-download-pc-only" /> : null}
                    {job && (job.state === 'downloading' || job.state === 'failed') ? (
                        <AgentDownloadRow
                            job={job}
                            name="gaiacpp"
                            onRetry={() => startDownload(!outdated)}
                            failedNote={inSettings ? t('setup.agent.stays', { name: agentName(listing.current) }) : undefined}
                            interrupted={download.interrupted}
                            failure={download.failure}
                        />
                    ) : null}
                    <Disclosure title={t('setup.agent.compare')} open={open} onToggle={() => setOpen((v) => !v)}>
                        <Stack gap="sm">
                            {AGENT_OPTIONS.map((o) => (
                                <Stack key={o.id} gap="xs">
                                    <Text role="caption" tone="secondary">{t(o.more, { name: programName(o.id) })}</Text>
                                    {o.id === 'gaiacpp' && note ? <Text role="caption" tone="secondary">{note}</Text> : null}
                                </Stack>
                            ))}
                            <Stack gap="xs">
                                {DIFFERENCES.map((key) => (
                                    <Text key={key} role="caption" tone="secondary">{`\u2022 ${t(key, { name: agentName('gaiacpp'), other: agentName('gaiapy') })}`}</Text>
                                ))}
                            </Stack>
                            <Text role="caption" tone="secondary">{t(inSettings ? 'settings.agent.nextMessage' : 'setup.agent.hint')}</Text>
                        </Stack>
                    </Disclosure>
                    {savePcOnly ? <PcOnlyNotice testID="agent-choice-save-pc-only" /> : null}
                    {saveFailure ? <Line line={failureLine('setup.agent.saveFailed', saveFailure, t)} tone="danger" /> : null}
                    {inSettings && saveFailure
                        ? busyChats(saveFailure).map((chat) => (
                              <Button
                                  key={chat.id}
                                  label={t('setup.agent.openBusyChat', { title: chat.title || t('docs.untitledChat') })}
                                  variant="secondary"
                                  size="sm"
                                  onPress={() => router.navigate({ pathname: '/chat/[id]', params: { id: chat.id } })}
                                  testID={`agent-busy-chat-${chat.id}`}
                              />
                          ))
                        : null}
                </>,
            )}
        </Presence>
    );
}
