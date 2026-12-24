// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import { Row } from '../layout/layout';
import { Text } from '../text/Text';

export interface Fact {
    /** Muted, with its own colon: "Download:". */
    label: string;
    value: string;
}

/** Short facts as bullets, one a line; a long value wraps under itself, not under the bullet. */
export function FactList({ facts, testID }: { facts: readonly Fact[]; testID?: string }) {
    return (
        <View testID={testID}>
            {facts.map((fact) => (
                <Row key={fact.label} gap="xs" align="start">
                    <Text role="body" tone="muted">
                        •
                    </Text>
                    <Text role="body" tone="muted">
                        {fact.label}
                    </Text>
                    <View style={{ flexShrink: 1, minWidth: 0 }}>
                        <Text role="body">{fact.value}</Text>
                    </View>
                </Row>
            ))}
        </View>
    );
}
