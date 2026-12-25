// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import * as api from '../../services/api';
import { useT } from '../../i18n/useT';
import { Presence } from '../motion';
import { NeedLine, needProps, useFormNeeds } from '../FormNeed';

const reason = (err: unknown) =>
    err instanceof api.ApiError ? err.detail || err.message : err instanceof Error ? err.message : String(err);

/** Models another Lemonade on this PC downloaded: GAIA's own server keeps its models there, so they aren't fetched again. */
export function ModelsFolderForm({ folder, onChanged }: { folder: string | null; onChanged: () => void }) {
    const t = useT();
    const [open, setOpen] = useState(!!folder);
    const [path, setPath] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const needs = useFormNeeds();
    const native = window.gaiaAPI?.dialog;

    const use = async (chosen: string | null) => {
        setBusy(true);
        setError(null);
        try {
            await api.chooseSetupModelsFolder(chosen);
            onChanged();
            setPath('');
        } catch (err) {
            setError(reason(err));
        } finally {
            setBusy(false);
        }
    };
    const browse = () => {
        native?.pickFolder().then(
            (picked) => { if (picked) void use(picked); },
            (err: unknown) => setError(reason(err)),
        );
    };

    return (
        <div className="setup-other-server">
            <button type="button" className="setup-log-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="setup-models-folder">
                <ChevronRight size={13} className={open ? 'is-open' : ''} aria-hidden="true" /> {t('setup.modelsFolder.title')}
            </button>
            {open && (
                <form id="setup-models-folder" className="setup-lemonade" aria-label={t.bare('setup.modelsFolder.title')} onSubmit={(e) => {
                    e.preventDefault();
                    if (!needs.check([{ id: 'setup-models-path', missing: !path.trim(), message: t('formNeed.modelsFolder') }])) return;
                    void use(path.trim());
                }}>
                    {folder ? (
                        <div className="model-input-row">
                            <p className="setup-choice-note">
                                {t('setup.modelsFolder.using')} <bdi dir="ltr">{folder}</bdi>
                            </p>
                            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void use(null)}>
                                {busy && <Loader2 size={13} className="spin" />} {t('setup.modelsFolder.reset')}
                            </button>
                        </div>
                    ) : (
                        <>
                            <p className="setup-choice-note">{t('setup.modelsFolder.note')}</p>
                            <div className="model-input-row">
                                <input
                                    type="text"
                                    id="setup-models-path"
                                    className="model-input"
                                    dir="ltr"
                                    placeholder={t.bare('setup.modelsFolder.example')}
                                    value={path}
                                    onChange={(e) => { setPath(e.target.value); setError(null); }}
                                    disabled={busy}
                                    spellCheck={false}
                                    autoCapitalize="off"
                                    autoCorrect="off"
                                    aria-label={t.bare('setup.modelsFolder.path')}
                                    {...needProps('setup-models-path', needs.line('setup-models-path', !path.trim()))}
                                />
                                {native && (
                                    <button type="button" className="btn-secondary" disabled={busy} onClick={browse}>
                                        {t('setup.modelsFolder.browse')}
                                    </button>
                                )}
                                <button type="submit" className="btn-primary" disabled={busy}>
                                    {busy && <Loader2 size={13} className="spin" />} {t('setup.modelsFolder.use')}
                                </button>
                            </div>
                            <NeedLine id="setup-models-path" message={needs.line('setup-models-path', !path.trim())} />
                        </>
                    )}
                    <Presence show={!!error} kind="height">{error ? <p className="setup-error" role="alert">{error}</p> : null}</Presence>
                </form>
            )}
        </div>
    );
}
