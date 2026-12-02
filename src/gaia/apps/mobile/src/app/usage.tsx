// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';

import { UsageScreen } from '@/features/usage';

export default function Usage() {
    const router = useRouter();
    return <UsageScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
