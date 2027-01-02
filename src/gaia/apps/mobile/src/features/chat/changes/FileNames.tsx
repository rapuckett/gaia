// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { isolate, keepTogether, pluralKey } from '@webui/i18n/registry';
import { visibleName } from '@webui/utils/calendarApproval.core';
import { documentName } from '@webui/utils/documentPath.core';
import { splitName } from '@webui/utils/splitName.core';
import { sharedNameFolders } from '@webui/utils/undoGroups.core';

import { useT } from '@/i18n/useT';
import { breakPath, Stack, Text, useTheme, wholeFolderNames } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { typeScale } from '@/ui/tokens/type';

import type { AlikeFiles } from './undoChoices';
import { wholeName } from './wholeName';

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

/** A box and the width its lines have, read before the first paint on the web and by layout on a phone. */
function useRoom() {
    const ref = useRef<ComponentRef<typeof View>>(null);
    const [room, setRoom] = useState<number | undefined>(undefined);
    const keep = (width: number | undefined) => {
        if (width) setRoom((was) => (was !== undefined && Math.abs(was - width) < 1 ? was : width));
    };
    useLayoutEffect(() => keep((ref.current as { offsetWidth?: number } | null)?.offsetWidth));
    return { room, box: { ref, onLayout: (e: LayoutChangeEvent) => keep(e.nativeEvent.layout.width) } };
}

interface WholeNameProps {
    name: string;
    /** Follows the name: how many files it stands for. */
    number?: string;
    folder?: string | null;
    muted?: boolean;
    room?: number;
    /** Where the line stops growing; without it, it grows with the person's text size. */
    maxScale?: number;
}

/** A name that wraps only when it is wider than a line, then its number and its folder. */
function WholeName({ name, number, folder, muted, room, maxScale }: WholeNameProps) {
    const { fontScale } = useWindowDimensions();
    const size = typeScale.caption * Math.min(fontScale, maxScale ?? fontScale);
    const drawn = room ? wholeName(name, room, { size, heavy: false }) : name;
    return (
        // A number is in the person's language, so the line follows it and the name still comes first.
        <Text role="caption" tone={muted ? 'muted' : undefined} dir={number ? 'auto' : 'ltr'} align="start" verbatim maxScale={maxScale}>
            {isolate(drawn, 'ltr')}
            {number ? (
                <Text tone="muted" verbatim maxScale={maxScale}>
                    {` ${keepTogether(number)}`}
                </Text>
            ) : null}
            {folder ? (
                <Text tone="muted" verbatim maxScale={maxScale}>
                    {` \u00b7 ${isolate(breakPath(wholeFolderNames(folder)), 'ltr')}`}
                </Text>
            ) : null}
        </Text>
    );
}

/** A file's name and the whole folder it is in, as one muted line that wraps and grows as far as a choice's label. */
export function FilePlace({ path }: { path: string }) {
    const { room, box } = useRoom();
    const shown = visibleName(path);
    const name = visibleName(documentName(path));
    const before = shown.endsWith(name) ? shown.slice(0, -name.length) : '';
    return (
        <View {...box} accessible accessibilityLabel={shown}>
            <WholeName name={name} folder={before.replace(/[\\/]+$/, '') || before} muted room={room} maxScale={TITLE_MAX_FONT_SCALE} />
        </View>
    );
}

/** File names shown whole, each followed by its number when several files look the same and by the folder that tells it apart when two share a name. */
export function WholeFileNames({ files, among }: { files: readonly AlikeFiles[]; among: readonly string[] }) {
    const t = useT();
    const { room, box } = useRoom();
    const folders = sharedNameFolders(among);
    return (
        <View {...box}>
            <Stack gap="xs">
                {files.map(({ path, count }) => {
                    const name = visibleName(documentName(path));
                    const found = folders.get(path);
                    const folder = found ? visibleName(found) : null;
                    const number = count > 1 ? `(${t.bare(pluralKey('mobileApp.changes.chat.files', count), { n: count })})` : undefined;
                    return (
                        <View key={path} accessible accessibilityLabel={[folder ? `${folder}/${name}` : name, number].filter(Boolean).join(' ')}>
                            <WholeName name={name} number={number} folder={folder} room={room} />
                        </View>
                    );
                })}
            </Stack>
        </View>
    );
}

/** File names, one line each; a name two files share is followed by the folder that tells them apart. */
export function FileNames({ paths, among = paths, testID }: { paths: readonly string[]; among?: readonly string[]; testID?: string }) {
    const folders = sharedNameFolders(among);
    return (
        <Stack gap="xs" testID={testID}>
            {paths.map((path, i) => {
                const name = visibleName(documentName(path));
                const found = folders.get(path);
                const folder = found ? visibleName(found) : null;
                return (
                    <View key={`${i}-${path}`} accessible accessibilityLabel={folder ? `${folder}/${name}` : name} style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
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
