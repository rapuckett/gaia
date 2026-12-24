// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Privacy policies by the PC's provider id, each checked on the provider's own site; a provider without one shows no link. */
export const PRIVACY_POLICIES: Readonly<Record<string, string>> = {
    claude: 'https://www.anthropic.com/legal/privacy',
    fireworks: 'https://fireworks.ai/privacy-policy',
    openai: 'https://openai.com/policies/privacy-policy/',
};
