// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';

import type { Tone } from '../theme/tone';
import type { TypeRole } from '../tokens/type';
import { Text } from './Text';

/** A path cut after each `/` or `\`, a leading separator staying with the first name. */
export function pathParts(path: string): string[] {
    return path.match(/[\\/]*[^\\/]+[\\/]*|[\\/]+/g) ?? [];
}

export interface PathTextProps {
    children: string;
    role?: TypeRole;
    tone?: Tone;
    mono?: boolean;
    testID?: string;
}

/** A shown file path: it wraps only between folders, and a name too long for a line is cut in its middle. Read aloud in full. */
export function PathText({ children, role, tone, mono, testID }: PathTextProps) {
    return (
        <View accessible accessibilityLabel={children} testID={testID} style={{ flexDirection: 'row', flexWrap: 'wrap', direction: 'ltr' }}>
            {pathParts(children).map((part, i) => (
                <View key={i} style={{ maxWidth: '100%' }}>
                    <Text role={role} tone={tone} mono={mono} dir="ltr" align="ltr" numberOfLines={1} largeLines={1} ellipsize="middle">
                        {part}
                    </Text>
                </View>
            ))}
        </View>
    );
}
