// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';

import { useT } from '@/i18n/useT';
import { Button, Disclosure, Notice, Row, Stack, Text, wholeFolderNames } from '@/ui';

import { FileNames } from './FileNames';

interface ConflictNoticeProps {
    message: string;
    /** The files the PC named; without a list, its sentence is shown instead. */
    files?: string[];
    detail?: string;
    onKeep: () => void;
    /** Prefixes the testIDs: `-message`, `-keep`, `-details-toggle`, `-details-text`. */
    testID: string;
}

function Details({ children, testID }: { children: ReactNode; testID: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Disclosure title={t('failedTurn.details')} open={open} onToggle={() => setOpen((v) => !v)} headerTestID={`${testID}-details-toggle`}>
            {children}
        </Disclosure>
    );
}

/** The PC's own words, folded under "Details". TestIDs: `-details-toggle`, `-details-text`. */
export function PcDetails({ text, testID }: { text: string; testID: string }) {
    return (
        <Details testID={testID}>
            <Text role="caption" tone="muted" dir="ltr" path accessibilityLabel={text} testID={`${testID}-details-text`}>
                {wholeFolderNames(text)}
            </Text>
        </Details>
    );
}

/** An undo stopped by later changes: what happened, "Keep them", and the PC's account behind "Details". */
export function ConflictNotice({ message, files, detail, onKeep, testID }: ConflictNoticeProps) {
    const t = useT();
    return (
        <Notice tone="warning" message={message} testID={`${testID}-message`}>
            <Stack gap="sm">
                <Row gap="sm" wrap stack>
                    <Button size="sm" variant="secondary" label={t('chg.keep')} onPress={onKeep} testID={`${testID}-keep`} />
                </Row>
                {files ? (
                    <Details testID={testID}>
                        <FileNames paths={files} testID={`${testID}-details-text`} />
                    </Details>
                ) : detail ? (
                    <PcDetails text={detail} testID={testID} />
                ) : null}
            </Stack>
        </Notice>
    );
}

interface PartialNoticeProps {
    message: string;
    /** The files left as they were. */
    files: string[];
    detail?: string;
    /** Prefixes the testIDs: `-partial`, `-partial-files`, `-details-toggle`, `-details-text`. */
    testID: string;
}

/** An undo that stopped part-way: the counts, the files left as they were, and the PC's account behind "Details". */
export function PartialNotice({ message, files, detail, testID }: PartialNoticeProps) {
    return (
        <Notice tone="danger" message={message} testID={`${testID}-partial`}>
            <Stack gap="sm">
                <FileNames paths={files} testID={`${testID}-partial-files`} />
                {detail ? <PcDetails text={detail} testID={testID} /> : null}
            </Stack>
        </Notice>
    );
}
