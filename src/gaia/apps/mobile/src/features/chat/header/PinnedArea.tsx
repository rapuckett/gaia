// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useWindowDimensions } from 'react-native';

import { FeaturesChangedNotice, HarnessNotice, useLighterNoticeShown } from '@/features/banners/HarnessNotice';
import { Stack, VScrollFade, useTheme } from '@/ui';

import { useApprovalWaiting } from '../permission/usePermissionPrompt';
import { useResourceChoices } from './resourceChoices';
import { ResourceStripSlot } from './ResourceStripSlot';
import { useKeyboardUp } from './useKeyboardUp';

/** The most of the screen the pinned notices and strip may take; past it they scroll inside their box. */
export const PINNED_MAX_FRACTION = 0.25;

/**
 * What sits above the transcript: the resource strip, then at most one notice. The lighter-mode notice goes first;
 * the "strip hidden" note waits until it is answered. Everything hides while the keyboard is up, and while an approval card
 * waits, so the card gets the room.
 */
export function PinnedArea({ sessionId }: { sessionId: string }) {
    const { space } = useTheme();
    const keyboardUp = useKeyboardUp();
    const approvalWaiting = useApprovalWaiting(sessionId);
    const { height } = useWindowDimensions();
    const lighter = useLighterNoticeShown();
    // A stat the person just closed answers to its own Undo first.
    const undoShown = useResourceChoices((s) => s.lastClosed !== null);
    return (
        <VScrollFade
            maxHeight={Math.round(height * PINNED_MAX_FRACTION)}
            // Hidden, not unmounted, so an open chooser or tip keeps its state; the gap keeps the first bubble clear.
            style={{ display: keyboardUp || approvalWaiting ? 'none' : 'flex', marginBottom: space.sm }}
            keyboardShouldPersistTaps="handled"
            testID="pinned-area"
        >
            <ResourceStripSlot sessionId={sessionId} holdHint={lighter} />
            {lighter && !undoShown ? (
                <Stack paddingX="lg" paddingY="xs">
                    <HarnessNotice />
                </Stack>
            ) : null}
            <Stack paddingX="lg">
                <FeaturesChangedNotice />
            </Stack>
        </VScrollFade>
    );
}
