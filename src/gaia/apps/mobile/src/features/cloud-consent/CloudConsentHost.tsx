// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { isolate, isolateUnit, ref } from '@webui/i18n/registry';
import { cutAtEnd } from '@webui/utils/format';
import { BUTTON_NAME_CHARS } from '@webui/utils/heldImages';
import { readingImagesPath } from '@webui/utils/unreadImages.core';

import { useApprovalArm, type PressTurn } from '@/features/chat/permission/useApprovalArm';
import { useT } from '@/i18n/useT';
import { openLink } from '@/platform/openLink';
import { useAppActivity } from '@/state/appActivity';
import { answerConsent, isUnplacedServer, useCloudConsentPrompt, type ConsentAsk } from '@/state/cloudConsentPrompt';
import { Button, Notice, Presence, Row, Sheet, Stack, Text, useMotion, useSheetArrived } from '@/ui';
import { ExternalLink } from '@/ui/icons';
import { a11yVisibility } from '@/ui/theme/a11y';
import { joinLines } from '@/ui/text/catalogForms';

import { rememberedAs } from './guard';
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

const OUT_OF_SIGHT = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 } as const;

/** How long "Read it first" stays after an early tap, as on the approval card. */
const EARLY_LINE_MS = 1500;

/**
 * Its tap counts as an allow on the approval card does: one made once this question has slid in and stayed for APPROVAL_ARM_MS, so
 * the second tap of a double tap can't answer the next question. An earlier one says to read it first, in a line that
 * always has its room.
 */
function YesButton({ label, full, onPress }: { label: string; full: string; onPress: () => void }) {
    const t = useT();
    const motion = useMotion();
    // The sheet's host mounts this when the question shows, not while it waits its turn.
    const arm = useApprovalArm({ arriving: !useSheetArrived() });
    const began = useRef<PressTurn>(undefined);
    const [early, setEarly] = useState(0);
    const shown = useSharedValue(0);
    useEffect(() => {
        shown.set(withTiming(early ? 1 : 0, { duration: motion.duration.standard, reduceMotion: ReduceMotion.Never }));
        if (!early) return undefined;
        const timer = setTimeout(() => setEarly(0), EARLY_LINE_MS + motion.duration.standard);
        return () => clearTimeout(timer);
    }, [early, shown, motion]);
    const line = useAnimatedStyle(() => ({ opacity: shown.value }));
    const press = () => {
        const turn = began.current;
        began.current = undefined;
        if (arm.armed() && (turn === undefined || turn === arm.turn())) {
            onPress();
            return;
        }
        setEarly((taps) => taps + 1);
        AccessibilityInfo.announceForAccessibility(t('prompt.armingWaitSpoken'));
    };
    return (
        <Stack gap="xs">
            <Animated.View style={line} {...a11yVisibility({ accessibilityElementsHidden: !early, importantForAccessibility: early ? 'auto' : 'no-hide-descendants' })} testID="cloud-consent-wait">
                <Text role="caption" tone="warning" align="center">
                    {t('prompt.armingWait')}
                </Text>
            </Animated.View>
            {/* A browser has no announcement to ask for: it reads out what changes in here. */}
            {Platform.OS === 'web' ? (
                <View aria-live="polite" style={OUT_OF_SIGHT} testID="cloud-consent-wait-spoken">
                    <Text role="caption">{early ? t('prompt.armingWaitSpoken') : ''}</Text>
                </View>
            ) : null}
            <Button full held={!arm.ready} quiet={!arm.ready} variant="primary" label={label} accessibilityLabel={full} onPressIn={(e) => (began.current = arm.pressIn(e, began.current))} onPress={press} testID="cloud-consent-continue" />
        </Stack>
    );
}

/** A name this short fits one line of the button at any text size, so it never breaks between its words. */
const WHOLE_NAME_CHARS = 16;
const onOneLine = (name: string) => (name.length <= WHOLE_NAME_CHARS ? name.replace(/ /g, '\u00A0') : name);

/** The sheet itself; the dev gallery mounts it directly so the app's own host stays empty. */
export function ConsentSheet({ ask, onAnswer }: { ask: ConsentAsk; onAnswer: (go: boolean) => void }) {
    const t = useT();
    const [linkFailed, setLinkFailed] = useState(false);
    const { about, chat, forImages, place } = ask;
    const added = ask.adding ?? 'adding';
    const cloud = place.where === 'cloud' ? place : null;
    // A stand-in is a reference, so the English under an Arabic line gets it in English.
    const provider = cloud?.name ? isolate(cloud.name, 'ltr') : ref('mobileApp.settings.privacy.cloudProvider');
    const model = cloud?.model ? isolate(cloud.model, 'ltr') : ref('mobileApp.cloudConsent.theModel');
    const link = cloud?.provider && Object.hasOwn(PRIVACY_POLICIES, cloud.provider) ? PRIVACY_POLICIES[cloud.provider] : null;
    const openPolicy = (url: string) => {
        setLinkFailed(false);
        openLink(url, { inApp: true }).catch((err: unknown) => {
            console.error('Opening a privacy policy failed', err);
            setLinkFailed(true);
        });
    };
    const remembered = rememberedAs(place) !== null;
    const pickedOnly = about === 'job' ? ask.imagesPickedOnly : undefined;
    const path = readingImagesPath();
    /** What the provider that answers gets. A yes that is remembered counts for chats too, which send it images. */
    const gets = () => [
        t('mobileApp.cloudConsent.gets.messages'),
        t('mobileApp.cloudConsent.gets.memories'),
        ...(pickedOnly
            ? [
                  t('mobileApp.cloudConsent.gets.readsText'),
                  ...(remembered ? [t('mobileApp.cloudConsent.gets.imagesChats')] : []),
                  t(`mobileApp.cloudConsent.gets.${cloud?.name ? 'imagesPicked' : 'imagesPickedUnnamed'}`, { provider, path }),
              ]
            : [t('mobileApp.cloudConsent.gets.reads')]),
    ];
    const imagesLead = (answeredHere: boolean) => {
        if (pickedOnly) return t(`mobileApp.cloudConsent.images.${!cloud ? 'jobPickedUnknown' : cloud.name ? 'jobPicked' : 'jobPickedUnnamed'}`, { provider, path });
        if (!cloud) return t('mobileApp.cloudConsent.images.unknownBody');
        if (about === 'job') return t(`mobileApp.cloudConsent.images.${answeredHere ? 'jobHere' : 'jobElsewhere'}`, { provider });
        return t(`mobileApp.cloudConsent.images.${answeredHere ? 'here' : 'elsewhere'}`, { provider });
    };
    /** What of an add leaves the PC. A typed path the phone can't tell about is neither "files" nor "this folder". */
    const addedSent = () => {
        const what = ask.again ? 'document' : ask.adding === 'folder' ? (ask.subfolders ? 'folderAndSubfolders' : 'folder') : !ask.adding && ask.byPath ? 'adding' : 'files';
        return t(`mobileApp.cloudConsent.${what}.${cloud?.name ? 'sent' : 'sentUnnamed'}`, { provider });
    };
    const answersLead = () => cloud && about === 'file'
        ? addedSent()
        : cloud
        ? t(`mobileApp.cloudConsent.${cloud.network === 'this_pc' ? 'leadThisPc' : cloud.network === 'local_network' ? 'leadNetwork' : isUnplacedServer(cloud) ? 'leadAdded' : cloud.name ? 'lead' : 'leadUnnamed'}`, { model, provider })
        : t(about === 'file' ? `mobileApp.cloudConsent.${added === 'file' ? 'file' : 'adding'}.unknownBody` : `mobileApp.cloudConsent.${about}.unknownLead`);
    /** The person's own server is no cloud, and the lines about images and files don't say where it is. */
    const readerIsAt = () => {
        if ((!forImages && about !== 'file') || !cloud?.name) return null;
        if (cloud.network === 'this_pc') return t('mobileApp.cloudConsent.images.thisPc', { provider });
        if (cloud.network === 'local_network') return t('mobileApp.cloudConsent.images.network', { provider });
        return isUnplacedServer(cloud) ? t('mobileApp.cloudConsent.images.added', { provider }) : null;
    };
    const where = readerIsAt();
    const unknownTitle = forImages && about !== 'job' ? (forImages.onlyFiles ? 'images.filesTitle' : 'images.unknownTitle') : (`${about === 'file' ? (ask.again ? 'document' : added) : about}.unknownTitle` as const);
    /** This yes only lets the job go on: the PC's own setting decides about its images. */
    const goesOn = forImages && pickedOnly;
    const title = () => {
        if (goesOn) return t(`mobileApp.cloudConsent.job.goAheadTitle.${goesOn}`);
        if (!cloud) return t(`mobileApp.cloudConsent.${unknownTitle}`);
        if (cloud.name) return t(about === 'job' ? 'mobileApp.cloudConsent.job.title' : 'mobileApp.cloudConsent.title', { provider });
        return t(about === 'job' ? 'mobileApp.cloudConsent.job.titleUnnamed' : 'mobileApp.cloudConsent.titleUnnamed');
    };
    /** How long a yes lasts, as `withCloudConsent` keeps it; yesLasts.native.test.tsx ties the two. */
    const lasts = () => {
        if (!cloud) return null;
        if (remembered && !forImages && about !== 'file') return t('mobileApp.cloudConsent.remembered', { provider, settings: ref('settings.title'), page: ref('settings.group.safety') });
        if (about !== 'chat') return t(`mobileApp.cloudConsent.${about === 'job' ? 'jobOnly' : ask.again ? 'documentOnly' : 'filesOnly'}`);
        return t(`mobileApp.cloudConsent.${remembered ? 'images.chatOnly' : 'messageOnly'}`);
    };
    const covers = lasts();
    /** What the yes does, in the title's own words; a screen reader hears the whole name. */
    const yes = (): { label: string; full: string } => {
        const same = (label: string) => ({ label, full: label });
        if (goesOn) return same(t('mobileApp.cloudConsent.job.goAhead'));
        if (!cloud) return same(t(`mobileApp.cloudConsent.${about === 'file' ? (ask.again ? 'document' : 'adding') : about}.yesAnyway`));
        const job = about === 'job';
        if (!cloud.name) return same(job ? t('mobileApp.cloudConsent.job.yesUnnamed') : t.compose((say) => say('docs.held.sendTo', { provider: ref('docs.held.someCloud') })));
        const named = (name: string) => t(job ? 'mobileApp.cloudConsent.job.yes' : 'docs.held.sendTo', { provider: isolate(name, 'ltr') });
        return { label: named(onOneLine(cutAtEnd(cloud.name, BUTTON_NAME_CHARS))), full: named(cloud.name) };
    };
    return (
        <Sheet
            open
            over
            onClose={() => onAnswer(false)}
            title={title()}
            footer={
                <Stack gap="sm">
                    <YesButton key={ask.key} {...yes()} onPress={() => onAnswer(true)} />
                    <Button full label={t('msg.editCancel')} onPress={() => onAnswer(false)} testID="cloud-consent-cancel" />
                </Stack>
            }
        >
            <Stack gap="md">
                {chat ? (
                    <Text role="label" tone="secondary" testID="cloud-consent-chat">
                        {joinLines([t('mobileApp.cloudConsent.chatLabel'), chat.title ? isolateUnit(chat.title) : t('docs.untitledChat')], ': ')}
                    </Text>
                ) : null}
                <Text role="body">{forImages ? imagesLead(forImages.answeredHere) : answersLead()}</Text>
                {where ? <Text role="body">{where}</Text> : null}
                {ask.rereads ? <Text role="body">{t('mobileApp.cloudConsent.readAgain')}</Text> : null}
                {!forImages && about !== 'file' ? (
                    <Stack gap="xs">
                        {gets().map((what) => (
                            <Stack key={what} accessible accessibilityLabel={what}>
                                <Row gap="sm" align="start">
                                    <Text role="body">•</Text>
                                    <Stack flex={1}>
                                        <Text role="body">{what}</Text>
                                    </Stack>
                                </Row>
                            </Stack>
                        ))}
                    </Stack>
                ) : null}
                {covers ? <Text role="body">{covers}</Text> : null}
                {link ? <Button variant="ghost" iconEnd={ExternalLink} label={t('mobileApp.cloudConsent.policy', { provider })} onPress={() => openPolicy(link)} /> : null}
                <Presence show={linkFailed} kind="height">
                    <Notice tone="danger" message={t('mobileApp.cloudConsent.policyFailed')} />
                </Presence>
                {about === 'chat' && !forImages && cloud?.network !== 'this_pc' ? (
                    <Text role="label" tone="secondary">
                        {t('mobileApp.cloudConsent.switchInstead')}
                    </Text>
                ) : null}
            </Stack>
        </Sheet>
    );
}
