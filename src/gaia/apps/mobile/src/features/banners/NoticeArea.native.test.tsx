// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { ThemeProvider } from '@/ui';

import { NoticeArea } from './NoticeArea';

it('stops growing at 40% of the room there is, less when the keyboard takes some', async () => {
    const capped = () => StyleSheet.flatten(screen.getByTestId('notice-area').props.style).maxHeight;
    await render(<NoticeArea room={500}><Text>notice</Text></NoticeArea>, { wrapper: ThemeProvider });
    expect(capped()).toBe(200);
    await screen.rerender(<NoticeArea room={280}><Text>notice</Text></NoticeArea>);
    expect(capped()).toBe(112);
});
