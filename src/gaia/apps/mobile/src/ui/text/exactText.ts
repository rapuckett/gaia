// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext } from 'react';

/** Set where every character shown must be exact, such as an approval card: nothing under it is rewritten for drawing. */
export const ExactText = createContext(false);
