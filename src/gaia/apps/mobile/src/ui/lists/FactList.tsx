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

/** Short facts as bullets, one a line; at large text the value drops under its label, never under the bullet. */
export function FactList({ facts, testID }: { facts: readonly Fact[]; testID?: string }) {
    return (
        <View testID={testID}>
            {facts.map((fact) => (
                <Row key={fact.label} gap="xs" align="start">
                    <Text role="body" tone="muted">
                        •
                    </Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Row gap="xs" align="start" wrap>
                            <Text role="body" tone="muted">
                                {fact.label}
                            </Text>
                            <View style={{ flexShrink: 1 }}>
                                <Text role="body">{fact.value}</Text>
                            </View>
                        </Row>
                    </View>
                </Row>
            ))}
        </View>
    );
}
