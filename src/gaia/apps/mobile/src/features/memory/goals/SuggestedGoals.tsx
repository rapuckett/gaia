// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Goal } from '@/api/client.types';
import { useT } from '@/i18n/useT';
import { Button, Icon, Row, Stack, Surface, Text, FirstLine } from '@/ui';
import { Zap } from '@/ui/icons';
import { useNeedsPc } from '@/features/states/useNeedsPc';

interface SuggestedGoalsProps {
    goals: Goal[];
    /** The goal whose Accept or Reject is running, if any. */
    busyId: string | null;
    onAccept: (goal: Goal) => void;
    onReject: (goal: Goal) => void;
}

/** Goals GAIA suggested, each with compact Accept and Reject buttons that stack at large text. */
export function SuggestedGoals({ goals, busyId, onAccept, onReject }: SuggestedGoalsProps) {
    const pc = useNeedsPc();
    const t = useT();
    if (goals.length === 0) return null;
    return (
        <Surface tone="secondary" radius="lg" border="accent" padding="md" testID="goals-suggested">
            <Stack gap="md">
                <Row align="start" gap="sm">
                    <FirstLine role="label">
                        <Icon icon={Zap} size="sm" tone="accent" />
                    </FirstLine>
                    <Stack flex={1}>
                        <Text role="label" weight="semibold" accessibilityRole="header">
                            {t.plural('mobileApp.mem.goals.suggested', goals.length, { n: goals.length })}
                        </Text>
                    </Stack>
                </Row>
                {goals.map((goal) => (
                    <Surface key={goal.id} tone="card" radius="md" border padding="md" testID={`goals-suggested-${goal.id}`}>
                        <Stack gap="md">
                            <Stack gap="xs">
                                <Text weight="semibold" dir="auto">
                                    {goal.title}
                                </Text>
                                {goal.description ? (
                                    <Text tone="secondary" dir="auto">
                                        {goal.description}
                                    </Text>
                                ) : null}
                            </Stack>
                            <Row gap="sm" wrap stack>
                                <Button locked={pc}
                                    label={t.bare('mem.goals.accept')}
                                    accessibilityLabel={`${t('mem.goals.accept')}: ${goal.title}`}
                                    variant="secondary"
                                    size="sm"
                                    busy={busyId === goal.id}
                                    onPress={() => onAccept(goal)}
                                    testID={`goals-accept-${goal.id}`}
                                />
                                <Button locked={pc}
                                    label={t.bare('mem.goals.reject')}
                                    accessibilityLabel={`${t('mem.goals.reject')}: ${goal.title}`}
                                    variant="danger"
                                    size="sm"
                                    disabled={busyId === goal.id}
                                    onPress={() => onReject(goal)}
                                    testID={`goals-reject-${goal.id}`}
                                />
                            </Row>
                        </Stack>
                    </Surface>
                ))}
            </Stack>
        </Surface>
    );
}
