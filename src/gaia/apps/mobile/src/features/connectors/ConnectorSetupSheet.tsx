// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ComponentRef, type MutableRefObject } from 'react';
import type { TextInput } from 'react-native';

import type { ConnectorRow } from '@/api/client.types';
import { useConfigureConnector } from '@/data';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { isolate } from '@webui/i18n/registry';
import { hasConnectorGuide, showsFieldHint } from '@webui/utils/connectorGuide.core';
import { openLinkFromPress } from '@/platform/openLink';
import { Button, Notice, Presence, Sheet, Stack, Text, TextField, sheetDrafts, type TextFieldProps, type SheetCloseReason } from '@/ui';
import { Check, ExternalLink } from '@/ui/icons';

import { canSaveSetup, connectorDescription, fieldHelp, fieldLabel, setupFields, setupPayload, setupProblem, type SetupField, type SetupForm } from './connectorList';
import { ConnectorGuide } from './ConnectorGuide';
import { OAuthClientLine } from './OAuthClientLine';
import { useNeedsPc } from '@/features/states/useNeedsPc';

const SAVED_MS = 2200;
/** Stands in for a secret the PC already holds; the secret itself never comes back. */
const SAVED_SECRET = '••••••••';

/** Only an OAuth client's non-secret fields (its client ID) may wait in memory while the sheet is closed by leaving the screen. */
function plainFieldKeys(connector: ConnectorRow, form: SetupForm): string[] {
    return form === 'mcp' ? [] : setupFields(connector, form).filter((f) => f.kind !== 'secret').map((f) => f.key);
}
const draftKey = (connector: ConnectorRow, form: SetupForm, key: string) => `connector-setup:${connector.id}:${form}:${key}`;
const dropPlainDrafts = (connector: ConnectorRow, form: SetupForm) => plainFieldKeys(connector, form).forEach((k) => sheetDrafts.delete(draftKey(connector, form, k)));

/**
 * A connector's setup on the phone: the OAuth client it needs, or an MCP server's keys, sent to the PC.
 * The typed values live only in the form's own state, never in the sheet's props, and are dropped on
 * success and on close. A secret is dropped on every close, a blur-close included; only a non-secret
 * field (the OAuth client ID) is kept in memory through a blur-close, and dropped on save or the user's close.
 */
export function ConnectorSetupSheet({
    connector,
    form,
    onClose,
    onSaved,
}: {
    connector: ConnectorRow;
    form: SetupForm;
    onClose: () => void;
    onSaved: () => void;
}) {
    const t = useT();
    const clear = useRef<(() => void) | null>(null);
    const title =
        form === 'oauthSetup'
            ? t('connectCard.setUp', { name: connector.display_name })
            : form === 'oauthClient'
              ? t('settings.connectors.client')
              : connector.display_name;
    return (
        <Sheet
            open
            onClose={(reason?: SheetCloseReason) => {
                clear.current?.();
                if (reason !== 'blur') dropPlainDrafts(connector, form);
                onClose();
            }}
            title={title}
        >
            <SetupBody connector={connector} form={form} clearRef={clear} onSaved={onSaved} />
        </Sheet>
    );
}

function SetupBody({
    connector,
    form,
    clearRef,
    onSaved,
}: {
    connector: ConnectorRow;
    form: SetupForm;
    clearRef: MutableRefObject<(() => void) | null>;
    onSaved: () => void;
}) {
    const pc = useNeedsPc();
    const t = useT();
    const configure = useConfigureConnector();
    const [values, setValues] = useState<Record<string, string>>(() =>
        Object.fromEntries(plainFieldKeys(connector, form).flatMap((k) => (sheetDrafts.has(draftKey(connector, form, k)) ? [[k, sheetDrafts.get<string>(draftKey(connector, form, k))!]] : []))),
    );
    const [busy, setBusy] = useState(false);
    const [saved, setSaved] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [failure, setFailure] = useState<{ text: string; detail?: string } | null>(null);
    const [pcOnly, setPcOnly] = useState(false);
    // The field Save was pressed on while nothing usable was typed; its line goes once anything is.
    const [flaggedKey, setFlaggedKey] = useState<string | null>(null);
    const inputs = useRef<Record<string, ComponentRef<typeof TextInput> | null>>({});

    useEffect(() => {
        clearRef.current = () => setValues({});
        return () => {
            clearRef.current = null;
        };
    }, [clearRef]);

    useEffect(() => {
        if (!saved) return;
        const timer = setTimeout(() => setSaved(false), SAVED_MS);
        return () => clearTimeout(timer);
    }, [saved]);

    async function save() {
        if (!canSaveSetup(form, values)) {
            const first = form === 'oauthClient' ? 'client_id' : setupFields(connector, form)[0]?.key;
            if (first) {
                setFlaggedKey(first);
                inputs.current[first]?.focus();
            }
            return;
        }
        const why = setupProblem(t, connector, form, values);
        setProblem(why);
        if (why) return;
        setBusy(true);
        setFailure(null);
        setPcOnly(false);
        setSaved(false);
        try {
            await configure(connector.id, setupPayload(form, values));
        } catch (error) {
            if (isPcRefusal(error)) setPcOnly(true);
            else setFailure(describeHttpFailure(error, t));
            return;
        } finally {
            setBusy(false);
        }
        setValues({});
        dropPlainDrafts(connector, form);
        setSaved(true);
        onSaved();
    }

    const client = connector.oauth_client;
    // A server with keys is guided only before it is saved; first-time OAuth setup is guided whenever it shows.
    const guided = hasConnectorGuide(connector.id) && (form === 'oauthSetup' || (form === 'mcp' && !connector.configured));
    const fields = setupFields(connector, form);
    const link = form === 'mcp' ? connector.product_url : connector.docs_url || connector.product_url;
    const saveLabel = saved
        ? t('settings.advanced.saved')
        : form === 'mcp'
          ? t('settings.advanced.save')
          : t('settings.connectors.saveClient');

    function placeholder(field: SetupField): string {
        // A catalog hint is a literal ("xoxb-…"); isolated, it keeps its order in an RTL field.
        const hint = field.placeholder ? isolate(field.placeholder, 'ltr') : '';
        if (form === 'mcp') return connector.configured ? SAVED_SECRET : hint || t.bare('settings.connectors.enterValue');
        return field.kind === 'secret' && client?.source === 'keyring' && client.has_secret ? SAVED_SECRET : hint;
    }

    return (
        <Stack gap="md">
            {form === 'mcp' && connector.description ? (
                <Text role="ui" tone="secondary" testID="connector-setup-description">{connectorDescription(t, connector)}</Text>
            ) : null}
            {form === 'oauthSetup' && !guided ? <Text role="ui" tone="secondary">{t('settings.connectors.firstSetup')}</Text> : null}
            {guided ? <ConnectorGuide connectorId={connector.id} setupUrl={connector.setup_url} /> : null}
            {form === 'oauthClient' ? (
                <Stack gap="xs">
                    <OAuthClientLine connector={connector} emphasis testID="oauth-client-status" />
                    <Text role="label" tone="secondary">{t('settings.connectors.clientHelp')}</Text>
                </Stack>
            ) : null}
            {form === 'mcp' && connector.setup_url && !connector.configured && !guided ? (
                <Stack align="start">
                    <Button
                        size="sm"
                        variant="secondary"
                        wrap
                        label={t('settings.connectors.createApp', { name: connector.display_name })}
                        iconEnd={ExternalLink}
                        onPress={() => openLinkFromPress(connector.setup_url!)}
                    />
                </Stack>
            ) : null}
            {fields.map((field) => (
                <SetupInput
                    key={field.key}
                    label={fieldLabel(t, connector.id, field)}
                    help={field.help_md && (form !== 'mcp' || !connector.configured) && (!guided || showsFieldHint(connector.id, field.key)) ? fieldHelp(t, connector.id, field) : null}
                    secret={form === 'mcp' || field.kind === 'secret'}
                    placeholder={placeholder(field)}
                    value={values[field.key] ?? ''}
                    disabled={busy}
                    inputRef={(node) => {
                        inputs.current[field.key] = node;
                    }}
                    error={flaggedKey === field.key && !canSaveSetup(form, values) ? (form === 'oauthClient' ? t('formNeed.clientId') : t('formNeed.connectorKey', { name: isolate(connector.display_name, 'ltr') })) : undefined}
                    onChangeText={(text) => {
                        setSaved(false);
                        if (plainFieldKeys(connector, form).includes(field.key)) sheetDrafts.set(draftKey(connector, form, field.key), text);
                        setValues((prev) => ({ ...prev, [field.key]: text }));
                    }}
                    testID={`connector-setup-${field.key}`}
                />
            ))}
            {problem ? <Presence show kind="height"><Notice tone="danger" message={problem} /></Presence> : null}
            {failure ? <Notice tone="danger" message={failure.text} detail={failure.detail} /> : null}
            {pcOnly ? <PcOnlyNotice testID="connector-setup-pc-only" /> : null}
            <Button locked={pc}
                variant="primary"
                full
                wrap
                label={saveLabel}
                icon={saved ? Check : undefined}
                busy={busy}
                disabled={busy}
                onPress={() => void save()}
                testID="connector-setup-save"
            />
            {link ? (
                <Stack align="start">
                    <Button
                        size="sm"
                        variant="secondary"
                        label={form === 'mcp' ? t('settings.connectors.docs') : t('settings.connectors.learnMore')}
                        iconEnd={ExternalLink}
                        onPress={() => openLinkFromPress(link)}
                    />
                </Stack>
            ) : null}
        </Stack>
    );
}

/** One setup value. A secret is masked with no reveal; nothing typed here is suggested, autofilled or offered to a password manager. */
function SetupInput({
    label,
    help,
    secret,
    placeholder,
    value,
    disabled,
    inputRef,
    error,
    onChangeText,
    testID,
}: {
    label: string;
    help: string | null;
    secret: boolean;
    placeholder: string;
    value: string;
    disabled: boolean;
    inputRef: TextFieldProps['inputRef'];
    error: string | undefined;
    onChangeText: (text: string) => void;
    testID: string;
}) {
    const pc = useNeedsPc();
    return (
        <Stack gap="xs">
            <TextField locked={pc}
                label={label}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                disabled={disabled}
                inputRef={inputRef}
                error={error}
                secret={secret}
                literal={!secret}
                testID={testID}
            />
            {help ? <Text role="label" tone="secondary">{help}</Text> : null}
        </Stack>
    );
}
