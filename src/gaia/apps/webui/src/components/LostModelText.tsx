// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '../i18n/useT';
import type { LostModel } from '../types';
import { lostModelNameInText, lostModelText } from '../utils/lostModel';

/** The lost-model sentence with the model's name kept on one line. */
export function LostModelText({ lost }: { lost: LostModel }) {
    const t = useT();
    const text = lostModelText(t, lost);
    const name = lostModelNameInText(lost);
    const at = text.indexOf(name);
    if (at < 0) return <>{text}</>;
    return <>{text.slice(0, at)}<bdi dir="ltr" className="whole-name">{name}</bdi>{text.slice(at + name.length)}</>;
}
