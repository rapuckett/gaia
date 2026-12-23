// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';

import { SkillsBody } from '@/features/skills';

export default function Skills() {
    return (
        <SkillsBody
            onTry={(name, prompt) => router.replace({ pathname: '/new', params: { prompt, promptId: `skill:${name}:${Date.now()}` } })}
        />
    );
}
