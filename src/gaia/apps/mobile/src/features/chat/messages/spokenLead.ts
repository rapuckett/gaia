// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { leadLine } from '@webui/voice/spoken';

/** A voice turn's answer without its `<spoken>` tags: the spoken summary as the first paragraph, then the detail. */
export function withoutSpokenTags(content: string): string {
    const { lead, body } = leadLine(content);
    return lead ? `${lead}\n\n${body}`.trim() : body;
}
