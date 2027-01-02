// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Attachment } from './useAttachments';

const failed = (id: string, name: string, error: string, retryable: boolean): Attachment => ({ id, key: id, name, uri: '', isImage: false, isMedia: false, status: 'failed', error, retryable });

/** Developer gallery: one upload that can be tried again and one that can't. */
export const FAILED_FILES: Attachment[] = [
    failed('x', 'quarterly-report-final-v3.pdf', 'GAIA couldn’t confirm the upload. Try again.', true),
    failed('y', 'notes.txt', 'This file is empty.', false),
];
