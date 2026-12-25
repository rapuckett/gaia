// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import * as api from '../../services/api';
import { dateLocale, useT, type Translate } from '../../i18n/useT';
import { keepTogether } from '../../i18n/registry';
import { formatPrice } from './cloudPrice';
import type { CloudPriceList } from '../../types';

interface Props {
    provider: string;
    limit?: number;
    /** With `onPick`, each row is a choice; null shows the provider's top pick as chosen. */
    picked?: string | null;
    onPick?: (model: string) => void;
    pickDisabled?: boolean;
    /** Told the row shown as chosen when nothing is picked (null with no priced rows), once per load. */
    onDefault?: (model: string | null) => void;
    /** Show nothing rather than a failed load or an empty list. */
    quiet?: boolean;
}

/** The name a provider's price line carries; the backend's own line is English. */
const PRICE_SOURCE_NAMES: Record<string, string> = { fireworks: 'Fireworks' };

/** "{name} list price", with the date the backend's line says it was checked, written for the interface language. */
function sourceLine(source: string, name: string, t: Translate): string {
    const checked = /checked (\d{4}-\d{2}-\d{2})/.exec(source)?.[1];
    const when = checked ? new Date(`${checked}T00:00:00Z`) : null;
    if (!when || isNaN(when.getTime())) return t('settings.price.source', { name });
    const date = new Intl.DateTimeFormat(dateLocale(t), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(when);
    return t('settings.price.sourceChecked', { name, date: keepTogether(date) });
}

/** A provider's list prices, shown before it is connected or a model is picked. */
export function CloudPrices({ provider, limit, picked = null, onPick, pickDisabled = false, onDefault, quiet = false }: Props) {
    const t = useT();
    const [list, setList] = useState<CloudPriceList | null>(null);
    const [error, setError] = useState<string | null>(null);
    const defaultTo = useRef(onDefault);
    defaultTo.current = onDefault;

    useEffect(() => {
        let live = true;
        setList(null);
        setError(null);
        defaultTo.current?.(null);
        api.getCloudPrices(provider)
            .then((l) => {
                if (!live) return;
                setList(l);
                defaultTo.current?.(l.models[0]?.model ?? null);
            })
            .catch((err) => { if (live) setError(err instanceof Error ? err.message : String(err)); });
        return () => { live = false; };
    }, [provider]);

    if (quiet && (error || list?.models.length === 0)) return null;
    if (error) return <p className="settings-error" role="alert">{t('settings.price.loadFailed', { reason: error })}</p>;
    if (!list) return <p className="settings-hint"><Loader2 size={13} className="spin" /> {t('settings.price.loading')}</p>;
    // No prices known (the gateway's are set by whoever runs it): nothing to show.
    if (list.models.length === 0) return null;
    const top = limit ? list.models.slice(0, limit) : list.models;
    // A pick beyond the top rows (the model in use) stays in view.
    const extra = picked ? list.models.find((m) => m.model === picked && !top.includes(m)) : undefined;
    const shown = extra ? [...top, extra] : top;
    // The list comes ranked: its first row is the model GAIA uses unless another is picked.
    const chosen = picked ?? shown[0]?.model;
    const pickable = onPick !== undefined;
    return (
        <div className="cloud-prices" aria-label={t('settings.model.prices')}>
            {pickable && <p className="cloud-prices-legend" id="cloud-prices-legend">{t('settings.price.pickLegend')}</p>}
            <ul className={`cloud-prices-list${pickable ? ' is-pickable' : ''}`} role={pickable ? 'radiogroup' : undefined} aria-labelledby={pickable ? 'cloud-prices-legend' : undefined}>
                {shown.map((m, i) => {
                    const name = (
                        <span className="cloud-prices-name">
                            <bdi>{m.name}</bdi>
                            {i === 0 && pickable && <span className="cloud-prices-default"> · {t('settings.price.default')}</span>}
                            {m.note && <span className="cloud-prices-note"> · <bdi>{m.note}</bdi></span>}
                        </span>
                    );
                    return (
                        <li key={m.model} className={pickable && chosen === m.model ? 'is-chosen' : undefined}>
                            {pickable ? (
                                <label className="cloud-prices-pick">
                                    <input type="radio" name={`cloud-model-${provider}`} value={m.model} checked={chosen === m.model} disabled={pickDisabled} onChange={() => onPick(m.model)} />
                                    {name}
                                </label>
                            ) : name}
                            <span className="cloud-prices-price">{formatPrice(m.price, t)}</span>
                        </li>
                    );
                })}
            </ul>
            <span className="settings-hint">{t('settings.price.payProvider')}</span>
            {list.source && <span className="settings-hint">{sourceLine(list.source, PRICE_SOURCE_NAMES[provider] ?? provider, t)}</span>}
        </div>
    );
}
