// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SetupCatalogEntry } from '@webui/types';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useChooseVisionModel, useSetupPlan } from '@/data';
import { useReadError } from '@/features/states/WaitsForPc';
import { useT } from '@/i18n/useT';
import { Notice, Select, Stack, Text, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';
import { errorText } from './model/modelText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** A downloaded model GAIA has tested for reading images. */
const readsImages = (e: SetupCatalogEntry) => e.downloaded && (e.reads_images || e.roles.includes('vision'));

/** Which model reads images: GAIA's choice (the chat model when it can), or one the user picks. */
export function VisionSetting() {
    const pc = useNeedsPc();
    const t = useT();
    const query = useSetupPlan();
    const choose = useChooseVisionModel();
    const refused = useDeviceRefused('POST', ENDPOINTS.setupVisionModel);
    const plan = query.data;
    const readError = useReadError(query.error);

    if (!plan) {
        return isPcRefusal(query.error) ? (
            <PcOnlyNotice testID="vision-pc-only" />
        ) : readError ? (
            <Notice tone="danger" message={errorText(readError, t)} testID="vision-error" />
        ) : null;
    }

    const catalog = plan.catalog ?? [];
    const chatId = plan.chat_model?.id;
    const chat = catalog.find((e) => e.id === chatId);
    const chatReads = !!chat?.reads_images;
    const others = catalog.filter((e) => readsImages(e) && e.id !== chatId);
    const saved = plan.vision_model ?? null;
    // GAIA's choice is saved as nothing; picking the chat model is the same choice.
    const value = saved && saved !== chatId ? saved : '';
    const options = [
        { value: '', label: chatReads ? t.bare('setup.job.useChatForVision') : t.bare('settings.vision.auto') },
        ...(value && !others.some((e) => e.id === value) ? [{ value, label: value }] : []),
        ...others.map((e) => ({ value: e.id, label: e.name })),
    ];
    const note = chat && !chatReads && chat.vision_label ? t('setup.job.visionUntested', { name: chat.name }) : t('settings.vision.note');

    return (
        <SettingsAnchor name="vision">
            <Stack gap="sm">
                <Select locked={pc}
                    label={t('setup.job.vision')}
                    value={value}
                    options={options}
                    onChange={(id) => {
                        choose.reset();
                        choose.mutate(id || null);
                    }}
                    disabled={choose.isPending || refused}
                    testID="vision-model"
                />
                <Text role="caption" tone="muted">{note}</Text>
                {refused || isPcRefusal(choose.error) ? (
                    <PcOnlyNotice testID="vision-pc-only" />
                ) : choose.error ? (
                    <Presence show kind="height"><Notice tone="danger" message={errorText(choose.error, t)} testID="vision-error" /></Presence>
                ) : null}
            </Stack>
        </SettingsAnchor>
    );
}
