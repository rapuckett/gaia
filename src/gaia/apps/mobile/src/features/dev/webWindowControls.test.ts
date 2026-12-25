// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { controlsParam } from './webWindowControls';

describe('the web gallery window controls switch', () => {
    it('reads ?controls=x,y,width,height and ignores anything else', () => {
        expect(controlsParam('?state=chat&controls=21,11,41,22')).toEqual({ x: 21, y: 11, width: 41, height: 22 });
        for (const search of ['', '?controls=', '?controls=21,11,41', '?controls=a,1,2,3', '?controls=1,,2,3']) expect(controlsParam(search)).toBeNull();
    });
});
