// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useRouter } from 'expo-router';

import { OfflineChatScreen, offlineEngineAvailable, useOfflineStore } from '@/features/offline';

/** The on-phone engine's chat; only a build that links the engine, with the developer switch on, can open it. */
export default function Offline() {
    const router = useRouter();
    const enabled = useOfflineStore((s) => s.enabled);
    if (!offlineEngineAvailable() || !enabled) return <Redirect href="/" />;
    return <OfflineChatScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/settings/developer'))} />;
}
