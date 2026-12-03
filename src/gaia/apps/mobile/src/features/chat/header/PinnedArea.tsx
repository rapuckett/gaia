// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ScrollView, useWindowDimensions } from 'react-native';

import { HarnessNotice, useLighterNoticeShown } from '@/features/banners/HarnessNotice';
import { Stack } from '@/ui';

import { useResourceChoices } from './resourceChoices';
import { ResourceStripSlot } from './ResourceStripSlot';
import { useKeyboardUp } from './useKeyboardUp';

/** The most of the screen the pinned notices and strip may take; past it they scroll inside their box. */
export const PINNED_MAX_FRACTION = 0.25;

/**
 * What sits above the transcript: the resource strip, then at most one notice. The lighter-mode notice goes first;
 * the live-stats hint waits until it is answered. Everything hides while the keyboard is up.
 */
export function PinnedArea({ sessionId }: { sessionId: string }) {
    const keyboardUp = useKeyboardUp();
    const { height } = useWindowDimensions();
    const lighter = useLighterNoticeShown();
    // A stat the person just closed answers to its own Undo first.
    const undoShown = useResourceChoices((s) => s.lastClosed !== null);
    return (
        <ScrollView
            // Hidden, not unmounted, so an open chooser or tip keeps its state.
            style={{ flexGrow: 0, flexShrink: 0, maxHeight: Math.round(height * PINNED_MAX_FRACTION), display: keyboardUp ? 'none' : 'flex' }}
            keyboardShouldPersistTaps="handled"
            testID="pinned-area"
        >
            <ResourceStripSlot sessionId={sessionId} holdHint={lighter} />
            {lighter && !undoShown ? (
                <Stack paddingX="lg" paddingY="xs">
                    <HarnessNotice />
                </Stack>
            ) : null}
        </ScrollView>
    );
}
