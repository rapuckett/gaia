// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ActiveModel, PreflightReport, SetupPlan } from '@/api/client.types';
import type { Translate } from '@/i18n/useT';

import { chatModelName, detectedLine } from './summary';

const plan = {
    chat_model: { id: 'gemma' },
    catalog: [{ id: 'gemma', name: 'Gemma 4 E4B' }],
} as unknown as SetupPlan;

describe('chatModelName', () => {
    it('names the active model, else the plan\'s chat model', () => {
        const cloud = { model: 'kimi-k2', label: null, display_name: 'Kimi K2', remote: true } as unknown as ActiveModel;
        expect(chatModelName(cloud, plan)).toBe('Kimi K2');
        expect(chatModelName({ ...cloud, label: 'My pick' }, plan)).toBe('My pick');
        expect(chatModelName(undefined, plan)).toBe('Gemma 4 E4B');
        expect(chatModelName({ ...cloud, model: null }, plan)).toBe('Gemma 4 E4B');
        expect(chatModelName(undefined, undefined)).toBeNull();
    });
});

describe('detectedLine', () => {
    const t = Object.assign((key: string) => key, { locale: 'en' }) as unknown as Translate;

    it('lists every GPU the PC reports, then the NPU', () => {
        const hardware = { gpu_name: 'Radeon A', gpu_names: ['Radeon A', 'Radeon B'], npu_detected: true } as PreflightReport;
        expect(detectedLine(t, undefined, hardware)).toBe('Radeon A · Radeon B · setup.checks.npu');
    });

    it('falls back to the single GPU name when no list comes', () => {
        expect(detectedLine(t, undefined, { gpu_name: 'Radeon A' } as PreflightReport)).toBe('Radeon A');
    });
});
