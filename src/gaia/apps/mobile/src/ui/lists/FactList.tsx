// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import { Row } from '../layout/layout';
import { Text } from '../text/Text';
import { a11yVisibility } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';

export interface Fact {
    /** Muted, with its own colon: "Download:". An English gloss stays on its line. */
    label: string;
    value: string;
}

export interface FactListProps {
    facts: readonly Fact[];
    /** A small gap above, under a line of text. */
    spaced?: boolean;
    /** Inside a control whose own label reads the facts, so they aren't read twice. */
    silent?: boolean;
    testID?: string;
}

/** Short facts as a bulleted list, one a line; at large text the value drops under its label, never under the bullet. */
export function FactList({ facts, spaced, silent, testID }: FactListProps) {
    const { space } = useTheme();
    return (
        <View
            role="list"
            testID={testID}
            style={spaced ? { marginTop: space.xs } : undefined}
            {...(silent ? a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' }) : null)}
        >
            {facts.map((fact) => (
                <View key={fact.label} role="listitem" accessible accessibilityLabel={`${fact.label} ${fact.value}`}>
                    <Row gap="xs" align="start">
                        <View {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}>
                            <Text role="caption" tone="muted">
                                •
                            </Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Row gap="xs" align="start" wrap>
                                <Text role="caption" tone="muted" glossInline>
                                    {fact.label}
                                </Text>
                                <View style={{ flexShrink: 1 }}>
                                    <Text role="caption">{fact.value}</Text>
                                </View>
                            </Row>
                        </View>
                    </Row>
                </View>
            ))}
        </View>
    );
}
