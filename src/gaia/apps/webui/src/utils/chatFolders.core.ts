// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SessionEnvironment } from '../types/sessionPanel';

/** The folders a chat's chip names: those the user gave it, then the working folder. */
export function chipFolders(folders: SessionEnvironment['folders']): SessionEnvironment['folders'] {
    return [
        ...folders.filter((f) => f.source === 'added' && f.kind === 'folder'),
        ...folders.filter((f) => f.source === 'working_folder'),
    ];
}
