// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import React from 'react';
import './breakableAtFolders.css';

/** The path with a line break allowed only after each folder; every name stays whole while it fits a line. */
export function breakableAtFolders(text: string): React.ReactNode {
    return text.split(/(?<=[\\/])/).map((part, i) => <React.Fragment key={i}>{i > 0 && <wbr />}<span className="file-path-part">{part}</span></React.Fragment>);
}
