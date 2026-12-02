// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { VoiceGallery } from '@/features/voice/modeScenes';
import { Screen, Stack, Text } from '@/ui';

/** Voice mode on the fake native engine, one scene per state; `?state=<name>` (see VOICE_SCENES), plus `spoken-lead`. */
export default function VoiceGalleryRoute() {
    const { state = 'listening' } = useLocalSearchParams<{ state?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    return (
        <VoiceGallery
            key={state}
            state={state}
            fallback={(names) => (
                <Screen scroll>
                    <Stack gap="sm" padding="lg">
                        <Text role="title">{`No voice scene "${state}"`}</Text>
                        {names.map((name) => (
                            <Text key={name}>{name}</Text>
                        ))}
                    </Stack>
                </Screen>
            )}
        />
    );
}
