// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentProps } from 'react';

import { ModelRestoreNotice } from './ModelRestoreNotice';
import { RetiredModelNotice } from './RetiredModelNotice';

/** The notices about the chat model, one at a time: the moved one waits until the other is gone. */
export function ModelNotices(props: Omit<ComponentProps<typeof ModelRestoreNotice>, 'then'>) {
    return <ModelRestoreNotice {...props} then={(shown) => <RetiredModelNotice held={shown} />} />;
}
