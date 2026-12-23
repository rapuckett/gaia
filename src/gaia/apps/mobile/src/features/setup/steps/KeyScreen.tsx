// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { formatSize, ltrIn } from '@webui/components/setup/format';
import { FIREWORKS_KEYS_URL, GATEWAY_GUIDE_URL } from '@webui/components/setup/keyLinks';
import { isolate, isolateUnit } from '@webui/i18n/registry';
import type { CloudPriceList } from '@webui/types';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import { GaiaApiError } from '@/api/errors';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { isUsersServerAsk, useActiveModel, useCloudPrices, useCloudProviders, useConnectCloud, useLemonadeTarget, useSendProviderKey } from '@/data';
import { describeHttpFailure, technicalDetail, useLocaleCode, useT, type Translate } from '@/i18n/useT';
import { openLinkFromPress } from '@/platform/openLink';
import { Button, Card, ChoiceList, Ltr, Notice, Spinner, Stack, Row, Text, TextField, type ChoiceOption, FirstLine, Presence } from '@/ui';

import { shortModelName } from '../../new-chat/warmUp';
import { useKeyAccepted } from '../keyAccepted';
import { useConfirmSheet } from '../sheets/ConfirmSheet';
import { SetupHead } from '../SetupHead';
import { SetupFooter } from '../SetupFooter';
import { formatPrice } from './cloudPrice';
import { localSearchModels, localSearchSize } from './localSearch';
import { MarkedRow } from './ModelRows';
import type { PlanScreen } from './planScreens';

type Provider = 'fireworks' | 'amd';

const PROVIDERS: { id: Provider; title: string; note: 'setup.where.fireworksNote' | 'setup.where.amdNote' }[] = [
    { id: 'fireworks', title: 'Fireworks AI', note: 'setup.where.fireworksNote' },
    { id: 'amd', title: 'AMD LLM Gateway', note: 'setup.where.amdNote' },
];

/** The rows shown as choices: the top three, and the model in use when it ranks lower. */
function shownRows(list: CloudPriceList, inUse: string | null) {
    const top = list.models.slice(0, 3);
    const extra = inUse && !top.some((m) => m.model === inUse) ? list.models.find((m) => m.model === inUse) : undefined;
    return extra ? [...top, extra] : top;
}

function openLink(url: string) {
    openLinkFromPress(url);
}

function Prices({ provider, picked, onPick, disabled, inUse }: {
    provider: Provider;
    picked: string | null;
    onPick: (model: string) => void;
    disabled: boolean;
    inUse: string | null;
}) {
    const t = useT();
    const locale = useLocaleCode();
    const prices = useCloudPrices(provider, true);
    if (prices.error) {
        return <Notice tone="danger" message={t('mobileApp.error.pricesFailed')} detail={technicalDetail(prices.error)} />;
    }
    const list = prices.data;
    if (!list) {
        return (
            <Row align="start" gap="sm">
                <FirstLine role="caption">
                    <Spinner size="sm" />
                </FirstLine>
                <Text role="caption" tone="secondary">{t('settings.price.loading')}</Text>
            </Row>
        );
    }
    if (list.models.length === 0) {
        // The note is the server's own text, so it keeps its own direction on a line of its own.
        return (
            <Stack gap="xs">
                <Text role="caption" tone="secondary">{t('settings.price.unknownSentence')}</Text>
                {list.note ? <Text role="caption" tone="secondary" dir="auto">{list.note}</Text> : null}
            </Stack>
        );
    }
    const rows = shownRows(list, inUse);
    const chosen = picked ?? rows[0]?.model;
    const options: ChoiceOption[] = rows.map((m, i) => ({
        value: m.model,
        label: ltrIn(locale, m.name) + (i === 0 ? ` · ${t('settings.price.default')}` : ''),
        description: [m.note, ltrIn(locale, formatPrice(m.price, t))].filter(Boolean).join(' · '),
    }));
    return (
        <Stack gap="sm" testID="key-prices">
            <Text role="label" weight="semibold">{t('settings.price.pickLegend')}</Text>
            <ChoiceList options={options} value={chosen} onChange={disabled ? () => undefined : onPick} accessibilityLabel={t('settings.model.prices')} />
            <Text role="caption" tone="secondary">{t('settings.price.payProvider')}</Text>
            {list.source ? <Text role="caption" tone="muted" dir="ltr">{list.source}</Text> : null}
        </Stack>
    );
}

function GetAKey({ provider }: { provider: Provider }) {
    const t = useT();
    if (provider === 'amd') {
        return <Button variant="ghost" label={t('setup.key.gatewayHelp')} onPress={() => openLink(GATEWAY_GUIDE_URL)} />;
    }
    return (
        <Card>
            <Stack gap="sm">
                <Text role="ui" weight="medium">{t('setup.key.getOne')}</Text>
                <Button variant="ghost" wrap label={t('setup.key.step1')} onPress={() => openLink(FIREWORKS_KEYS_URL)} />
                <Text role="label" tone="secondary">{t('setup.key.step2')}</Text>
                <Text role="label" tone="secondary">{t('setup.key.step3')}</Text>
            </Stack>
        </Card>
    );
}

function refusedByPc(error: unknown): boolean {
    return error instanceof GaiaApiError && error.status === 403;
}

function ConnectError({ error, t }: { error: unknown; t: Translate }) {
    if (refusedByPc(error)) return <Notice tone="info" message={t('setup.plan.pcOnly')} testID="key-pc-only" />;
    return <Notice tone="danger" message={describeHttpFailure(error, t).text} detail={describeHttpFailure(error, t).detail} />;
}

/**
 * Connect a cloud provider with a key typed here, or with the one the PC already holds, and setup goes on
 * to the run. The key lives only in its field until sent, and the field clears on every send. When the PC
 * refuses a typed key from this phone (403), the field turns read-only with "Change this on the PC".
 */
export const KeyScreen: PlanScreen = ({ ctx, close }) => {
    const t = useT();
    const providers = useCloudProviders();
    const usersServer = useLemonadeTarget().data?.source === 'config';
    const connect = useConnectCloud();
    const { ask, sheet } = useConfirmSheet();
    const sendKey = useSendProviderKey();
    const [key, setKey] = useState('');
    const [keyError, setKeyError] = useState<unknown>(null);
    const [chosen, setChosen] = useState<Provider | null>(null);
    const [picked, setPicked] = useState<string | null>(null);

    // A cloud setup also sets up memory and document search here; null follows the saved skips.
    const [localPick, setLocalPick] = useState<boolean | null>(null);
    const localModels = localSearchModels(ctx.plan);
    const localSearch = localPick ?? !(localModels.length > 0 && localModels.every((e) => e.skipped));
    const localSize = localSearchSize(ctx.plan, localModels);

    const infoOf = (id: Provider) => providers.data?.providers.find((p) => p.id === id);
    const active = useActiveModel().data;
    const choice: Provider = chosen ?? (active?.provider === 'amd' ? 'amd' : 'fireworks');
    const info = infoOf(choice);
    const blocked = (id: Provider) => !!infoOf(id)?.blocked;
    const gatewayDown = infoOf('amd')?.network?.reachable === false;
    // The gateway is for AMD's network: hidden once it is known not to answer, unless already chosen.
    const gatewayShown = !gatewayDown || choice === 'amd';
    const unavailable = (id: Provider) => blocked(id) || (id === 'amd' && gatewayDown);
    const connected = !!info?.configured;
    const keyRefused = refusedByPc(keyError) || refusedByPc(connect.error);
    const busy = connect.isPending || sendKey.isPending;
    const keyMissing = !(connected || usersServer || !!key.trim());
    const canConnect = !unavailable(choice);
    const inUse = active?.provider === choice ? active.model : null;
    const shownPick = picked ?? inUse;
    // Same rule as the desktop's "Found a key in your environment" line.
    const envKey = info?.key_source === 'environment' && !usersServer && !key ? info : undefined;
    const choiceName = PROVIDERS.find((p) => p.id === choice)?.title ?? '';
    const typeFirst = useTypeFirst(key, choiceName ? t('formNeed.apiKey', { name: choiceName }) : t('formNeed.apiKeyAny'));
    const keyField = useRef<ComponentRef<typeof TextInput>>(null);

    const options: ChoiceOption[] = PROVIDERS.filter((p) => p.id !== 'amd' || gatewayShown).map((p) => ({
        value: p.id,
        label: p.title,
        description: blocked(p.id) ? t('settings.privacy.localOnlyBlocked') : unavailable(p.id) ? t('setup.key.gatewayOff') : t(p.note),
    }));

    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    /** The PC's own Lemonade Server lacks the provider: nothing is added there until the person says yes here. */
    const askToAddToServer = () =>
        ask({
            title: t('settings.key.serverAskTitle', { name: choiceName }),
            body: [t('setup.key.serverAskShort', { name: choiceName })],
            confirmLabel: t('setup.key.serverAskConfirm'),
            cancelLabel: t('modelMenu.cancel'),
        });

    const attempt = (typed: string, allowServerChange: boolean) => {
        const yes = allowServerChange ? { allowServerChange } : {};
        const run = (keySent: boolean) =>
            connect.mutate(
                {
                    provider: choice, wanted: shownPick, wantedName: shownPick ? shortModelName(shownPick) : undefined, keySent,
                    skips: localModels.filter((e) => e.skipped === localSearch).map((e) => ({ id: e.id, skipped: !localSearch })),
                    ...yes,
                },
                {
                    onSuccess: () => {
                        useKeyAccepted.getState().set(true);
                        ctx.startedRun();
                    },
                    onError: (err) => {
                        if (allowServerChange || !isUsersServerAsk(err)) return;
                        void askToAddToServer().then((ok) => {
                            if (!ok || !mounted.current) return;
                            connect.reset();
                            attempt(typed, true);
                        });
                    },
                },
            );
        if (!typed) return run(false);
        sendKey.send(choice, typed, { onWaiting: () => undefined, stopped: () => !mounted.current, ...yes }).then(
            () => mounted.current && run(true),
            (err: unknown) => {
                if (!mounted.current) return;
                if (!allowServerChange && isUsersServerAsk(err)) {
                    // The key waits only in this closure while the question is up.
                    void askToAddToServer().then((ok) => ok && mounted.current && attempt(typed, true));
                    return;
                }
                setKeyError(err);
            },
        );
    };

    const go = () => {
        if (keyMissing) {
            typeFirst.flag();
            keyField.current?.focus();
            return;
        }
        const typed = usersServer ? '' : key.trim();
        setKey('');
        setKeyError(null);
        connect.reset();
        attempt(typed, false);
    };

    return (
        <Stack gap="md" testID="key-screen">
            <SetupHead title={t('setup.key.title')} eyes={{ phase: 'wait' }} />
            {providers.error ? <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(providers.error, t).text} detail={describeHttpFailure(providers.error, t).detail} /></Presence> : null}
            <ChoiceList
                options={options}
                value={choice}
                accessibilityLabel={t('setup.key.provider')}
                onChange={(v) => {
                    if (busy || unavailable(v as Provider)) return;
                    setChosen(v as Provider);
                    setPicked(null);
                    setKey('');
                    setKeyError(null);
                    connect.reset();
                }}
            />
            {gatewayDown && gatewayShown ? (
                <Button variant="ghost" label={t('setup.key.checkAgain')} disabled={providers.isFetching} onPress={() => void providers.refetch()} />
            ) : null}
            {blocked(choice) ? (
                <Presence show kind="height"><Notice tone="warning" message={t('settings.privacy.localOnlyBlocked')} /></Presence>
            ) : (
                <>
                    {usersServer ? null : <GetAKey provider={choice} />}
                    <Text role="caption" tone="muted">{t('setup.models.cloudNote')}</Text>
                    <Prices provider={choice} picked={shownPick} onPick={setPicked} disabled={busy} inUse={inUse} />
                    {localModels.length > 0 ? (
                        <MarkedRow
                            kind="checkbox"
                            checked={localSearch}
                            disabled={busy || ctx.locked}
                            label={t('setup.key.localSearch')}
                            description={t(localSearch ? 'setup.key.localSearchOn' : 'setup.key.localSearchOff')}
                            name={<Text weight="medium">{t('setup.key.localSearch')}</Text>}
                            chips={localSize != null ? <Ltr>{formatSize(localSize)}</Ltr> : undefined}
                            onPress={() => setLocalPick(!localSearch)}
                        >
                            <Text role="caption" tone="secondary" testID="key-local-search-note">{t(localSearch ? 'setup.key.localSearchOn' : 'setup.key.localSearchOff')}</Text>
                        </MarkedRow>
                    ) : null}
                </>
            )}
            {usersServer ? null : (
                <Stack gap="xs">
                    <TextField
                        label={t('setup.key.labelFor', { provider: PROVIDERS.find((p) => p.id === choice)?.title ?? '' })}
                        value={key}
                        onChangeText={setKey}
                        placeholder={connected ? t.bare('setup.key.placeholder') : t.bare('setup.key.placeholderNew')}
                        accessibilityHint={connected ? t('setup.key.placeholder') : t('setup.key.placeholderNew')}
                        secret
                        disabled={keyRefused || busy}
                        inputRef={keyField}
                        error={typeFirst.error}
                        errorTone={typeFirst.tone}
                        testID="key-field"
                    />
                </Stack>
            )}
            <Text role="caption" tone="secondary">{usersServer ? t('setup.key.usersServer') : t('setup.key.where')}</Text>
            {envKey ? (
                <Text role="caption" tone="secondary" testID="key-env-found">
                    {envKey.env_var
                        ? t('mobileApp.setup.key.foundEnv', { name: isolateUnit(choiceName), variable: isolate(envKey.env_var, 'ltr') })
                        : t('mobileApp.setup.key.foundEnvUnnamed', { name: isolateUnit(choiceName) })}
                </Text>
            ) : null}
            {busy ? <Text role="caption" tone="secondary">{t('setup.key.testing')}</Text> : null}
            {keyError ? <ConnectError error={keyError} t={t} /> : connect.error && !isUsersServerAsk(connect.error) ? <ConnectError error={connect.error} t={t} /> : null}
            <SetupFooter>
                <Button variant="secondary" label={t('setup.back')} disabled={busy} onPress={close} />
                <Button
                    variant="primary"
                    label={t('setup.key.connect')}
                    busy={busy}
                    disabled={ctx.locked || busy || !canConnect}
                    onPress={go}
                />
            </SetupFooter>
            {sheet}
        </Stack>
    );
};
