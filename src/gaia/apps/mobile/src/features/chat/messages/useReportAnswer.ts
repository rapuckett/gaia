// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Linking, Platform } from 'react-native';

import { useT } from '@/i18n/useT';

import { answerReport } from './reportAnswer';

const COPIED_MS = 2000;

/** "Report this answer": a draft in the person's own mail app, or the report to copy when the phone has none. `copied` is true for a moment after that copy. */
export function useReportAnswer(answer: string, model: string | null | undefined): { report: () => void; copied: boolean } {
    const t = useT();
    const [copied, setCopied] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current);
        },
        [],
    );
    const report = useCallback(() => {
        const draft = answerReport(t, answer, model, Constants.expoConfig?.version);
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
                    Alert.alert(t('mobileApp.answerReport.copyFailed'));
                },
            );
        };
        Linking.openURL(draft.link).catch((err: unknown) => {
            console.warn('No mail app took the report', err instanceof Error ? err.name : typeof err);
            // react-native-web's Alert shows nothing.
            if (Platform.OS === 'web') {
                if (globalThis.confirm(`${t('mobileApp.answerReport.noMail')}\n\n${t('mobileApp.answerReport.copy')}`)) copy();
                return;
            }
            Alert.alert(t('mobileApp.answerReport.noMail'), undefined, [
                { text: t.bare('msg.editCancel'), style: 'cancel' },
                { text: t.bare('mobileApp.answerReport.copy'), onPress: copy },
            ]);
        });
    }, [t, answer, model]);
    return { report, copied };
}
