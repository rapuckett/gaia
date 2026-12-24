// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { openLink } from '@/platform/openLink';
import { useAppActivity } from '@/state/appActivity';
import { answerConsent, useCloudConsentPrompt, type ConsentAsk } from '@/state/cloudConsentPrompt';
import { Button, Notice, Presence, Sheet, Stack, Text } from '@/ui';
import { ExternalLink } from '@/ui/icons';

import { PRIVACY_POLICIES } from './privacyPolicies';

/**
 * Shows the question `withCloudConsent` is waiting on. Mounted once under the app and once inside voice mode, whose
 * full-screen modal would cover the app's own sheet; only the one in front shows it.
 */
export function CloudConsentHost({ inVoice = false }: { inVoice?: boolean }) {
    const ask = useCloudConsentPrompt((s) => s.asks[0]);
    const voiceOpen = useAppActivity((s) => s.voiceOpen);
    if (!ask || voiceOpen !== inVoice) return null;
    return <ConsentSheet key={ask.key} ask={ask} onAnswer={(go) => answerConsent(ask.key, go)} />;
}

/** The sheet itself; the dev gallery mounts it directly so the app's own host stays empty. */
export function ConsentSheet({ ask, onAnswer }: { ask: ConsentAsk; onAnswer: (go: boolean) => void }) {
    const t = useT();
    const [linkFailed, setLinkFailed] = useState(false);
    const { about, place } = ask;
    const cloud = place.where === 'cloud' ? place : null;
    const provider = cloud?.name ? isolate(cloud.name, 'ltr') : t.bare('mobileApp.settings.privacy.cloudProvider');
    const model = cloud?.model ? isolate(cloud.model, 'ltr') : t.bare('mobileApp.cloudConsent.someModel');
    const link = cloud?.provider && Object.hasOwn(PRIVACY_POLICIES, cloud.provider) ? PRIVACY_POLICIES[cloud.provider] : null;
    const openPolicy = (url: string) => {
        setLinkFailed(false);
        openLink(url, { inApp: true }).catch((err: unknown) => {
            console.error('Opening a privacy policy failed', err);
            setLinkFailed(true);
        });
    };
    return (
        <Sheet
            open
            over
            dismissible={false}
            onClose={() => onAnswer(false)}
            title={cloud ? t(`mobileApp.cloudConsent.${about}.title`, { provider }) : t(`mobileApp.cloudConsent.${about}.unknownTitle`)}
            footer={
                <Stack gap="sm">
                    <Button full variant="primary" label={t('mobileApp.cloudConsent.continue')} onPress={() => onAnswer(true)} testID="cloud-consent-continue" />
                    <Button full label={t('msg.editCancel')} onPress={() => onAnswer(false)} testID="cloud-consent-cancel" />
                </Stack>
            }
        >
            <Stack gap="md">
                <Text role="body">
                    {cloud ? t(`mobileApp.cloudConsent.${about}.body`, { model, provider }) : t(`mobileApp.cloudConsent.${about}.unknownBody`)}
                </Text>
                {link ? <Button variant="ghost" iconEnd={ExternalLink} label={t('mobileApp.cloudConsent.policy', { provider })} onPress={() => openPolicy(link)} /> : null}
                <Presence show={linkFailed} kind="height">
                    <Notice tone="danger" message={t('mobileApp.cloudConsent.policyFailed')} />
                </Presence>
                {about === 'chat' ? (
                    <Text role="label" tone="secondary">
                        {t('mobileApp.cloudConsent.switchInstead')}
                    </Text>
                ) : null}
            </Stack>
        </Sheet>
    );
}
