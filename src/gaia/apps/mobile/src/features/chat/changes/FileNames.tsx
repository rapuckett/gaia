// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';
import { visibleName } from '@webui/utils/calendarApproval.core';
import { documentName } from '@webui/utils/documentPath.core';
import { middleTruncate } from '@webui/utils/format';

import { Stack, Text } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { sharedNameFolders } from './changesText';

/** File names, one line each and cut in the middle; a name two files share also shows the folder that tells them apart. */
export function FileNames({ paths, among = paths, testID }: { paths: readonly string[]; among?: readonly string[]; testID?: string }) {
    const folders = sharedNameFolders(among);
    return (
        <Stack gap="xs" testID={testID}>
            {paths.map((path) => {
                const name = visibleName(documentName(path));
                const folder = folders.get(path);
                const shown = folder ? visibleName(folder) : null;
                return (
                    <Stack key={path}>
                        <Text role="caption" dir="ltr" maxScale={TITLE_MAX_FONT_SCALE} numberOfLines={1} ellipsize="middle" accessibilityLabel={shown ? `${shown}/${name}` : name}>
                            {isolate(middleTruncate(name), 'ltr')}
                        </Text>
                        {shown ? (
                            <Text role="caption" tone="muted" dir="ltr" path maxScale={TITLE_MAX_FONT_SCALE}>
                                {shown}
                            </Text>
                        ) : null}
                    </Stack>
                );
            })}
        </Stack>
    );
}
