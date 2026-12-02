// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Shortfall } from '@webui/components/setup/selection';
import type { ConfirmRequest } from '../sheets/setupConfirm';
import { createContext, useContext } from 'react';

/** The screens the plan step leads to. An opener is unset until its screen is registered in PLAN_SCREENS. */
export interface PlanOpeners {
    /** Customize: the models screen. */
    openModels?: () => void;
    /** The plan's agent line, Change: Customize, scrolled to its agent picker. */
    openAgent?: () => void;
    /** The plan's agent line while Cloud is picked: only the agent picker. */
    openAgentOnly?: () => void;
    /** Cloud, Continue: the provider and key screen. */
    openKey?: () => void;
    /** "Change how memory is split": the GPU memory screen. */
    openGpu?: () => void;
    /** Continue on a tight or too-big model: asks to go on anyway, then calls `proceed`. */
    confirmNoFit?: (request: ConfirmRequest, proceed: () => void) => void;
    /** Low space, Continue: asks to go on anyway, then calls `proceed(true)`. */
    confirmLowDisk?: (short: Shortfall, proceed: (acknowledgeLowDisk: boolean) => void) => void;
}

export const PlanOpenersContext = createContext<PlanOpeners>({});

export function usePlanOpeners(): PlanOpeners {
    return useContext(PlanOpenersContext);
}
