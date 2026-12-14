// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describeLoadStates } from '@/test-support/loadStates';

import Permissions from './Permissions';

describeLoadStates({
    name: 'Permissions pane',
    screen: () => <Permissions />,
    emptyText: /./,
});
