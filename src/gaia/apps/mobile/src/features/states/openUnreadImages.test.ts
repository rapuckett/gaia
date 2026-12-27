// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';

import { openUnreadImages } from './openUnreadImages';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));

it('opens the image setting, or Documents', () => {
    openUnreadImages('setting');
    expect(router.push).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ section: 'images', target: 'vision' }) }), { withAnchor: true });
    openUnreadImages('documents');
    expect(router.navigate).toHaveBeenCalledWith({ pathname: '/documents', params: { chat: undefined } });
});
