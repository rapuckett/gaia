// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { Icon, Pressable, Row, Text, useTheme } from '@/ui';
import { Presence } from '@/ui/motion';
import { Volume2, X } from '@/ui/icons';

import { stopTalkBack, useTalkBackReading } from './talkBack';

/** "Reading aloud" with a stop ✕, in the composer's chip row while a dictated message's reply is being read. */
export function TalkBackChip({ reading }: { reading?: boolean }) {
    const t = useT();
    const { colors, radius } = useTheme();
    const live = useTalkBackReading();
    return (
        <Presence show={reading ?? live}>
            <Pressable
                inline
                hugHeight
                shape={{ radius: radius.full, hug: true }}
                onPress={stopTalkBack}
                accessibilityLabel={t('mobileApp.voice.readingChip.label')}
                testID="talk-back-chip"
            >
                <View style={{ minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.full, borderWidth: 1, borderColor: colors.accentSolid, backgroundColor: colors.accentDim }}>
                    <Row gap="xs">
                        <Icon icon={Volume2} size="sm" tone="accent" />
                        <Text role="label" weight="medium" tone="accent" numberOfLines={1} compact>
                            {t('mobileApp.voice.readingChip')}
                        </Text>
                        <Icon icon={X} size="sm" tone="accent" />
                    </Row>
                </View>
            </Pressable>
        </Presence>
    );
}
