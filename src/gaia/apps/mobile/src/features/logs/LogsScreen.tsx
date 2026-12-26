// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { translateDraw } from '@webui/i18n/registry';

import { useLogSources, type LogSource } from '@/data';
import { formatSize } from '@webui/utils/format';
import { useReadError } from '@/features/states/WaitsForPc';
import { serverText, useT } from '@/i18n/useT';
import { useInDemo } from '@/state/demo';
import { Divider, Notice, Screen, Select, Stack } from '@/ui';
import { Archive, FileText } from '@/ui/icons';

import { SettingsHeader } from '../settings/SettingsHeader';
import { LogTabs } from './LogTabs';
import { LogView } from './LogView';
import { SaveReportAction } from './SaveReportAction';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** The PC's logs on the phone: a tab per group, a file picker when a group has several, and the followed log under them. */
export function LogsScreen({ onBack, active = true, initialSource, initialFollow, initialProblemsOnly }: {
    onBack: () => void;
    /** False while another screen is in front: the log stops being followed. */
    active?: boolean;
    initialSource?: LogSource;
    initialFollow?: boolean;
    initialProblemsOnly?: boolean;
}) {
    const pc = useNeedsPc();
    const t = useT();
    const [source, setSource] = useState<LogSource>(initialSource ?? 'model_server');
    const [seenInitial, setSeenInitial] = useState(initialSource);
    if (seenInitial !== initialSource) {
        setSeenInitial(initialSource);
        if (initialSource !== undefined) setSource(initialSource);
    }
    const [picked, setPicked] = useState<{ source: LogSource; file: string } | null>(null);
    const demo = useInDemo();
    const sources = useLogSources(active && !demo);
    const sourcesError = useReadError(sources.error);
    const files = sources.data?.sources.find((s) => s.id === source)?.files ?? [];
    const file = picked?.source === source ? picked.file : (files[0]?.name ?? null);
    const header = <SettingsHeader title={translateDraw(t.locale, 'logs.title')} backLabel={t('setup.back')} onBack={onBack} />;
    if (demo) {
        return (
            <Screen header={header}>
                <Stack paddingX="lg" paddingY="md">
                    <Notice tone="info" message={t('mobileApp.noPc.needs')} testID="logs-need-pc" />
                </Stack>
            </Screen>
        );
    }
    return (
        <Screen scroll header={header}>
            <LogTabs value={source} onChange={setSource} />
            <Stack gap="lg" paddingX="lg" paddingY="md">
                {sourcesError ? (
                    <Notice tone="warning" message={t('mobileApp.logs.filesFailed')} detail={serverText(sourcesError)} testID="log-files-failed" />
                ) : null}
                {files.length > 1 ? (
                    <Select locked={pc}
                        label={t('logs.file')}
                        value={file ?? undefined}
                        onChange={(name) => setPicked({ source, file: name })}
                        options={files.map((f) => ({ value: f.name, label: f.size_bytes != null ? `${f.name} (${formatSize(f.size_bytes)})` : f.name }))}
                        testID="log-file"
                    />
                ) : null}
                <LogView
                    key={`${source}:${file ?? ''}`}
                    source={source}
                    file={file}
                    active={active}
                    initialFollow={initialFollow}
                    initialProblemsOnly={initialProblemsOnly}
                />
                <Divider />
                <SaveReportAction
                    label={t('logs.saveAll')}
                    icon={Archive}
                    note={t('mobileApp.logs.reportNote')}
                    failedKey="logs.saveAllFailed"
                    refusedDetail={t('mobileApp.logs.saveAllOnPc')}
                    full={false}
                    testID="logs-save-all"
                />
                <SaveReportAction
                    label={t('setup.logs.report')}
                    icon={FileText}
                    failedKey="setup.logs.reportFailed"
                    refusedDetail={t('setup.logs.reportOnPc')}
                    full={false}
                    testID="logs-report"
                />
            </Stack>
        </Screen>
    );
}
