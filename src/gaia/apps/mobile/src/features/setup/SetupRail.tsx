// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { ClearOfControls, Pressable, Row, Stack, StatusRing, Surface, Swap, Text } from '@/ui';
import { contentWidth, space } from '@/ui/tokens/space';

import { STAGE_LABELS, type RailStep, type SetupStage } from './flow';

/**
 * All five steps in one row, so none is cut off at 320 wide; each label wraps under its marker.
 * Only steps setup has reached can be opened.
 */
export function SetupRail({ steps, onOpen }: { steps: RailStep[]; onOpen: (id: SetupStage) => void }) {
    const t = useT();
    return (
        <Stack gap="sm" accessibilityRole="header">
            <ClearOfControls below={space.lg} margin={space.lg} cap={contentWidth.flow}>
                <Text role="label" weight="semibold" tone="secondary">{t('setup.title')}</Text>
            </ClearOfControls>
            <Row gap="xs" align="start" accessibilityRole="list">
                {steps.map((step, i) => {
                    const label = t(STAGE_LABELS[step.id]);
                    const spoken = t('setup.rail.step', { label, state: t(STATE_WORDS[step.status]) });
                    const body = (
                        <Stack gap="xs" align="center" flex={1}>
                            <Swap keyed={step.status}>
                                <Marker status={step.status} n={i + 1} shown={step.shown} />
                            </Swap>
                            <Text
                                role="caption"
                                align="center"
                                weight={step.shown ? 'semibold' : 'regular'}
                                tone={step.shown ? 'accent' : step.reachable ? 'primary' : 'muted'}
                            >
                                {label}
                            </Text>
                        </Stack>
                    );
                    return (
                        <Stack key={step.id} flex={1}>
                            {step.reachable && !step.shown ? (
                                <Pressable onPress={() => onOpen(step.id)} accessibilityLabel={spoken} accessibilityRole="button">
                                    {body}
                                </Pressable>
                            ) : (
                                <Stack accessibilityRole="text" accessibilityLabel={spoken}>{body}</Stack>
                            )}
                        </Stack>
                    );
                })}
            </Row>
        </Stack>
    );
}

const STATE_WORDS = {
    done: 'cards.done',
    failed: 'setup.state.failed',
    active: 'setup.rail.current',
    current: 'setup.rail.current',
    pending: 'activity.planStatus.pending',
} as const;

const RINGS = { done: 'ready', failed: 'failed', active: 'working' } as const;

/** The web rail's StatusRing for done, failed and working; the number, in a plain ring, for the step setup is at and the ones to come. */
function Marker({ status, n, shown }: { status: RailStep['status']; n: number; shown: boolean }) {
    if (status === 'done' || status === 'failed' || status === 'active') {
        return (
            <Surface tone="card" radius="full" padding="sm" border={shown ? 'accent' : true}>
                <StatusRing status={RINGS[status]} size={20} />
            </Surface>
        );
    }
    return (
        <Surface tone={shown ? 'card' : 'secondary'} radius="full" padding="sm" border={shown ? 'accent' : true}>
            <Text role="caption" weight="semibold" tone={status === 'current' ? 'accent' : 'muted'}>{String(n)}</Text>
        </Surface>
    );
}
