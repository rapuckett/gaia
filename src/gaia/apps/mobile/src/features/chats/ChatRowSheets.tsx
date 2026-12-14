// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { MAX_SESSION_TITLE_CHARS } from '@webui/utils/constants';

import { useT } from '@/i18n/useT';
import { ActionSheet, Button, Row, Sheet, Stack, TextField, useSheetDraft, type SheetAction, type SheetCloseReason } from '@/ui';
import { Copy, Hash, Pencil, Pin, PinOff, Trash2 } from '@/ui/icons';

import { deleteConfirmLabel, renamedTitle, rowActions, type ChatRow, type RowAction } from './chatList';

export type RowSheet = { row: ChatRow; mode: 'menu' | 'rename' | 'delete' };

export interface ChatRowSheetsProps {
    target: RowSheet | null;
    onTarget: (target: RowSheet | null) => void;
    onRename: (id: string, title: string) => void;
    onSetPinned: (id: string, pinned: boolean) => void;
    onDelete: (id: string) => void;
    onCopy: (kind: 'copyId' | 'copyTitle', row: ChatRow) => void;
}

const ICONS = { rename: Pencil, pin: Pin, unpin: PinOff, copyId: Hash, copyTitle: Copy, delete: Trash2 } as const;

/** The "⋯" menu and the two steps it opens: the rename field and the delete confirm. */
export function ChatRowSheets({ target, onTarget, onRename, onSetPinned, onDelete, onCopy }: ChatRowSheetsProps) {
    const t = useT();
    const close = () => onTarget(null);
    const row = target?.row;
    if (!row) return null;
    const label: Record<RowAction, string> = {
        rename: t('row.rename'),
        pin: t('row.pin'),
        unpin: t('row.unpin'),
        copyId: t('row.copySessionId'),
        copyTitle: t('row.copyTitle'),
        delete: t('row.delete'),
    };
    const run: Record<RowAction, () => void> = {
        rename: () => onTarget({ row, mode: 'rename' }),
        pin: () => onSetPinned(row.id, true),
        unpin: () => onSetPinned(row.id, false),
        copyId: () => onCopy('copyId', row),
        copyTitle: () => onCopy('copyTitle', row),
        delete: () => onTarget({ row, mode: 'delete' }),
    };
    const actions: SheetAction[] = rowActions(row).map((a) => ({
        label: label[a],
        icon: ICONS[a],
        destructive: a === 'delete',
        onPress: run[a],
    }));
    const confirmLabel = deleteConfirmLabel(row, t);

    return (
        <>
            <ActionSheet open={target.mode === 'menu'} onClose={close} actions={actions} title={t('row.actions')} />
            <ActionSheet
                open={target.mode === 'delete'}
                onClose={close}
                message={t('row.deleteMemoryNote')}
                actions={[
                    {
                        label: confirmLabel,
                        icon: Trash2,
                        destructive: true,
                        testID: 'row-delete-confirm',
                        onPress: () => onDelete(row.id),
                    },
                ]}
            />
            {target.mode === 'rename' ? (
                <RenameSheet key={row.id} row={row} onClose={close} onSave={(title) => onRename(row.id, title)} />
            ) : null}
        </>
    );
}

function RenameSheet({ row, onClose, onSave }: { row: ChatRow; onClose: () => void; onSave: (title: string) => void }) {
    const t = useT();
    const [draft, setDraft, clearDraft] = useSheetDraft(`chat-rename:${row.id}`, row.title);
    const finish = (reason?: SheetCloseReason) => {
        if (reason !== 'blur') clearDraft();
        onClose();
    };
    const save = () => {
        const title = renamedTitle(draft, row.title);
        finish();
        if (title) onSave(title);
    };
    return (
        <Sheet open onClose={finish} title={t('row.rename')}>
            <Stack gap="md">
                <TextField
                    value={draft}
                    onChangeText={(text) => setDraft(text.slice(0, MAX_SESSION_TITLE_CHARS))}
                    accessibilityLabel={t('row.renameAria', { title: row.title })}
                    returnKeyType="done"
                    onSubmitEditing={save}
                    autoFocus
                />
                <Row gap="sm" stack>
                    <Button label={t('row.cancelRename')} variant="secondary" onPress={() => finish()} />
                    <Button label={t('row.saveName')} onPress={save} />
                </Row>
            </Stack>
        </Sheet>
    );
}
