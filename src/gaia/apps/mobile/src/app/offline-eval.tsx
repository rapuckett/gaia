// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useRouter } from 'expo-router';

import { offlineEngineAvailable } from '@/features/offline';
import { OfflineEvalScreen } from '@/features/offline/eval/OfflineEvalScreen';

/** The offline eval runner; only a build that links the engine can open it. */
export default function OfflineEval() {
    const router = useRouter();
    if (!offlineEngineAvailable()) return <Redirect href="/" />;
    return (
        <OfflineEvalScreen
            onBack={() => (router.canGoBack() ? router.back() : router.replace('/settings/developer'))}
            onChangeModel={() => router.push('/offline')}
        />
    );
}
