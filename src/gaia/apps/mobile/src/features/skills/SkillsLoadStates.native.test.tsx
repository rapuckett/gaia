// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describeLoadStates } from '@/test-support/loadStates';

import { SkillsBody } from './SkillsScreen';

describeLoadStates({
    name: 'SkillsBody',
    screen: () => <SkillsBody onTry={jest.fn()} />,
    emptyData: { skills: { skills: [], invalid: {} } as never },
    emptyText: 'No skills are installed.',
});
