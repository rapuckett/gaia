// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { useSessionEnvironment } from '@/data';
import { describeError, useT, type Translate } from '@/i18n/useT';
import { useInDemo } from '@/state/demo';
import { Button, Divider, FirstLine, Icon, IconButton, Pressable, Row, Sheet, Stack, Switch, Text } from '@/ui';
import { Bot, Camera, ChevronRight, ClipboardPaste, FileText, Globe, Image, Monitor, Plus } from '@/ui/icons';

import type { ComposerOptions } from './composerOptions';
import { CameraDeniedError, clipboardHasImage, pasteImage, pickCamera, pickDocuments, pickPhotos, type PickedFile } from './pickFiles';

/** Attaches the clipboard image; a clipboard or cache failure shows as a failed chip, as the camera does. */
export function attachPasted(onPick: (files: PickedFile[]) => void, onError: (name: string, message: string) => void, t: Translate): Promise<void> {
    return pasteImage().then(onPick, (err: unknown) => onError(t('mobileApp.composer.attachPaste'), describeError(err, t)));
}

/** What the + menu attaches with: its picker callbacks, or the reason attaching is off (no PC, a retired agent). */
export interface AttachMenu {
    onPick?(files: PickedFile[]): void;
    onError?(name: string, message: string): void;
    unavailable?: string;
}

function AttachRow({ label, icon, onPress, disabled, testID }: { label: string; icon: typeof Camera; onPress(): void; disabled: boolean; testID?: string }) {
    return (
        <Pressable accessibilityLabel={label} aria-disabled={disabled} disabled={disabled} onPress={onPress} testID={testID}>
            <Row gap="md" align="center">
                <Icon icon={icon} size="md" tone="secondary" />
                <Text role="body" tone={disabled ? 'muted' : 'primary'} numberOfLines={2}>
                    {label}
                </Text>
            </Row>
        </Pressable>
    );
}

function Heading({ children }: { children: string }) {
    return (
        <Text role="caption" weight="semibold" tone="muted" accessibilityRole="header">
            {children}
        </Text>
    );
}

function announce(text: string) {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
}

/** An open chat's internet is read here, and changed in the chat details; read only while the menu is open. */
function ChatInternet({ sessionId, onDetails }: { sessionId: string; onDetails(): void }) {
    const t = useT();
    const env = useSessionEnvironment(sessionId, { enabled: true });
    const state = env.data ? t(env.data.internet ? 'env.on' : 'env.off') : env.isError ? t('env.notKnownYet') : t('sp.checking');
    return (
        <Stack gap="xs" testID="composer-menu-internet">
            <Row gap="md" align="center">
                <Icon icon={Globe} size="md" tone="secondary" />
                <Text role="body" weight="medium">
                    {`${t('env.internet')}: ${state}`}
                </Text>
            </Row>
            <Pressable accessibilityLabel={t('mobileApp.composer.internetChange')} onPress={onDetails} testID="composer-menu-internet-details">
                <Text role="label" tone="accent">
                    {t('mobileApp.composer.internetChange')}
                </Text>
            </Pressable>
        </Stack>
    );
}

/** The + button: the composer menu. Attach a photo or file, then this chat's options, then where it runs. */
export function AttachButton({ attach, options, initialOpen = false, showPaste = false }: { attach: AttachMenu; options?: ComposerOptions; initialOpen?: boolean; showPaste?: boolean }) {
    const t = useT();
    const [open, setOpen] = useState(initialOpen);
    const [canPaste, setCanPaste] = useState(false);
    // Asked when the menu opens, so Paste shows only while the clipboard holds an image.
    useEffect(() => {
        if (!open) return;
        let live = true;
        void clipboardHasImage().then((has) => live && setCanPaste(has), () => live && setCanPaste(false));
        return () => {
            live = false;
        };
    }, [open]);
    const { onPick, onError } = attach;
    const chat = options?.internet?.kind === 'chat' ? options.internet : null;
    const demo = useInDemo();
    const reason = demo ? t('mobileApp.demo.needs.attach') : onPick && onError ? attach.unavailable : (attach.unavailable ?? t('mobileApp.noPc.needs'));
    const off = !onPick || !onError || !!reason;
    const run = (act: (pick: (files: PickedFile[]) => void, fail: (name: string, message: string) => void) => void) => () => {
        setOpen(false);
        if (onPick && onError) act(onPick, onError);
    };
    const { research, internet, runsOn, private: priv } = options ?? {};
    const runsOnText = !runsOn ? '' : runsOn.place === null ? t('mobileApp.runMode.modelOnly', { name: isolate(runsOn.model, 'ltr') }) : t('mobileApp.composer.runsOn', { place: runsOn.place });
    const toggled = (label: string, on: boolean) => announce(`${label}: ${t(on ? 'env.on' : 'env.off')}`);
    const chatRows: ReactNode[] = [];
    if (research) {
        chatRows.push(
            <Switch
                key="research"
                value={research.on}
                disabled={!!research.unavailable}
                dimSwitchOnly
                onValueChange={(on) => {
                    research.onChange(on);
                    toggled(t('composer.research'), on);
                }}
                label={t('composer.research')}
                description={research.unavailable ? t('mobileApp.composer.researchUnavailable', { reason: research.unavailable }) : t('mobileApp.composer.researchHelp')}
                testID="composer-menu-research"
            />,
        );
    }
    if (internet?.kind === 'switch') {
        chatRows.push(
            <Switch
                key="internet"
                value={internet.on}
                onValueChange={(on) => {
                    internet.onChange(on);
                    toggled(t('env.internet'), on);
                }}
                label={t('env.internet')}
                description={t('mobileApp.composer.internetHelp')}
                testID="composer-menu-internet"
            />,
        );
    } else if (chat) {
        chatRows.push(
            <ChatInternet
                key="internet"
                sessionId={chat.sessionId}
                onDetails={() => {
                    setOpen(false);
                    chat.onDetails();
                }}
            />,
        );
    }
    if (priv) {
        chatRows.push(
            <Switch
                key="private"
                value={priv.on}
                disabled={priv.disabled}
                dimSwitchOnly
                onValueChange={(on) => {
                    priv.onChange(on);
                    toggled(t('composer.privateChat'), on);
                }}
                label={t('composer.privateChat')}
                description={priv.note ?? t('composer.privateChatNote')}
                testID="composer-menu-private"
            />,
        );
    }
    return (
        <>
            <IconButton icon={Plus} label={t('mobileApp.composer.menu')} onPress={() => setOpen(true)} testID="composer-attach" />
            <Sheet open={open} onClose={() => setOpen(false)}>
                <Stack gap="sm">
                    <Heading>{t('mobileApp.composer.section.attach')}</Heading>
                    {reason ? (
                        <Text role="caption" tone="secondary" testID="composer-menu-attach-off">
                            {reason}
                        </Text>
                    ) : null}
                    <AttachRow
                        label={t('mobileApp.composer.attachCamera')}
                        icon={Camera}
                        disabled={off}
                        testID="composer-menu-camera"
                        onPress={run((pick, fail) =>
                            void pickCamera().then(pick, (err: unknown) => {
                                if (!(err instanceof CameraDeniedError)) throw err;
                                fail(t('mobileApp.composer.attachCamera'), t('mobileApp.composer.cameraOff'));
                            }),
                        )}
                    />
                    <AttachRow label={t('composer.attachPhoto')} icon={Image} disabled={off} testID="composer-menu-photo" onPress={run((pick) => void pickPhotos().then(pick))} />
                    <AttachRow label={t('composer.attachFile')} icon={FileText} disabled={off} testID="composer-menu-file" onPress={run((pick) => void pickDocuments().then(pick))} />
                    {canPaste || showPaste ? (
                        <AttachRow label={t('mobileApp.composer.attachPaste')} icon={ClipboardPaste} disabled={off} testID="composer-menu-paste" onPress={run((pick, fail) => void attachPasted(pick, fail, t))} />
                    ) : null}
                    {chatRows.length > 0 ? (
                        <>
                            <Divider />
                            <Heading>{t('mobileApp.composer.section.chat')}</Heading>
                            {chatRows}
                        </>
                    ) : null}
                    {runsOn ? (
                        <>
                            <Divider />
                            <Pressable
                                accessibilityLabel={runsOnText}
                                accessibilityHint={t('mobileApp.composer.runsOnHint')}
                                onPress={() => {
                                    setOpen(false);
                                    runsOn.onOpen();
                                }}
                                testID="composer-menu-runs-on"
                            >
                                <Row gap="md" align="start">
                                    <FirstLine>
                                        <Icon icon={runsOn.place === null ? Bot : Monitor} size="md" tone="secondary" />
                                    </FirstLine>
                                    <Stack flex={1}>
                                        <Text role="body">{runsOnText}</Text>
                                    </Stack>
                                    <FirstLine>
                                        <Icon icon={ChevronRight} size="sm" tone="muted" />
                                    </FirstLine>
                                </Row>
                            </Pressable>
                        </>
                    ) : null}
                    <Button label={t('modelMenu.cancel')} variant="secondary" full onPress={() => setOpen(false)} />
                </Stack>
            </Sheet>
        </>
    );
}
