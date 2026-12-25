// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { openMailDraft } from '@/features/about/mailDraft';
import { useT } from '@/i18n/useT';
import { systemAlert } from '@/platform/systemPanels';
import { useInDemo } from '@/state/demo';

import { answerReport } from './reportAnswer';

const COPIED_MS = 2000;

/** "Report this answer": a draft in the person's own mail app, or the report to copy when the phone has none. `copied` is true for a moment after that copy. */
export function useReportAnswer(answer: string, model: string | null | undefined): { report: () => void; copied: boolean } {
    const t = useT();
    const demo = useInDemo();
    const [copied, setCopied] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current);
        },
        [],
    );
    const report = useCallback(() => {
        const draft = answerReport(t, answer, model, Constants.expoConfig?.version, demo);
        const copy = () => {
            Clipboard.setStringAsync(draft.text).then(
                () => {
                    setCopied(true);
                    AccessibilityInfo.announceForAccessibility(t('msg.copiedAria'));
                    if (timer.current) clearTimeout(timer.current);
                    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
                },
                (err: unknown) => {
                    console.error('Copying an answer report failed', err);
                    systemAlert(t('mobileApp.answerReport.copyFailed'), undefined, [{ text: t.bare('gpu.ok') }]);
                },
            );
        };
        openMailDraft(t, draft.link, { label: t.bare('mobileApp.answerReport.copy'), run: copy });
    }, [t, answer, model, demo]);
    return { report, copied };
}
