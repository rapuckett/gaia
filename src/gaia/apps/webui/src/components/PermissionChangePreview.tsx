// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { useT } from '../i18n/useT';
import { CodeBlock } from './PermissionPrompt';
import { CHANGE_PREVIEW_LINES, editLines, fileChange, fileText, fileUnseen } from '../utils/permissionChange.core';
import { linesLeftOut } from '../utils/cardLeft';
import { FileLine } from './IsolatedRuns';
import { fileRunStyle, type RunStyle } from '../utils/bidiRuns.core';
import { lineClass } from './render/primitiveShared';
import './render/render.css';
import './PermissionChangePreview.css';

export { editLines, fileChange, fileText, fileUnseen };

function EditDiff({ lines, style }: { lines: string[]; style: RunStyle }) {
    const t = useT();
    const [expanded, setExpanded] = useState(false);
    const long = lines.length > CHANGE_PREVIEW_LINES;
    const shown = long && !expanded ? lines.slice(0, CHANGE_PREVIEW_LINES) : lines;
    return (
        <>
            <pre dir="ltr" className="render-diff__body perm-card-diff" data-testid="perm-edit-diff" {...(shown === lines ? {} : linesLeftOut(lines.map((line) => fileText(line, true)), shown.length))}>
                {shown.map((line, i) => <div key={i} className={lineClass(line)}><FileLine text={fileText(line, true)} style={style} /></div>)}
            </pre>
            {long && (
                <button type="button" className="perm-card-args-toggle" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
                    {expanded ? t('prompt.showLess') : t('prompt.showAllLines', { n: lines.length })}
                </button>
            )}
        </>
    );
}

/** Whether a previewed change holds characters that don't show. */
export function changeUnseen(tool: string | undefined, args: Record<string, unknown>): boolean {
    const change = fileChange(tool, args);
    if (!change) return false;
    return change.kind === 'edit' ? fileUnseen(args.old_content) || fileUnseen(args.new_content) : fileUnseen(change.text);
}

/** The file content a write will save, or the lines an edit will change, as they will land. */
export function ChangePreview({ tool, args }: { tool: string | undefined; args: Record<string, unknown> }) {
    const t = useT();
    const change = fileChange(tool, args);
    if (!change) return null;
    // A character that hides or reorders text would make the preview read unlike the file.
    const path = typeof args.file_path === 'string' ? args.file_path : typeof args.path === 'string' ? args.path : '';
    const style = fileRunStyle(path, change.kind === 'edit' ? (typeof args.new_content === 'string' ? args.new_content : '') : change.text);
    return (
        <div className="perm-card-change">
            <p className="perm-card-change-label">
                {t(change.kind === 'edit' ? 'prompt.willChange' : change.kind === 'append' ? 'prompt.willAppend' : 'prompt.willWrite')}
            </p>
            {change.kind === 'edit'
                ? <EditDiff lines={change.lines} style={style} />
                : change.text
                ? <CodeBlock code={fileText(change.text, true)} previewLines={CHANGE_PREVIEW_LINES} testId="perm-write-preview" exact isolateRuns lineStyle={style} />
                : <p className="perm-card-detail">{t('prompt.emptyFile')}</p>}
        </div>
    );
}
