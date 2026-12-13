// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import type { RunModeId } from '@/api/client.types';
import { useQueryClient } from '@tanstack/react-query';

import { modelMenuKeys, runModeKeys, useActiveModel, useSelectModel } from '@/data';
import { technicalDetail, useT } from '@/i18n/useT';
import { CircleHelp, Cloud, Cpu, Download, TriangleAlert } from '@/ui/icons';

import { useChipCollapsed } from './ChipFitContext';
import { ControlChip } from './ControlChip';
import { useSpendLine } from './SpendMeter';
import { RunModeMenu, type QueuedPick, type SwitchNotice } from './RunModeMenu';

/** Where the next message runs, Local or Cloud; tap to switch mode or pick a mode's model. */
export function RunModeChip({ sessionId, turnRunning = false, initialOpen = false, initialExpanded, initialInfoRow, forceSwitching, initialSwitchError, initialQueued, initialPick }: {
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
}) {
    const t = useT();
    const [open, setOpen] = useState(initialOpen);
    // A mode or model picked while a reply runs is used from the next message.
    const [queued, setQueued] = useState<QueuedPick | null>(initialQueued ?? null);
    const [switchError, setSwitchError] = useState<SwitchNotice | null>(initialSwitchError ? { message: initialSwitchError } : null);
    const [pickAfterDownload, setPickAfterDownload] = useState<string | null>(null);
    const active = useActiveModel({ poll: true }).data;
    const spendLine = useSpendLine(sessionId, turnRunning);
    const spendMoved = useChipCollapsed('spend');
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

    const mode: RunModeId | null = active?.model ? (active.remote ? 'cloud' : 'local') : null;
    const label = mode ? t(`runMode.${mode}`) : t('runMode.unknown');
    const name = active?.display_name || active?.model || t.bare('runMode.noModel');
    // A queued switch to the other mode is named by the mode; within a mode, by the model.
    const next = queued ? `${queued.mode !== mode ? t.bare(`runMode.${queued.mode}`) : isolate(queued.name, 'ltr')} ${t.bare('modelChip.next')}` : null;
    const notDownloaded = active?.downloaded === false;
    const hint = switchError
        ? switchError.message
        : active?.config_error
          ? active.config_error
          : notDownloaded
            ? t('modelChip.notDownloadedTitle', { name })
            : !mode
              ? t('modelStatus.unknownPlace')
              : `${isolate(name, 'ltr')} · ${active?.remote ? t('modelStatus.runsRemote', { name: active.provider_name || active.provider }) : t('modelStatus.runsHere')}`;
    const spoken = t('mobileApp.runMode.chipAria', { name: isolate(name, 'ltr'), place: label });
    return (
        <>
            <ControlChip
                label={label}
                place={next}
                icon={switchError ? TriangleAlert : notDownloaded ? Download : mode === 'cloud' ? Cloud : mode ? Cpu : CircleHelp}
                warning={notDownloaded || !!switchError}
                accessibilityHint={queued ? undefined : hint}
                menu
                expanded={open}
                chip="model"
                onPress={() => setOpen(true)}
                accessibilityLabel={queued ? `${spoken}. ${t('modelChip.queuedTitle', { model: isolate(queued.name, 'ltr') })}` : spoken}
                testID="run-mode-chip"
            />
            <RunModeMenu
                open={open}
                onClose={() => setOpen(false)}
                turnRunning={turnRunning}
                spendLine={spendMoved ? spendLine : null}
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
            />
        </>
    );
}
