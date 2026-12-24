// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { onUnpair, onWipeAll } from '@/features/pairing/unpairListeners';
import { forgetPcConsent, loadCloudConsent, wipeCloudConsent } from '@/state/cloudConsent';

/** Reads the saved answers, and drops a PC's when it is unpaired from either side. Call once at launch. */
export function installCloudConsent(): void {
    void loadCloudConsent();
    onUnpair((pcId) => forgetPcConsent(pcId));
    onWipeAll(wipeCloudConsent);
}
