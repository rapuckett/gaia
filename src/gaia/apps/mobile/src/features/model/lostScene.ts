// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ActiveModel } from '@/api/client.types';

/** For the dev galleries: a model whose provider was removed, which the PC can no longer place. */
export const LOST_ACTIVE: ActiveModel = {
    provider: 'local', model: 'openrouter.mistralai/mistral-large-2411', display_name: 'Mistral Large 2411 Instruct', label: null,
    remote: false, inference_remote: null, is_default: false, downloaded: null, place: null,
    lost: { reason_code: 'provider_gone', message: "OpenRouter isn't connected any more, so Mistral Large 2411 Instruct can't run. Reconnect OpenRouter, or pick another model.", name: 'Mistral Large 2411 Instruct', provider_name: 'OpenRouter' },
};
