// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useRef, useState } from 'react';

import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { useChooseModelsFolder } from '@/data';
import { PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Button, Disclosure, Ltr, Notice, Stack, Text, TextField, Presence } from '@/ui';

/** Dev scenes: the form opened with this path typed (a /Users/Shared/GAIA demo/… one), and Use this folder pressed on arrival when `submit`. */
export const SeedModelsFolder = createContext<{ path?: string; submit?: boolean } | null>(null);

/** The PC turned this phone away (403), or a PC without the route (405). */
function refusedByPc(err: unknown): boolean {
    return err instanceof GaiaApiError && (err.status === 403 || err.status === 405);
}

/**
 * webui's `ModelsFolderForm`: models another Lemonade on the PC downloaded, so GAIA's own server keeps its models
 * there and doesn't fetch them again. The PC's Choose folder opens a file dialog there, so the phone takes the
 * folder's path typed; the PC checks it as it checks its own.
 */
export function ModelsFolderForm({ folder }: { folder: string | null }) {
    const t = useT();
    const seed = useContext(SeedModelsFolder);
    const routeRefused = useDeviceRefused('POST', ENDPOINTS.setupModelsFolder);
    const choose = useChooseModelsFolder();
    const [open, setOpen] = useState(!!folder || seed != null);
    const [path, setPath] = useState(seed?.path ?? '');
    const busy = choose.isPending;
    const error = choose.error;

    const apply = (chosen: string | null) => {
        choose.reset();
        choose.mutate(chosen, { onSuccess: () => setPath('') });
    };
    const submit = () => {
        if (path.trim() && !busy) apply(path.trim());
    };

    const seededSubmit = useRef(!!seed?.submit);
    useEffect(() => {
        if (!seededSubmit.current) return;
        seededSubmit.current = false;
        submit();
        // Once, on arrival, for a dev scene.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The PC's own words on why it can't use the folder go on the detail line, under our sentence.
    const failure = !error || refusedByPc(error)
        ? null
        : error instanceof GaiaApiError && error.status === 422
          ? { text: t('mobileApp.settings.modelActionFailed'), detail: error.detail || undefined }
          : describeHttpFailure(error, t);

    return (
        <Disclosure title={t('setup.modelsFolder.title')} open={open} onToggle={() => setOpen((o) => !o)} headerTestID="models-folder-toggle">
            <Stack gap="sm" testID="check-models-folder">
                {routeRefused || refusedByPc(error) ? (
                    <PcOnlyNotice testID="check-models-folder-pc-only" />
                ) : folder ? (
                    <>
                        <Stack gap="xs">
                            <Text role="caption" tone="secondary">{t('setup.modelsFolder.using')}</Text>
                            <Ltr>{folder}</Ltr>
                        </Stack>
                        <Button label={t('setup.modelsFolder.reset')} busy={busy} disabled={busy} onPress={() => apply(null)} testID="models-folder-reset" />
                    </>
                ) : (
                    <>
                        <Text role="caption" tone="secondary">{t('setup.modelsFolder.note')}</Text>
                        <TextField
                            value={path}
                            onChangeText={(v) => {
                                setPath(v);
                                choose.reset();
                            }}
                            label={t('setup.modelsFolder.path')}
                            placeholder={t.bare('setup.modelsFolder.example')}
                            literal
                            returnKeyType="go"
                            onSubmitEditing={submit}
                            disabled={busy}
                            testID="models-folder-path"
                        />
                        <Button label={t('setup.modelsFolder.use')} variant="primary" busy={busy} disabled={busy || !path.trim()} onPress={submit} testID="models-folder-use" />
                    </>
                )}
                {failure ? <Presence show kind="height"><Notice tone="danger" message={failure.text} detail={failure.detail} testID="models-folder-error" /></Presence> : null}
            </Stack>
        </Disclosure>
    );
}
