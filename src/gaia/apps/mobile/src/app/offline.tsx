// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';

import { OfflineChatScreen, offlineEngineAvailable } from '@/features/offline';

/** The on-phone engine's chat; only a build that links the engine can open it. `resume` keeps the chat already on screen. */
export default function Offline() {
    const router = useRouter();
    const { resume } = useLocalSearchParams<{ resume?: string }>();
    if (!offlineEngineAvailable()) return <Redirect href="/" />;
    return <OfflineChatScreen resume={resume === '1'} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
