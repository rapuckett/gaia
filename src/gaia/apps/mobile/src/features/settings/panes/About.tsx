// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { mailtoLink, openMailDraft } from '@/features/about/mailDraft';
import { PRIVACY_POLICY_URL, SUPPORT_EMAIL } from '@/features/about/privacyPolicy';
import { useT } from '@/i18n/useT';
import { openLinkFromPress } from '@/platform/openLink';
import { Button, Card, Icon, Ltr, ListRow, Notice, Row, Stack, Text, Presence } from '@/ui';
import { Check, ChevronRight, Copy, ExternalLink, Mail } from '@/ui/icons';
import { ABOUT_DOCS_URL } from '@webui/utils/aboutLinks.core';

import { openSettings } from '../openSettings';
import { SettingsAnchor } from '../targets';

const LINKS = [
    { key: 'mobileApp.about.privacy', url: PRIVACY_POLICY_URL },
    { key: 'settings.about.docs', url: ABOUT_DOCS_URL },
    { key: 'settings.about.license', url: 'https://github.com/amd/gaia/blob/main/LICENSE.md' },
] as const;

function open(url: string) {
    openLinkFromPress(url, { inApp: true });
}

const COPIED_MS = 2000;

/** The phone app's own version, its links and how to reach support. */
export default function About() {
    const t = useT();
    const version = Constants.expoConfig?.version;
    const [copied, setCopied] = useState(false);
    const [copyError, setCopyError] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

    const copy = () => {
        setCopyError(null);
        Clipboard.setStringAsync(`GAIA v${version}`).then(
            () => {
                setCopied(true);
                if (timer.current) clearTimeout(timer.current);
                timer.current = setTimeout(() => setCopied(false), COPIED_MS);
            },
            (error: unknown) => setCopyError(t('settings.about.copyFailed', { reason: error instanceof Error ? error.message : String(error) })),
        );
    };
    const [address, setAddress] = useState<'copied' | 'failed' | null>(null);
    const addressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (addressTimer.current) clearTimeout(addressTimer.current); }, []);

    const copyAddress = () => {
        Clipboard.setStringAsync(SUPPORT_EMAIL).then(
            () => {
                setAddress('copied');
                AccessibilityInfo.announceForAccessibility(t('settings.about.copied'));
                if (addressTimer.current) clearTimeout(addressTimer.current);
                addressTimer.current = setTimeout(() => setAddress(null), COPIED_MS);
            },
            (error: unknown) => {
                console.error('Copying the support address failed', error);
                setAddress('failed');
            },
        );
    };
    const contactSupport = () => {
        setAddress(null);
        const body = version ? `\n\nGAIA v${version}` : '';
        openMailDraft(t, mailtoLink(t.bare('mobileApp.about.supportSubject'), body), { label: t.bare('mobileApp.about.copyAddress'), run: copyAddress });
    };

    return (
        <SettingsAnchor name="pane">
            <Stack gap="lg" padding="lg">
                <Stack gap="xs">
                    <Row gap="sm" align="center">
                        {version ? (
                            <Text role="title" weight="semibold" accessibilityRole="header">
                                <Ltr>{`GAIA v${version}`}</Ltr>
                            </Text>
                        ) : null}
                    </Row>
                    <Text role="label" tone="secondary">{t('settings.advanced.about')}</Text>
                    {version ? (
                        <Row>
                            <Button variant="secondary" size="sm" iconEnd={copied ? Check : Copy} label={t(copied ? 'settings.about.copied' : 'settings.about.copy')} onPress={copy} />
                        </Row>
                    ) : null}
                    {copyError ? <Presence show kind="height"><Notice tone="danger" message={copyError} /></Presence> : null}
                </Stack>
                <Card>
                    <Stack gap="sm">
                        <Text role="ui" weight="medium">{t('settings.about.links')}</Text>
                        {LINKS.map((l) => (
                            <Row key={l.url}>
                                <Button variant="secondary" size="sm" iconEnd={ExternalLink} label={t(l.key)} onPress={() => open(l.url)} />
                            </Row>
                        ))}
                    </Stack>
                </Card>
                <Card>
                    <Stack gap="sm">
                        <Text role="ui" weight="medium">{t('mobileApp.about.supportTitle')}</Text>
                        <Row>
                            <Button
                                variant="secondary"
                                size="sm"
                                iconEnd={address === 'copied' ? Check : Mail}
                                label={t(address === 'copied' ? 'settings.about.copied' : 'mobileApp.about.support')}
                                onPress={contactSupport}
                                testID="about-support"
                            />
                        </Row>
                        {address === 'failed' ? <Presence show kind="height"><Notice tone="danger" message={t('setup.found.copyFailed')} detail={SUPPORT_EMAIL} /></Presence> : null}
                        <Text role="label" tone="muted">{t('mobileApp.about.reportAnswerHint')}</Text>
                        <Text role="label" tone="secondary">{t('settings.about.reportHint')}</Text>
                        <Row>
                            <Button variant="ghost" size="sm" label={t('settings.about.reportWhere')} onPress={() => openSettings('privacy', 'report', 'about')} />
                        </Row>
                    </Stack>
                </Card>
            </Stack>
            <ListRow
                testID="about-licenses"
                title={t('mobileApp.licenses.title')}
                trailing={<Icon icon={ChevronRight} size="sm" tone="muted" />}
                onPress={() => router.push('/settings/licenses')}
            />
        </SettingsAnchor>
    );
}
