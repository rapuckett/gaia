// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, View, type TextInput } from 'react-native';

import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import { useSwitchToYourServer } from '@/data';
import { SwitchError } from '@/features/settings/panes/advanced/errors';
import { OwnServerConfirm } from '@/features/settings/panes/advanced/OwnServerConfirm';
import { useT } from '@/i18n/useT';
import { useAnnounce } from '@/platform/useAnnounce';
import { useTypeFirst } from '@/features/states/useTypeFirst';
import { keepUrlTogether } from '@webui/i18n/registry';
import { Button, Disclosure, Stack, Text, TextField } from '@/ui';

import { SetupScrollContext, scrollNodeToTop } from '../setupScroll';

/** Dev gallery only: the form opens with this typed, its confirm sheet up when `confirming`. */
export const SeedOtherServer = createContext<{ url?: string; key?: string; confirming?: boolean } | null>(null);

/** A failed connect, scrolled into view and spoken (iOS announces; the Notice's own live region speaks on Android), since the confirm sheet closing leaves the form's bottom off screen. */
function ConnectError({ error }: { error: unknown }) {
    const t = useT();
    const scroll = useContext(SetupScrollContext);
    const ref = useRef<ComponentRef<typeof View>>(null);
    useEffect(() => {
        const id = requestAnimationFrame(() => scrollNodeToTop(scroll, ref.current));
        return () => cancelAnimationFrame(id);
    }, [error, scroll]);
    const status = error instanceof GaiaApiError ? error.status : 0;
    useAnnounce(status === 429 ? t('mobileApp.approveOnPc.tooSoon') : status === 403 ? t('mobileApp.settings.pcOnly') : `${t('settings.server.notSwitched')}. ${status === 422 ? t('mobileApp.settings.serverProbeFailed') : t('mobileApp.settings.modelActionFailed')}`);
    return (
        <View ref={ref}>
            <SwitchError error={error} />
        </View>
    );
}

/**
 * webui's `OtherServerForm`: a Lemonade on another PC, or on a port setup doesn't look at, typed in. Connect asks on
 * a sheet first, as the PC requires of a phone, and the key is cleared once sent, whether the switch worked or not.
 */
export function OtherServerForm({ onChosen }: { onChosen: () => void }) {
    const t = useT();
    const seed = useContext(SeedOtherServer);
    const refused = useDeviceRefused('POST', ENDPOINTS.lemonadeTarget);
    const switcher = useSwitchToYourServer();
    const keyRef = useRef<ComponentRef<typeof TextInput>>(null);
    const [open, setOpen] = useState(seed != null);
    const [url, setUrl] = useState(seed?.url ?? '');
    const [key, setKey] = useState(seed?.key ?? '');
    const typeFirst = useTypeFirst(url, t('formNeed.serverUrl', { example: keepUrlTogether(t.bare('setup.offer.addressExample')) }));
    const urlRef = useRef<ComponentRef<typeof TextInput>>(null);
    const urlBox = useRef<ComponentRef<typeof View>>(null);
    const scroll = useContext(SetupScrollContext);
    // Again once the keyboard is up, so the line under the field ends above it.
    useEffect(() => {
        if (!typeFirst.error) return;
        const reveal = () => scrollNodeToTop(scroll, urlBox.current);
        const frame = requestAnimationFrame(reveal);
        const shown = Keyboard.addListener('keyboardDidShow', reveal);
        return () => {
            cancelAnimationFrame(frame);
            shown.remove();
        };
    }, [typeFirst.error, scroll]);
    const [confirming, setConfirming] = useState(!!seed?.confirming);
    const [error, setError] = useState<unknown>(null);
    const busy = switcher.isPending;
    const askConfirm = () => {
        if (!url.trim()) {
            typeFirst.flag();
            urlRef.current?.focus();
            return;
        }
        setConfirming(true);
    };

    const connect = () => {
        setConfirming(false);
        const typedKey = key;
        setKey('');
        setError(null);
        switcher.send(url, typedKey).then(onChosen, (err: unknown) => setError(err));
    };

    return (
        <Disclosure title={t('setup.offer.otherServer')} open={open} onToggle={() => setOpen((o) => !o)} headerTestID="other-server-toggle">
            <Stack gap="sm" testID="other-server-form">
                <Text role="caption" tone="secondary">{t('setup.offer.otherServerNote')}</Text>
                {refused ? (
                    <Text role="caption" tone="secondary">{t('setup.check.pcOnly')}</Text>
                ) : (
                    <>
                        <View ref={urlBox}>
                            <TextField
                                value={url}
                                onChangeText={(v) => {
                                    setUrl(v);
                                    setError(null);
                                }}
                                label={t('settings.server.address')}
                                placeholder={t.bare('setup.offer.addressExample')}
                                literal
                                url
                                error={typeFirst.error}
                                errorTone={typeFirst.tone}
                                inputRef={urlRef}
                                returnKeyType="next"
                                onSubmitEditing={() => keyRef.current?.focus()}
                                disabled={busy}
                                testID="other-server-url"
                            />
                        </View>
                        <TextField
                            value={key}
                            onChangeText={(v) => {
                                setKey(v);
                                setError(null);
                            }}
                            label={t('settings.server.key')}
                            placeholder={t.bare('settings.server.keyOptional')}
                            accessibilityHint={t('settings.server.keyOptional')}
                            secret
                            returnKeyType="go"
                            onSubmitEditing={() => {
                                if (!busy) askConfirm();
                            }}
                            inputRef={keyRef}
                            disabled={busy}
                            testID="other-server-key"
                        />
                        <Button
                            label={t('setup.offer.connect')}
                            variant="primary"
                            busy={busy}
                            disabled={busy}
                            onPress={askConfirm}
                            testID="other-server-connect"
                        />
                        {error ? <ConnectError error={error} /> : null}
                    </>
                )}
            </Stack>
            <OwnServerConfirm url={url} open={confirming} onClose={() => setConfirming(false)} onConfirm={connect} />
        </Disclosure>
    );
}
