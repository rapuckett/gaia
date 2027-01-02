// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { isUsersServerAsk, useAddProvider } from '@/data';
import { keyRefusalText } from '@/features/chat/chatErrors';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Button, Disclosure, Notice, Select, Stack, Text, TextField, Presence, LockGroup } from '@/ui';

import { useConfirmSheet } from '../../../setup/sheets/ConfirmSheet';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { isolate } from './modelText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** webui's `PROVIDER_PRESETS` (settings/AddCloudProvider.tsx); AddCloudProvider.test.ts fails if they drift. */
export const PROVIDER_PRESETS = [
    { id: 'venice', name: 'Venice', baseUrl: 'https://api.venice.ai/api/v1' },
] as const;

const OTHER = 'other';

// Examples of what each field takes; the same in every language, as on the PC.
const EXAMPLE_URL = 'https://api.example.com/v1';
const DEFAULT_HEADER = 'Authorization';
const DEFAULT_PREFIX = 'Bearer ';

/** Dev scenes: the form with this picked and typed (fixture text only), and Add and connect pressed on arrival when `submit`. */
export const SeedAddProvider = createContext<{ choice?: string; name?: string; baseUrl?: string; typed?: string; submit?: boolean } | null>(null);

type Failure = { text: string; detail?: string; fixable?: boolean };

/**
 * webui's `AddCloudProvider`: pick a provider GAIA knows, or any other OpenAI-compatible API by name and address. The PC
 * keeps it only once its key lists models. The key lives only in this form's field and goes only in the request body;
 * it clears once the provider is added, and goes with the form when it closes.
 */
export function AddCloudProvider({ taken, onAdded }: { taken: readonly string[]; onAdded: (id: string, name: string) => void }) {
    const pc = useNeedsPc();
    const t = useT();
    const seed = useContext(SeedAddProvider);
    const presets = PROVIDER_PRESETS.filter((p) => !taken.includes(p.id));
    const [choice, setChoice] = useState<string>(seed?.choice ?? presets[0]?.id ?? OTHER);
    const preset = presets.find((p) => p.id === choice) ?? null;
    const [name, setName] = useState(seed?.name ?? '');
    const [baseUrl, setBaseUrl] = useState(seed?.baseUrl ?? '');
    const [key, setKey] = useState(seed?.typed ?? '');
    const [headerName, setHeaderName] = useState('');
    const [headerPrefix, setHeaderPrefix] = useState('');
    const [moreOpen, setMoreOpen] = useState(false);
    const [failure, setFailure] = useState<Failure | null>(null);
    const [refusedNow, setRefusedNow] = useState(false);
    const routeRefused = useDeviceRefused('POST', ENDPOINTS.providers);
    const adder = useAddProvider();
    const { ask, sheet } = useConfirmSheet();
    const busy = adder.isPending;

    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const ready = !!key.trim() && (!!preset || (!!name.trim() && !!baseUrl.trim()));
    const nameFirst = useTypeFirst(name, t('formNeed.providerName'));
    const urlFirst = useTypeFirst(baseUrl, t('formNeed.providerUrl', { example: isolate(EXAMPLE_URL) }));
    const keyFirst = useTypeFirst(key, preset ? t('formNeed.apiKey', { name: isolate(preset.name) }) : t('formNeed.apiKeyAny'));
    const nameField = useRef<ComponentRef<typeof TextInput>>(null);
    const urlField = useRef<ComponentRef<typeof TextInput>>(null);
    const keyField = useRef<ComponentRef<typeof TextInput>>(null);

    // Marks every empty field and focuses the first in reading order.
    const flagMissing = () => {
        if (!preset && !name.trim()) nameFirst.flag();
        if (!preset && !baseUrl.trim()) urlFirst.flag();
        if (!key.trim()) keyFirst.flag();
        const first = !preset && !name.trim() ? nameField : !preset && !baseUrl.trim() ? urlField : keyField;
        first.current?.focus();
    };

    // Our sentence first; the PC's own words, already free of the key, go on the detail line.
    const report = (err: unknown) => {
        if (!mounted.current) return;
        if (isPcRefusal(err)) {
            setKey('');
            setRefusedNow(true);
            return;
        }
        const refusal = keyRefusalText(err, t);
        if (refusal) {
            setFailure({ text: refusal, fixable: true });
            return;
        }
        if (err instanceof GaiaApiError && (err.status === 409 || err.status === 422)) {
            setFailure({ text: t('mobileApp.settings.modelActionFailed'), detail: err.detail || undefined });
            return;
        }
        setFailure(describeHttpFailure(err, t));
    };

    const submit = (allowServerChange = false) => {
        if (busy) return;
        if (!ready) {
            flagMissing();
            return;
        }
        setFailure(null);
        const header = headerName.trim();
        const shownName = preset ? preset.name : name.trim();
        adder
            .add({
                name: shownName,
                base_url: preset ? preset.baseUrl : baseUrl.trim(),
                api_key: key.trim(),
                // A custom header sends its prefix as typed, so an empty one means the bare key.
                ...(preset ? {} : header ? { auth_header_name: header, auth_header_prefix: headerPrefix } : headerPrefix ? { auth_header_prefix: headerPrefix } : {}),
                ...(allowServerChange ? { allow_server_change: true } : {}),
            })
            .then(
                (r) => {
                    if (!mounted.current) return;
                    setKey('');
                    onAdded(r.id, r.name);
                },
                (err: unknown) => {
                    // The PC's own Lemonade Server lacks it: nothing is added there until the person says yes here.
                    if (!allowServerChange && isUsersServerAsk(err) && mounted.current) {
                        void ask({
                            title: t('settings.key.serverAskTitle', { name: isolate(shownName) }),
                            body: [t('setup.key.serverAskShort', { name: isolate(shownName) })],
                            confirmLabel: t('settings.key.serverAskConfirm'),
                            cancelLabel: t('modelMenu.cancel'),
                        }).then((yes) => yes && mounted.current && submit(true));
                        return;
                    }
                    report(err);
                },
            );
    };

    const seededSubmit = useRef(!!seed?.submit);
    useEffect(() => {
        if (!seededSubmit.current) return;
        seededSubmit.current = false;
        submit();
        // Once, on arrival, for a dev scene.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const options = [...presets.map((p) => ({ value: p.id, label: p.name })), { value: OTHER, label: t('settings.providers.other') }];

    return (
        <Stack gap="sm" testID="add-provider">
            <Text role="label" weight="medium" tone="secondary" accessibilityRole="header">{t('settings.providers.addTitle')}</Text>
            <Text role="caption" tone="muted">{t('settings.providers.addHint')}</Text>
            {routeRefused || refusedNow ? (
                <PcOnlyNotice testID="add-provider-pc-only" />
            ) : (
                <>
                    <Select locked={pc}
                        label={t('settings.providers.choose')}
                        value={choice}
                        options={options}
                        onChange={(v) => {
                            setChoice(v);
                            setFailure(null);
                        }}
                        disabled={busy}
                        testID="add-provider-choice"
                    />
                    <LockGroup locked={pc}>
                        <Stack gap="sm">
                            {preset ? (
                                <Stack gap="xs">
                                    <Text role="label" weight="medium" tone="secondary">{t('settings.providers.address')}</Text>
                                    <Text role="caption" tone="muted" selectable testID="add-provider-address">{isolate(preset.baseUrl)}</Text>
                                </Stack>
                            ) : (
                                <>
                                    <TextField locked={pc}
                                        value={name}
                                        onChangeText={setName}
                                        label={t('settings.providers.name')}
                                        literal
                                        disabled={busy}
                                        returnKeyType="next"
                                        inputRef={nameField}
                                        error={nameFirst.error}
                                        errorTone={nameFirst.tone}
                                        testID="add-provider-name"
                                    />
                                    <TextField locked={pc}
                                        value={baseUrl}
                                        onChangeText={setBaseUrl}
                                        label={t('settings.providers.baseUrl')}
                                        placeholder={EXAMPLE_URL}
                                        url
                                        disabled={busy}
                                        returnKeyType="next"
                                        inputRef={urlField}
                                        error={urlFirst.error}
                                        errorTone={urlFirst.tone}
                                        testID="add-provider-url"
                                    />
                                </>
                            )}
                            <TextField locked={pc}
                                value={key}
                                onChangeText={setKey}
                                label={t('settings.providers.key')}
                                placeholder={t.bare('settings.key.paste')}
                                accessibilityHint={t('settings.key.paste')}
                                secret
                                disabled={busy}
                                returnKeyType="done"
                                onSubmitEditing={() => submit()}
                                inputRef={keyField}
                                error={keyFirst.error}
                                errorTone={keyFirst.tone}
                                testID="add-provider-key"
                            />
                            {/* The PC adds with Lemonade's key only for itself, never for a phone. */}
                            <Text role="caption" tone="muted">{t('mobileApp.settings.providers.keyOnPc')}</Text>
                            {!preset ? (
                                <Disclosure title={t('settings.providers.advanced')} open={moreOpen} onToggle={() => setMoreOpen((o) => !o)} headerTestID="add-provider-advanced">
                                    <Stack gap="sm">
                                        <Text role="caption" tone="muted">{t('settings.providers.advancedHint')}</Text>
                                        <TextField locked={pc}
                                            value={headerName}
                                            onChangeText={setHeaderName}
                                            label={t('settings.providers.headerName')}
                                            placeholder={DEFAULT_HEADER}
                                            literal
                                            disabled={busy}
                                            testID="add-provider-header-name"
                                        />
                                        <TextField locked={pc}
                                            value={headerPrefix}
                                            onChangeText={setHeaderPrefix}
                                            label={t('settings.providers.headerPrefix')}
                                            placeholder={DEFAULT_PREFIX}
                                            literal
                                            disabled={busy}
                                            testID="add-provider-header-prefix"
                                        />
                                    </Stack>
                                </Disclosure>
                            ) : null}
                            <Button locked={pc}
                                variant="primary"
                                full
                                label={t('settings.providers.connect')}
                                busy={busy}
                                disabled={busy}
                                onPress={() => submit()}
                                testID="add-provider-connect"
                            />
                        </Stack>
                    </LockGroup>
                    {failure ? <Presence show kind="height"><Notice tone={failure.fixable ? 'warning' : 'danger'} message={failure.text} detail={failure.detail} testID="add-provider-error" /></Presence> : null}
                </>
            )}
            {sheet}
        </Stack>
    );
}
