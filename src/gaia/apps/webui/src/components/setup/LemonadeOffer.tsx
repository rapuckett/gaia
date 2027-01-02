// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import * as api from '../../services/api';
import { lemonadeKeyRejected } from '../../utils/lemonade';
import { useT } from '../../i18n/useT';
import { isolate, keepUrlTogether, type MessageKey } from '../../i18n/registry';
import { NeedLine, needProps, useFormNeeds } from '../FormNeed';
import type { LemonadeFound, LemonadeTarget } from '../../types';
import { SetupFooter } from './SetupFooter';
import { SetupAlert } from './SetupAlert';
import { CopyPre } from './CopyPre';

const OFFERED: ReadonlyArray<LemonadeFound['status']> = ['ok', 'needs_key', 'too_old'];

/**
 * First run on a PC that already runs Lemonade: offer it, so GAIA does not
 * install a second server and a second copy of every model.
 */
export function ExistingLemonadeOffer({ onChosen, onNothingToOffer, onFound, canInstallOwn = true, runningVersion }: {
    onChosen: (mode: 'external' | 'gaia') => void;
    onNothingToOffer?: () => void;
    onFound?: (found: LemonadeFound) => void;
    canInstallOwn?: boolean;
    runningVersion?: string | null;
}) {
    const t = useT();
    const [offer, setOffer] = useState<{ target: LemonadeTarget; found: LemonadeFound } | null>(null);
    const [checkError, setCheckError] = useState<string | null>(null);
    // Something answered the connection but not the question: "couldn't tell", not "none".
    const [unchecked, setUnchecked] = useState<string[]>([]);
    const [checking, setChecking] = useState(false);
    const [key, setKey] = useState('');
    const [needsKey, setNeedsKey] = useState(false);
    const [more, setMore] = useState(false);
    const [busy, setBusy] = useState<'external' | 'gaia' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [chosen, setChosen] = useState<'external' | 'gaia' | null>(null);
    // GAIA's own runs the version GAIA is tested with, so it is the one preselected.
    const [pick, setPick] = useState<'external' | 'gaia'>('gaia');
    const needs = useFormNeeds();

    const live = useRef(true);
    const detect = useCallback(async () => {
        setCheckError(null);
        try {
            const target = await api.getLemonadeTarget();
            if (!target.offer) {
                onNothingToOffer?.();
                return;
            }
            setChecking(true);
            const { found, unchecked: missed = [] } = await api.detectLemonade();
            if (!live.current) return;
            setUnchecked(found ? [] : missed);
            if (found && OFFERED.includes(found.status)) {
                setOffer({ target, found });
                onFound?.(found);
                setNeedsKey(found.status === 'needs_key');
                if (found.status === 'too_old') onNothingToOffer?.();
            } else if (missed.length === 0) {
                onNothingToOffer?.();
            }
            // Unanswered or failed: the user decides, so GAIA's own isn't installed beside theirs.
        } catch (err) {
            if (live.current) setCheckError(err instanceof Error ? err.message : String(err));
        } finally {
            if (live.current) setChecking(false);
        }
    }, [onNothingToOffer, onFound]);

    useEffect(() => {
        live.current = true;
        void detect();
        return () => { live.current = false; };
    }, [detect]);

    const choose = useCallback(async (mode: 'external' | 'gaia') => {
        if (!offer) return;
        setBusy(mode);
        setError(null);
        try {
            await api.setLemonadeTarget(mode === 'external'
                ? { mode, base_url: offer.found.url, api_key: key.trim() || undefined }
                : { mode });
            setKey('');
            setChosen(mode);
            onChosen(mode);
        } catch (err) {
            if (lemonadeKeyRejected(err)) setNeedsKey(true);
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(null);
        }
    }, [offer, key, onChosen]);

    if (checkError || unchecked.length > 0) {
        return (
            <>
                <p className="setup-hint">
                    {checkError ? t('setup.offer.checkFailed') : t('setup.offer.noAnswer', { url: unchecked.join(', ') })}
                </p>
                {checkError && (
                    <details className="dl-details setup-card-more">
                        <summary><ChevronRight size={14} className="setup-card-chevron" aria-hidden="true" />{t('setup.progress.details')}</summary>
                        <CopyPre text={checkError} />
                    </details>
                )}
                <SetupFooter>
                    <button type="button" className="btn-secondary" disabled={checking} onClick={() => void detect()}>
                        {checking && <Loader2 size={13} className="spin" />} {t('setup.offer.checkAgain')}
                    </button>
                    {/* Only before GAIA's own server starts: after, it is already running. */}
                    {onNothingToOffer && canInstallOwn && (
                        <button type="button" className="btn-primary" disabled={checking} onClick={onNothingToOffer}>
                            {t('setup.offer.useOwn')}
                        </button>
                    )}
                </SetupFooter>
            </>
        );
    }
    if (!offer) {
        return checking ? (
            <p className="setup-hint" role="status">
                <Loader2 size={13} className="spin" aria-hidden="true" /> {t('setup.offer.looking')}
            </p>
        ) : null;
    }
    const { target, found } = offer;
    if (chosen) {
        return (
            <p className="setup-hint" role="status">
                {chosen === 'external' ? t('setup.offer.usingYours', { url: found.url }) : t('setup.offer.usingOwn')}
            </p>
        );
    }
    if (found.status === 'too_old') {
        // Nothing for the user to do: setup carries on with GAIA's own, and theirs is left alone.
        return (
            <p className="setup-hint" role="status">
                {t('setup.offer.tooOld')}
                {runningVersion && (
                    <span className="setup-choice-note">{t('settings.setup.serverOwn')} <bdi dir="ltr">{runningVersion}</bdi></span>
                )}
                <span className="setup-choice-note">
                    {t('settings.setup.serverYours')} <bdi dir="ltr">{found.version && `${found.version} · `}{found.url}</bdi>
                </span>
            </p>
        );
    }
    const options: Array<{ mode: 'gaia' | 'external'; title: MessageKey; note: MessageKey }> = [
        { mode: 'gaia', title: 'setup.offer.useOwn', note: 'setup.offer.ownNote' },
        { mode: 'external', title: 'setup.offer.useMine', note: 'setup.offer.mineNote' },
    ];
    return (
        <form id="setup-lemonade-form" className="setup-lemonade" aria-label={t('setup.offer.label')} onSubmit={(e) => {
            e.preventDefault();
            const wantsKey = pick === 'external' && needsKey;
            if (!needs.check([{ id: 'setup-lemonade-key', missing: wantsKey && !key.trim(), message: t('formNeed.lemonadeKey') }])) return;
            void choose(pick);
        }}>
            <fieldset className="setup-choices" disabled={!!busy}>
                <legend className="setup-choice-title">{t('setup.offer.title')}</legend>
                {options.map((o) => (
                    <label key={o.mode} className={`setup-choice${pick === o.mode ? ' is-active' : ''}`}>
                        <input type="radio" name="setup-server" value={o.mode} checked={pick === o.mode} onChange={() => { setPick(o.mode); setError(null); }} />
                        <span>
                            <span className="setup-choice-title">
                                {t(o.title)}
                                {o.mode === 'gaia' && <span className="setup-choice-tag">{t('setup.offer.recommended')}</span>}
                            </span>
                            <span className="setup-choice-note">{t(o.note)}</span>
                        </span>
                    </label>
                ))}
            </fieldset>
            <button type="button" className="setup-log-toggle setup-offer-more" onClick={() => setMore((m) => !m)} aria-expanded={more} aria-controls="setup-offer-detail">
                <ChevronRight size={13} className={more ? 'is-open' : ''} aria-hidden="true" /> {t('setup.offer.whatGaiaDoes')}
            </button>
            {more && (
                <div id="setup-offer-detail">
                    <p className="setup-choice-note"><bdi dir="ltr">Lemonade{found.version ? ` ${found.version}` : ''} · {found.url}</bdi></p>
                    <p className="setup-choice-note">{t('setup.offer.whatGaiaDoesText')}</p>
                </div>
            )}
            {pick === 'external' && needsKey && (
                <input
                    id="setup-lemonade-key"
                    className="settings-input"
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder={t('setup.offer.keyPlaceholder')}
                    aria-label={t('setup.offer.keyLabel')}
                    {...needProps('setup-lemonade-key', needs.line('setup-lemonade-key', !key.trim()))}
                />
            )}
            {pick === 'external' && needsKey && <NeedLine id="setup-lemonade-key" message={needs.line('setup-lemonade-key', !key.trim())} />}
            {/* A rejected key names the setting it came from; say what to do instead. */}
            {error && (needsKey && pick === 'external'
                ? <p className="setup-error" role="alert">{t('setup.offer.keyRejected')}</p>
                : <SetupAlert text={error} />)}
            <SetupFooter>
                <button type="submit" form="setup-lemonade-form" className="btn-primary" disabled={!!busy}>
                    {busy && <Loader2 size={13} className="spin" />} {t('setup.continue')}
                </button>
            </SetupFooter>
        </form>
    );
}

/** A Lemonade on another PC, or on a port setup doesn't look at: its address and key, typed in. */
export function OtherServerForm({ onChosen }: { onChosen: () => void }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const [url, setUrl] = useState('');
    const [key, setKey] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [keyAsked, setKeyAsked] = useState(false);
    const needs = useFormNeeds();
    const connect = async () => {
        setBusy(true);
        setError(null);
        try {
            await api.setLemonadeTarget({ mode: 'external', base_url: url.trim(), api_key: key.trim() || undefined });
            onChosen();
        } catch (err) {
            setKeyAsked(lemonadeKeyRejected(err));
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="setup-other-server">
            <button type="button" className="setup-log-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="setup-other-server">
                <ChevronRight size={13} className={open ? 'is-open' : ''} aria-hidden="true" /> {t('setup.offer.otherServer')}
            </button>
            {open && (
                <form id="setup-other-server" className="setup-lemonade" aria-label={t.bare('setup.offer.otherServer')} onSubmit={(e) => {
                    e.preventDefault();
                    if (!needs.check([{ id: 'setup-other-url', missing: !url.trim(), message: t('formNeed.serverUrl', { example: keepUrlTogether(t.bare('setup.offer.addressExample')) }) }])) return;
                    void connect();
                }}>
                    <p className="setup-choice-note">{t('setup.offer.otherServerNote')}</p>
                    <div className="model-input-row">
                        <input
                            type="text"
                            id="setup-other-url"
                            className="model-input"
                            dir="ltr"
                            placeholder={t.bare('setup.offer.addressPlaceholder', { example: isolate(t.bare('setup.offer.addressExample'), 'ltr') })}
                            value={url}
                            onChange={(e) => { setUrl(e.target.value); setError(null); }}
                            disabled={busy}
                            spellCheck={false}
                            autoCapitalize="off"
                            autoCorrect="off"
                            aria-label={t.bare('settings.server.address')}
                            {...needProps('setup-other-url', needs.line('setup-other-url', !url.trim()))}
                        />
                        <input
                            type="password"
                            className="model-input"
                            dir="auto"
                            autoComplete="off"
                            placeholder={t.bare('settings.server.keyOptional')}
                            value={key}
                            onChange={(e) => { setKey(e.target.value); setError(null); }}
                            disabled={busy}
                            aria-label={t.bare('settings.server.key')}
                        />
                        <button type="submit" className="btn-primary" disabled={busy}>
                            {busy && <Loader2 size={13} className="spin" />} {t('setup.offer.connect')}
                        </button>
                    </div>
                    <NeedLine id="setup-other-url" message={needs.line('setup-other-url', !url.trim())} />
                    {error && (keyAsked
                        ? <p className="setup-error" role="alert">{t('setup.offer.keyRejected')}</p>
                        : <SetupAlert text={error} />)}
                </form>
            )}
        </div>
    );
}
