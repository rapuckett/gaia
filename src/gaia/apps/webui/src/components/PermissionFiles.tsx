// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { pluralKey } from '../i18n/registry';
import { useT } from '../i18n/useT';
import { askedFilesUnseen, type AskedFile, type AskedFiles } from '../utils/permissionFiles.core';
import { CHANGE_PREVIEW_LINES, fileText } from '../utils/permissionChange.core';
import { visibleStrict } from './CalendarApproval';
import { MarkedText, markLtr } from './MarkedText';
import { IsolatedRuns, LtrValue } from './IsolatedRuns';
import { fileRunStyle } from '../utils/bidiRuns.core';
import { CodeBlock } from './PermissionPrompt';
import './PermissionFiles.css';

/** Where a path's folder part ends: after its last separator. */
const folderEnd = (path: string) => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;

/** A path whole, never cut: the folder muted, the name in normal tone, a line break only after a separator (and inside a part only when it is wider than the row). */
export function PathText({ path }: { path: string }) {
    const shown = visibleStrict(path);
    const at = folderEnd(shown);
    const piece = (text: string) => text.split(/(?<=[\\/])/).map((part, i) => (
        <Fragment key={i}>{i > 0 && <wbr />}<IsolatedRuns text={part} /></Fragment>
    ));
    return (
        <bdi dir="ltr" className="perm-path" data-testid="perm-path">
            {at > 0 && <span className="perm-path-dir">{piece(shown.slice(0, at))}</span>}
            <span className="perm-path-name">{piece(shown.slice(at))}</span>
        </bdi>
    );
}

/** Every row of a list, none left out: a hidden name could be allowed unseen. */
function FullList<T>({ items, row, testId }: { items: T[]; row: (item: T, i: number) => ReactNode; testId: string }) {
    return (
        <ul className="perm-files" data-testid={testId}>
            {items.map((item, i) => <li key={i}>{row(item, i)}</li>)}
        </ul>
    );
}

function FileRow({ file }: { file: AskedFile }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" className="perm-file" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
                <ChevronRight size={14} className={open ? 'is-open' : ''} aria-hidden="true" />
                <span className="perm-file-path"><PathText path={file.path} /></span>
                {file.append && <span className="perm-file-note">{t('prompt.files.added')}</span>}
            </button>
            {open && (file.content
                ? <div className="perm-card-change"><CodeBlock code={fileText(file.content, true)} previewLines={CHANGE_PREVIEW_LINES} testId="perm-file-content" exact isolateRuns lineStyle={fileRunStyle(file.path, file.content)} /></div>
                : <p className="perm-card-detail">{t('prompt.emptyFile')}</p>)}
        </>
    );
}

/** Exactly what each answer covers. `folder` is the one a lasting answer is offered for. */
export function FilesCover({ asked, folder }: { asked: AskedFiles | null; folder?: string }) {
    const t = useT();
    // One paragraph per language, bracketed once: the whole Arabic first, then one English gloss.
    const text = t.compose((say) => [
        asked && say(pluralKey('prompt.files.covers', asked.files.length), { n: asked.files.length }),
        asked?.outside && !asked.exists && say('prompt.files.readBack'),
        folder && say(asked ? 'prompt.files.folderCovers' : 'prompt.files.readingCovers', { folder: markLtr(folder) }),
    ].filter(Boolean).join(' '));
    return (
        <p className="perm-card-detail perm-files-covers" data-testid="perm-files-covers">
            <MarkedText text={text} />
        </p>
    );
}

/** A file that is already there. */
export function FilesExists({ asked }: { asked: AskedFiles }) {
    const t = useT();
    if (!asked.exists) return null;
    return (
        <p className="perm-card-risk" role="note" data-testid="perm-files-exists">
            {t(asked.files[0].append ? 'prompt.files.existsAdd' : 'prompt.files.exists')}
        </p>
    );
}

/** Characters that don't show, in one of a list's files; a single file's preview says so itself. */
export function FilesUnseen({ asked }: { asked: AskedFiles }) {
    const t = useT();
    if (asked.files.length < 2 || !askedFilesUnseen(asked)) return null;
    return <p className="perm-card-risk" role="note" data-testid="perm-change-unseen">{t('prompt.unseenChars')}</p>;
}

/** Where the files go and what they hold. */
export function FilesApproval({ asked, children, warned = true }: { asked: AskedFiles; children?: ReactNode; warned?: boolean }) {
    const t = useT();
    const many = asked.files.length > 1;
    return (
        <>
            <p className="perm-card-detail" data-testid="perm-files-folder">
                <MarkedText text={t(asked.outside ? 'prompt.files.inOutside' : 'prompt.files.in', { folder: markLtr(visibleStrict(asked.folder)) })} />
            </p>
            {warned && <FilesExists asked={asked} />}
            {many ? <FullList items={asked.files} row={(file) => <FileRow file={file} />} testId="perm-files" /> : children}
            {warned && <FilesUnseen asked={asked} />}
        </>
    );
}

/** The files a folder card asks to read, each by its whole path. */
export function PathList({ paths }: { paths: string[] }) {
    return <FullList items={paths} row={(path) => <code dir="ltr" className="perm-path-code"><PathText path={path} /></code>} testId="perm-paths" />;
}
