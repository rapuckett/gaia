// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { useCallback } from 'react';
import { Alert, Linking, Platform } from 'react-native';

import { useT } from '@/i18n/useT';

import { answerReport } from './reportAnswer';

/** "Report this answer": a draft in the person's own mail app, or the report to copy when the phone has none. */
export function useReportAnswer(answer: string, model: string | null | undefined): () => void {
    const t = useT();
    return useCallback(() => {
        const report = answerReport(t, answer, model, Constants.expoConfig?.version);
        const copy = () => {
            Clipboard.setStringAsync(report.text).catch((err: unknown) => {
                console.error('Copying an answer report failed', err);
                Alert.alert(t('mobileApp.answerReport.copyFailed'));
            });
        };
        Linking.openURL(report.link).catch((err: unknown) => {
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
}
