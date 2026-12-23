// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { FileDown, Loader2 } from 'lucide-react';
import { useT } from '../i18n/useT';
import { useAnnounce } from './LiveAnnouncer';
import * as api from '../services/api';
import { watchDownload, type DownloadNotice } from '../utils/watchDownload';
import { failureRecordId } from '../utils/streamErrors';

export function namesFailureRecord(text: string): boolean {
    return failureRecordId(text) !== null;
}

function errorText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** Where each surface puts the report button, and how it styles it. */
export interface ReportClasses {
    root: string;
    button: string;
    hint: string;
    error: string;
}

/**
 * Writes the troubleshooting report on this PC and hands it to the browser's
 * save. *failedKey* words the error when that fails.
 */
export function useSaveReport(failedKey: 'setup.logs.reportFailed' | 'logs.saveAllFailed') {
    const t = useT();
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<DownloadNotice | null>(null);
    useAnnounce(notice?.text ?? null);
    const stopWatching = useRef<(() => void) | null>(null);
    useEffect(() => () => stopWatching.current?.(), []);
    const [error, setError] = useState<string | null>(null);

    const save = useCallback(async () => {
        setSaving(true);
        setError(null);
        setNotice(null);
        stopWatching.current?.();
        try {
            const report = await api.createSetupReport();
            const blob = await api.fetchSetupReport(report.name);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = report.name;
            a.click();
            // Later, not now: the desktop app's save dialog reads the URL after the click.
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
            stopWatching.current = watchDownload(report.name, t, setNotice);
        } catch (err) {
            setError(t(failedKey, { error: errorText(err) }));
        } finally {
            setSaving(false);
        }
    }, [t, failedKey]);

    return { saving, notice, error, save };
}

/**
 * Saves one troubleshooting report: setup's record, GAIA's logs, the saved
 * model-failure records and this PC's details. It is written on this PC and
 * handed to the browser's save; nothing is sent anywhere.
 */
export function TroubleshootingReport({ classes, note }: { classes: ReportClasses; note?: string }) {
    const t = useT();
    const { saving, notice, error, save } = useSaveReport('setup.logs.reportFailed');

    return (
        <div className={classes.root}>
            <button type="button" className={classes.button} onClick={() => void save()} disabled={saving}>
                {saving ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <FileDown size={13} aria-hidden="true" />}
                <span>{t('setup.logs.report')}</span>
            </button>
            {note && <span className={classes.hint}>{note}</span>}
            {notice && <p className={notice.ok ? classes.hint : classes.error} role={notice.ok ? 'status' : 'alert'}>{notice.text}</p>}
            {error && <p className={classes.error} role="alert">{error}</p>}
        </div>
    );
}
