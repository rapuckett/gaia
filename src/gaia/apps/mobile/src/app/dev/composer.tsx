// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { useEffect, useRef, useState } from 'react';

import { MAX_MESSAGE_CHARS } from '@webui/utils/messageLimits';

import { COMPOSER_MENU_STATES, ComposerMenusGallery, type ComposerMenuState } from '@/features/composer/ComposerMenusGallery';
import { Composer, type Attachments, type ComposerControl, FolderChip, PermissionChip } from '@/features/composer';
import { ControlChip } from '@/features/composer/ControlChip';
import { HeldGallery } from '@/features/new-chat/HeldGallery';
import { NEW_CHAT_SCENES, NewChatScenes, type NewChatScene } from '@/features/new-chat/NewChatScenes';
import { useT } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { uploadRefusalText } from '@webui/utils/uploadErrors';
import { Divider, Screen, Stack, UIProvider } from '@/ui';
import { Cpu } from '@/ui/icons';

const fixture = (emptyFileError: string): Attachments['items'] => [
    { id: 'a', key: 'a', name: 'quarterly-report-final-v3.pdf', uri: '', isImage: false, isMedia: false, status: 'uploading', progress: 40 },
    { id: 'b', key: 'b', name: 'standup-recording.m4a', uri: '', isImage: false, isMedia: true, status: 'uploaded' },
    { id: 'c', key: 'c', name: 'notes.doc', uri: '', isImage: false, isMedia: false, status: 'failed', error: emptyFileError },
    { id: 'd', key: 'd', name: 'IMG_2041.jpg', uri: 'https://picsum.photos/id/237/48', isImage: true, isMedia: false, status: 'uploaded' },
];
const noop = () => {};
const attachmentsFixture = (emptyFileError: string): Attachments => ({
    items: fixture(emptyFileError),
    add: noop,
    restore: noop,
    addFailed: noop,
    remove: noop,
    similar: [],
    resolveSimilar: noop,
    retryFailed: noop,
    clear: noop,
    uploading: true,
    hasUploaded: true,
    compose: (text) => text,
});

/** /dev/composer?state=pasteOffer: a 205-line paste arrives after a question, so the offer shows above the box. */
function PasteOfferScene() {
    const control = useRef<ComposerControl>(null);
    const [text, setText] = useState('Can you summarize this log?\n');
    const [items, setItems] = useState<Attachments['items']>([]);
    useEffect(() => {
        control.current?.pasteText(Array.from({ length: 205 }, (_, i) => `2026-12-12 09:${String(i % 60).padStart(2, '0')} INFO step ${i + 1} finished`).join('\n'));
    }, []);
    const attachments: Attachments = { ...attachmentsFixture(''), items, add: (files) => setItems(files.map((f, i) => ({ id: `p${i}`, key: f.name, name: f.name, uri: f.uri, isImage: false, isMedia: false, status: 'uploaded' }))), hasUploaded: items.length > 0, uploading: false };
    return (
        <UIProvider>
            <Screen keyboard="avoid" footerBleed footer={<Composer ref={control} value={text} onChange={setText} onSend={noop} attachments={attachments} />} />
        </UIProvider>
    );
}

/** /dev/composer?state=uploadsFailed or repeats: what the box offers for interrupted uploads and for files picked twice. */
function UploadsScene({ repeats }: { repeats: boolean }) {
    const t = useT();
    const base = attachmentsFixture('');
    const failed = (id: string, name: string, error: string, retryable: boolean) => ({ id, key: id, name, uri: '', isImage: false, isMedia: false, status: 'failed' as const, error, retryable });
    const attachments: Attachments = {
        ...base,
        items: repeats
            ? [{ ...base.items[1]!, id: 'r', name: 'quarterly-report-final-v3.pdf' }]
            : [failed('x', 'quarterly-report-final-v3.pdf', t('composer.upload.unconfirmed'), true), failed('y', 'notes.txt', t('composer.upload.empty'), false)],
        similar: repeats ? [{ uri: 'a', name: 'quarterly-report-final-v3.pdf' }, { uri: 'b', name: 'IMG_2041.jpg' }] : [],
        uploading: false,
        hasUploaded: repeats,
    };
    return (
        <UIProvider>
            <Screen keyboard="avoid" footerBleed footer={<Composer value="Summarize these" onChange={noop} onSend={noop} attachments={attachments} />} />
        </UIProvider>
    );
}

/** The message box and the new-chat screen; `?state=<name>`, `&lang=ar` for another language. */
export default function ComposerGalleryRoute() {
    const t = useT();
    const { state, lang } = useLocalSearchParams<{ state?: string; lang?: string }>();
    const [text, setText] = useState('');
    useEffect(() => {
        if (!lang || !devGalleryEnabled()) return;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    if (state === 'blocked') {
        return (
            <UIProvider>
                <Screen keyboard="avoid" footerBleed footer={<Composer onSend={noop} disabledReason={t('chat.retiredReadOnly', { agent: 'chat' })} />} />
            </UIProvider>
        );
    }
    if (state === 'held') return <HeldGallery />;
    if (state === 'pasteOffer') return <PasteOfferScene />;
    if (state === 'uploadsFailed' || state === 'repeats') return <UploadsScene repeats={state === 'repeats'} />;
    if ((NEW_CHAT_SCENES as readonly string[]).includes(state ?? '')) return <NewChatScenes key={state} state={state as NewChatScene} />;
    if (state && (COMPOSER_MENU_STATES as readonly string[]).includes(state)) return <ComposerMenusGallery key={state} state={state as ComposerMenuState} />;
    const folder = { path: '/Users/Shared/GAIA demo/Projects/gaia', name: 'gaia-notes', gaia_folder: false, choosable: false };
    const chipRow = (running = false, value?: string) => (
        <Composer
            onSend={noop}
            onStop={noop}
            running={running}
            value={value}
            onChange={value === undefined ? undefined : noop}
            leftControls={
                <>
                    <FolderChip folder={folder} />
                    <PermissionChip mode="ask" onChange={noop} />
                </>
            }
            rightControls={<ControlChip chip="model" icon={Cpu} menu label="Gemma 4 E4B" testID="gallery-model-chip" />}
        />
    );
    return (
        <UIProvider>
            <Screen scroll keyboard="avoid">
                <Stack gap="md">
                    <Composer value={text} onChange={setText} onSend={noop} />
                    <Divider />
                    <Composer onSend={noop} attachments={attachmentsFixture(uploadRefusalText('empty_file', null, '', t))} />
                    <Divider />
                    <Composer onSend={noop} running onStop={noop} />
                    <Divider />
                    <Composer onSend={noop} starting />
                    <Divider />
                    {chipRow()}
                    <Divider />
                    <Stack maxWidth={320}>{chipRow()}</Stack>
                    <Divider />
                    {chipRow(true)}
                    <Divider />
                    {chipRow(true, 'Summarize it')}
                    <Divider />
                    <Stack maxWidth={360}>{chipRow(true, 'Summarize it')}</Stack>
                    <Divider />
                    <Stack maxWidth={340}>{chipRow(true, 'Summarize it')}</Stack>
                    <Divider />
                    <Composer onSend={noop} disabledReason={t('composer.starting')} />
                    <Divider />
                    <Composer value={'x'.repeat(MAX_MESSAGE_CHARS + 1)} onChange={noop} onSend={noop} />
                </Stack>
            </Screen>
        </UIProvider>
    );
}
