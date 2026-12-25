// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext } from 'react';

/** Whether the message box's page is the one on screen: a page behind another stays mounted, and must not go on listening. */
export const PageShown = createContext(true);

export const usePageShown = () => useContext(PageShown);
