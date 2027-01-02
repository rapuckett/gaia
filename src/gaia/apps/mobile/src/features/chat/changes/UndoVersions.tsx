// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';
import { visibleName } from '@webui/utils/calendarApproval.core';

import { useT } from '@/i18n/useT';
import { Button, ChoiceList, Notice, Presence, Row, Stack, Text } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { FilePlace } from './FileNames';
import type { AlikeFiles, UndoChoices, UndoFile } from './undoChoices';

interface UndoVersionsProps {
    files: readonly UndoFile[];
    /** What the boxes decide, read as their group's name. */
    text: string;
    ticked: readonly string[];
    onChange: (ticked: string[]) => void;
    /** Each box is `<testID>-option-<path>`. */
    testID: string;
}

/** One box per file that also changed while GAIA worked: ticked, Undo goes back to the original. */
export function UndoVersions({ files, text, ticked, onChange, testID }: UndoVersionsProps) {
    const t = useT();
    const options = files.map((file) => ({
        value: file.path,
        label: t(file.turn_start === 'remove' ? 'turnChanges.removeNew' : 'turnChanges.restoreOriginal'),
        description: isolate(visibleName(file.path), 'ltr'),
        drawn: <FilePlace path={file.path} />,
    }));
    return <ChoiceList multiple options={options} value={[...ticked]} onChange={onChange} accessibilityLabel={text} testID={testID} />;
}

function Alike({ file }: { file: AlikeFiles }) {
    const t = useT();
    return (
        <Stack>
            <FilePlace path={file.path} />
            <Text role="caption" tone="muted" dir="auto" maxScale={TITLE_MAX_FONT_SCALE}>
                {t.plural('mobileApp.changes.originalAlike', file.count)}
            </Text>
        </Stack>
    );
}

/** The files whose original can't be chosen on the phone, and what undoing from the phone does with them. */
export function OriginalsOnPc({ alike, refused, testID }: Pick<UndoChoices, 'alike' | 'refused'> & { testID: string }) {
    const t = useT();
    if (!alike.length && !refused.length) return null;
    return (
        <Stack gap="sm" testID={testID}>
            {alike.map((file) => (
                <Alike key={file.path} file={file} />
            ))}
            {refused.length ? (
                <Stack gap="xs">
                    <Text role="caption" dir="auto">
                        {t('mobileApp.changes.originalOnPc')}
                    </Text>
                    {refused.map((file) => (
                        <FilePlace key={file.path} path={file.path} />
                    ))}
                </Stack>
            ) : null}
        </Stack>
    );
}

/** In place of the undo button once the list changed under an open question: nothing is undone until it is asked again. */
export function ListChanged({ onAgain, onCancel, testID }: { onAgain: () => void; onCancel: () => void; testID: string }) {
    const t = useT();
    return (
        <Presence show kind="height">
            <Stack gap="sm">
                <Notice tone="warning" message={t('mobileApp.changes.listChanged')} testID={`${testID}-changed`} />
                <Row gap="sm" wrap stack>
                    <Button size="sm" variant="secondary" label={t('mobileApp.changes.chooseAgain')} onPress={onAgain} testID={`${testID}-again`} />
                    <Button size="sm" variant="secondary" label={t('mobileApp.changes.cancel')} onPress={onCancel} testID={`${testID}-changed-cancel`} />
                </Row>
            </Stack>
        </Presence>
    );
}
