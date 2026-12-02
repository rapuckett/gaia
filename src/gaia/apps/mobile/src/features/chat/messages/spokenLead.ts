// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { leadLine } from '@webui/voice/spoken';

/** A voice turn's answer without its `<spoken>` tags: the spoken summary as the first paragraph, then the detail. */
export function withoutSpokenTags(content: string): string {
    const { lead, body } = leadLine(content);
    return lead ? `${lead}\n\n${body}`.trim() : body;
}

/** The spoken summary and the detail apart, so the lead can be shown as plain text above the Markdown answer. */
export function splitSpokenLead(content: string): { lead: string; body: string } {
    return leadLine(content);
}
