// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { useChipRoom } from '@/features/composer/ChipFitContext';
import { useT } from '@/i18n/useT';
import { Icon, Pressable, Row, Text, useTheme } from '@/ui';
import { Presence } from '@/ui/motion';
import { a11yVisibility } from '@/ui/theme/a11y';
import { Volume2, X } from '@/ui/icons';

import { stopTalkBack, useTalkBackReading } from './talkBack';

/** "Reading aloud" with a stop ✕, in the composer's chip row while a dictated message's reply is being read. */
export function TalkBackChip({ reading }: { reading?: boolean }) {
    const t = useT();
    const { colors, radius } = useTheme();
    const live = useTalkBackReading();
    const room = useChipRoom();
    const [full, setFull] = useState(0);
    // Where the whole chip doesn't fit beside Send, it drops its words; the ✕ always stays.
    const narrow = room !== undefined && full > room;
    const face = (withLabel: boolean) => (
        <View style={{ minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.full, borderWidth: 1, borderColor: colors.accentSolid, backgroundColor: colors.accentDim }}>
            <Row gap="xs">
                <View style={{ flexShrink: 0 }}>
                    <Icon icon={Volume2} size="sm" tone="accent" />
                </View>
                {withLabel ? (
                    <View style={{ flexShrink: 1, minWidth: 0 }}>
                        <Text role="label" weight="medium" tone="accent" numberOfLines={1} compact>
                            {t('mobileApp.voice.readingChip')}
                        </Text>
                    </View>
                ) : null}
                <View style={{ flexShrink: 0 }} testID="talk-back-chip-stop">
                    <Icon icon={X} size="sm" tone="accent" />
                </View>
            </Row>
        </View>
    );
    return (
        <Presence show={reading ?? live}>
            <View style={{ maxWidth: room }}>
                <View
                    {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}
                    pointerEvents="none"
                    style={{ position: 'absolute', width: 4000, height: 0, overflow: 'hidden', flexDirection: 'row', alignItems: 'flex-start' }}
                >
                    <View testID="talk-back-chip-measure" onLayout={(e) => setFull(e.nativeEvent.layout.width)}>
                        {face(true)}
                    </View>
                </View>
                <Pressable
                    inline
                    hugHeight
                    shape={{ radius: radius.full, hug: true }}
                    onPress={stopTalkBack}
                    accessibilityLabel={t('mobileApp.voice.readingChip.label')}
                    testID="talk-back-chip"
                >
                    {face(!narrow)}
                </Pressable>
            </View>
        </Presence>
    );
}
