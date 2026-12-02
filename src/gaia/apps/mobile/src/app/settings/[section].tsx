// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { SETTINGS_FOCUS_KEYS } from '@/features/nav/focusKeys';
import { useRefetchOnFocus } from '@/features/nav/useRefetchOnFocus';
import { SettingsSectionScreen } from '@/features/settings';

export default function SettingsSection() {
    useRefetchOnFocus(SETTINGS_FOCUS_KEYS);
    return <SettingsSectionScreen />;
}
