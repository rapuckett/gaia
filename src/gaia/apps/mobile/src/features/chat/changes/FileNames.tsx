// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import { isolate } from '@webui/i18n/registry';
import { visibleName } from '@webui/utils/calendarApproval.core';
import { documentName } from '@webui/utils/documentPath.core';
import { splitName } from '@webui/utils/splitName.core';
import { sharedNameFolders } from '@webui/utils/undoGroups.core';

import { Stack, Text, useTheme } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

/** One line of a name or folder that stops growing with titles. */
function Line({ children, muted, cut, align = 'ltr' }: { children: string; muted?: boolean; cut?: 'tail' | 'middle'; align?: 'start' | 'ltr' }) {
    return (
        <Text role="caption" tone={muted ? 'muted' : undefined} dir="ltr" align={align} maxScale={TITLE_MAX_FONT_SCALE} numberOfLines={1} largeLines={1} ellipsize={cut ?? 'tail'}>
            {children}
        </Text>
    );
}

/** A name on one line: its start is cut with "…" and its end, with the extension, stays whole. */
function Name({ name }: { name: string }) {
    const parts = splitName(name);
    if (!parts) return <Line cut="middle">{isolate(name, 'ltr')}</Line>;
    return (
        <View style={{ flexDirection: 'row', direction: 'ltr', maxWidth: '100%' }}>
            <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Line>{parts.head}</Line>
            </View>
            <View style={{ flexShrink: 0, maxWidth: '100%' }}>
                <Line>{parts.tail}</Line>
            </View>
        </View>
    );
}

/** " · folder" after a name: it gives up width first, and takes the next line once its first folder no longer fits. */
function Folder({ folder }: { folder: string }) {
    const { space } = useTheme();
    const [first, ...rest] = folder.split('/');
    return (
        <View style={{ flexDirection: 'row', flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: '100%', gap: space.xs, paddingStart: space.xs }}>
            <Line muted>{'\u00b7'}</Line>
            <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
                {/* Sizes the space the folder asks for: the part that tells the files apart. The whole folder is drawn over it. */}
                <View style={{ opacity: 0, alignSelf: 'flex-start', maxWidth: '100%' }} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Line muted align="start">{rest.length ? `${first}/\u2026` : folder}</Line>
                </View>
                <View style={{ position: 'absolute', top: 0, left: 0, right: 0, direction: 'ltr' }}>
                    <Line muted align="start">{isolate(folder, 'ltr')}</Line>
                </View>
            </View>
        </View>
    );
}

/** File names, one line each; a name two files share is followed by the folder that tells them apart. */
export function FileNames({ paths, among = paths, testID }: { paths: readonly string[]; among?: readonly string[]; testID?: string }) {
    const folders = sharedNameFolders(among);
    return (
        <Stack gap="xs" testID={testID}>
            {paths.map((path) => {
                const name = visibleName(documentName(path));
                const found = folders.get(path);
                const folder = found ? visibleName(found) : null;
                return (
                    <View key={path} accessible accessibilityLabel={folder ? `${folder}/${name}` : name} style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                        <View style={{ maxWidth: '100%' }}>
                            <Name name={name} />
                        </View>
                        {folder ? <Folder folder={folder} /> : null}
                    </View>
                );
            })}
        </Stack>
    );
}
