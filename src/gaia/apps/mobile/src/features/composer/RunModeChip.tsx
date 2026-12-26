// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';

import { PLACE_HUES } from '@webui/components/modelMeta';
import { isolate } from '@webui/i18n/registry';
import { lostModelShort, lostModelTextJoined } from '@webui/utils/lostModel';

import type { RunModeId } from '@/api/client.types';
import { useQueryClient } from '@tanstack/react-query';

import { modelMenuKeys, runModeKeys, useActiveModel, useSelectModel } from '@/data';
import { placeOfActive } from '@/features/cloud-consent/guard';
import { technicalDetail, useT } from '@/i18n/useT';
import { useTheme } from '@/ui';
import { hueColor } from '@/ui/lists/ChatIcon';
import { Bot, CircleHelp, Download, TriangleAlert } from '@/ui/icons';

import { useChipCollapsed } from './ChipFitContext';
import { ControlChip } from './ControlChip';
import { useSpendLine } from './SpendMeter';
import { RunModeMenu, type PhonePlace, type QueuedPick, type RunModeMenuProps, type SwitchNotice } from './RunModeMenu';
import { activeRunMode, MODE_ICONS } from './runModes';

export interface RunModeSheetOptions {
    /** The chat, so the sheet can show its cloud cost when the composer row has no room for it. */
    sessionId?: string;
    turnRunning?: boolean;
    initialOpen?: boolean;
    initialExpanded?: RunModeId[];
    initialInfoRow?: string;
    forceSwitching?: string;
    initialSwitchError?: string;
    initialQueued?: QueuedPick;
    /** Developer gallery: picks this mode once the menu has loaded. */
    initialPick?: RunModeId;
    /** The "On this phone" group and what crossing places does. */
    phone?: PhonePlace;
    /** Whether the sheet is open, when the caller holds it. */
    control?: { open: boolean; setOpen: (open: boolean) => void };
}

/** The model sheet and the state it keeps between opens: a pick queued behind a reply, a switch that failed, a pick waiting on its download. */
export function useRunModeSheet({ sessionId, turnRunning = false, initialOpen = false, initialExpanded, initialInfoRow, forceSwitching, initialSwitchError, initialQueued, initialPick, phone, control }: RunModeSheetOptions = {}) {
    const t = useT();
    const [ownOpen, setOwnOpen] = useState(initialOpen);
    const open = control?.open ?? ownOpen;
    const setOpen = control?.setOpen ?? setOwnOpen;
    // Mounted from the first open on, so a closed sheet reads nothing from the PC and still animates out.
    const [used, setUsed] = useState(open);
    if (open && !used) setUsed(true);
    // A mode or model picked while a reply runs is used from the next message.
    const [queued, setQueued] = useState<QueuedPick | null>(initialQueued ?? null);
    const [switchError, setSwitchError] = useState<SwitchNotice | null>(initialSwitchError ? { message: initialSwitchError } : null);
    const [pickAfterDownload, setPickAfterDownload] = useState<string | null>(null);
    const { mutate } = useSelectModel();
    const queryClient = useQueryClient();
    // As the desktop's menu does, read the PC's current mode and model each time the sheet opens.
    useEffect(() => {
        if (!open) return;
        void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
        void queryClient.invalidateQueries({ queryKey: runModeKeys.all });
    }, [open, queryClient]);
    // The effect must not re-run (and re-send the switch) when the language changes.
    const tRef = useRef(t);
    useEffect(() => {
        tRef.current = t;
    }, [t]);
    useEffect(() => {
        if (turnRunning || !queued) return;
        mutate(queued.model, {
            onError: (err) => setSwitchError({ message: tRef.current('modelMenu.queueSwitchFailed', { model: isolate(queued.name, 'ltr') }), detail: technicalDetail(err) }),
            onSettled: () => setQueued(null),
        });
    }, [turnRunning, queued, mutate]);
    const sheet = !used ? null : (
        <RunModeSheetBody
            sessionId={sessionId}
            open={open}
            onClose={() => setOpen(false)}
            turnRunning={turnRunning}
            queued={queued}
            onQueue={setQueued}
            initialExpanded={initialExpanded}
            initialInfoRow={initialInfoRow}
            forceSwitching={forceSwitching}
            initialPick={initialPick}
            pickAfterDownload={pickAfterDownload}
            onPickAfterDownload={setPickAfterDownload}
            switchError={switchError}
            onSwitchError={(message, detail) => setSwitchError(message ? { message, detail } : null)}
            phone={phone}
        />
    );
    return { open, setOpen, queued, switchError, sheet };
}

/** The sheet itself, with the cloud cost it reads only once it has been opened. */
function RunModeSheetBody({ sessionId, ...props }: Omit<RunModeMenuProps, 'spendLine'> & { sessionId?: string }) {
    const spendLine = useSpendLine(sessionId, props.turnRunning);
    const spendMoved = useChipCollapsed('spend');
    return <RunModeMenu {...props} spendLine={spendMoved ? spendLine : null} />;
}

/** Where the next message runs, Local, AMD LLM Gateway or Cloud; tap to switch mode or pick a mode's model. */
export function RunModeChip(props: RunModeSheetOptions) {
    const t = useT();
    const { colors } = useTheme();
    const { open, setOpen, queued, switchError, sheet } = useRunModeSheet(props);
    const active = useActiveModel({ poll: true }).data;

    const lost = queued ? null : (active?.lost ?? null);
    const place = active ? placeOfActive(active) : null;
    const mode: RunModeId | null = activeRunMode(active);
    // A model whose place the PC can't say is named alone, with no word about where.
    const unplaced = !mode && !!active?.model && !lost;
    const name = active?.display_name || active?.model || t.bare('runMode.noModel');
    const label = lost ? lost.name : mode ? t(`runMode.${mode}`) : unplaced ? name : t('runMode.unknown');
    // A queued switch to the other mode is named by the mode; within a mode, by the model.
    const next = queued ? `${queued.mode !== mode ? t.bare(`runMode.${queued.mode}`) : isolate(queued.name, 'ltr')} ${t.bare('modelChip.next')}` : null;
    const notDownloaded = active?.downloaded === false;
    const hint = switchError
        ? switchError.message
        : active?.config_error
          ? active.config_error
          : lost
            ? lostModelTextJoined(t, lost)
            : notDownloaded
            ? t('modelChip.notDownloadedTitle', { name })
            : unplaced
              ? undefined
              : !mode
                ? t('modelStatus.unknownPlace')
                : `${isolate(name, 'ltr')} · ${place?.where === 'cloud' ? t('modelStatus.runsRemote', { name: place.name || t.bare('mobileApp.settings.privacy.cloudProvider') }) : t('modelStatus.runsHere')}`;
    const spoken = lost ? `${t('mobileApp.runMode.modelOnly', { name: isolate(lost.name, 'ltr') })}, ${lostModelShort(t, lost)}` : unplaced ? t('mobileApp.runMode.modelOnly', { name: isolate(name, 'ltr') }) : t('mobileApp.runMode.chipAria', { name: isolate(name, 'ltr'), place: label });
    return (
        <>
            <ControlChip
                label={label}
                place={next}
                icon={switchError || lost ? TriangleAlert : notDownloaded ? Download : mode ? MODE_ICONS[mode] : unplaced ? Bot : CircleHelp}
                value={unplaced || lost ? 'ltr' : undefined}
                truncate={!!lost}
                warning={notDownloaded || !!switchError || !!lost}
                iconColor={mode ? hueColor(colors, PLACE_HUES[mode]) : undefined}
                accessibilityHint={queued ? undefined : hint}
                menu
                expanded={open}
                chip="model"
                onPress={() => setOpen(true)}
                accessibilityLabel={queued ? `${spoken}. ${t('modelChip.queuedTitle', { model: isolate(queued.name, 'ltr') })}` : spoken}
                testID="run-mode-chip"
            />
            {sheet}
        </>
    );
}
