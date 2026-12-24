// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SystemStatus } from '@webui/types';

import { statusFlags } from './statusText';

const base = {
    lemonade_running: true,
    model_loaded: null,
    model_downloaded: false,
    default_model_name: 'some-model',
} as unknown as SystemStatus;

describe('statusFlags', () => {
    it('reads where the model runs from the backend', () => {
        expect(statusFlags({ ...base, default_model_place: 'cloud', default_model_is_cloud: true })).toMatchObject({
            cloud: true,
            placeUnknown: false,
            notDownloaded: false,
        });
        expect(statusFlags({ ...base, default_model_place: 'this_pc', default_model_is_cloud: false })).toMatchObject({
            cloud: false,
            placeUnknown: false,
            notDownloaded: true,
        });
        expect(statusFlags({ ...base, default_model_place: 'unknown', default_model_is_cloud: true })).toMatchObject({
            cloud: false,
            placeUnknown: true,
        });
    });

    it('never takes an older backend\'s "not cloud" as proof of this PC', () => {
        expect(statusFlags({ ...base, default_model_is_cloud: false })).toMatchObject({ cloud: false, placeUnknown: true });
        expect(statusFlags({ ...base, default_model_is_cloud: true })).toMatchObject({ cloud: true, placeUnknown: false });
    });
});
