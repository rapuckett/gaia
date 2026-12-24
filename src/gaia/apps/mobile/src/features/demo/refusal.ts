// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GaiaError } from '@/api/errors';

/** What the demo answers for anything it has no sample of. Not a failure, so it is shown in a neutral tone. */
export class DemoRefusal extends GaiaError {}

const KEYS = new Set(['connectProvider', 'addProvider']);
const MODELS = new Set(['downloadModel', 'downloadSetupModel', 'checkCustomModel', 'addCustomModel', 'loadModel', 'startAgentDownload', 'installAgent', 'startSetup']);
const UPLOADS = new Set(['uploadFile', 'uploadDocument', 'indexFolder']);

export function refusal(method: string): DemoRefusal {
    if (KEYS.has(method)) return new DemoRefusal('mobileApp.demo.needs.keys');
    if (MODELS.has(method)) return new DemoRefusal('mobileApp.demo.needs.models');
    if (UPLOADS.has(method)) return new DemoRefusal('mobileApp.demo.needs.attach');
    return new DemoRefusal('mobileApp.noPc.needs');
}

export const refusalTone = (error: unknown): 'info' | 'danger' => (error instanceof DemoRefusal ? 'info' : 'danger');
