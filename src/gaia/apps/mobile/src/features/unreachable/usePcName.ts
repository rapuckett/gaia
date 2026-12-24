// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepTogether } from '@webui/i18n/registry';

import { isCurrentPc, usePairedPcs } from '@/features/pairing/pairedPcs';
import { useActiveConnection } from '@/features/pairing/routes';
import { useT } from '@/i18n/useT';

/** The name of the PC in use, isolated for a sentence in any language; "your PC" until the list is read. */
export function usePcName(): string {
    const t = useT();
    const connection = useActiveConnection();
    const name = usePairedPcs().data?.find((pc) => isCurrentPc(pc, connection))?.name;
    return name ? keepTogether(name) : t('mobileApp.unreachable.yourPc');
}
