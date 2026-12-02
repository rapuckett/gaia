// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { isResearchMessage, withResearchCommand } from '@webui/utils/research';
import { namesASkill } from '@webui/utils/skillCommand';

import type { SkillList } from '@/api/client.types';
import { useGaiaClient } from '@/data/GaiaClientProvider';
import { queryKeys, requireClient } from '@/data/queries';
import { useSkills } from '@/data/skills';
import { useT } from '@/i18n/useT';
import { NEW_CHAT_RESEARCH, useResearchStore } from '@/state/research';
import { Telescope } from '@/ui/icons';

import { ControlChip } from './ControlChip';

/** Research mode for a chat (null: the new-chat screen), the placeholder it asks for, `wrap` for each outgoing message, and `prepare`, which reads the skill list when a send has to wait for it. */
export function useResearch(sessionId: string | null) {
    const t = useT();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const on = useResearchStore((s) => !!s.research[sessionId ?? NEW_CHAT_RESEARCH]);
    // A `/<skill>` command runs its skill rather than being researched, so the skill names are read while research is on.
    useSkills({ enabled: on });
    // Read from the cache at call time, so a send that waited for the list sees it.
    const installed = useCallback(() => {
        const list = queryClient.getQueryData<SkillList>(queryKeys.skills);
        return list ? new Set(list.skills.map((s) => s.name.toLowerCase())) : null;
    }, [queryClient]);
    const wrap = useCallback((text: string) => withResearchCommand(text, on, installed() ?? new Set()), [on, installed]);
    const prepare = useCallback(
        (text: string): Promise<void> | null => {
            if (!on || installed() !== null || isResearchMessage(text) || !namesASkill(text)) return null;
            return queryClient
                .fetchQuery({ queryKey: queryKeys.skills, staleTime: 0, queryFn: ({ signal }) => requireClient(client).listSkills({ signal }) })
                .then(() => undefined);
        },
        [on, installed, queryClient, client],
    );
    return { on, wrap, prepare, placeholder: on ? t('composer.researchPlaceholder') : undefined };
}

/** Composer toggle: while on, each message is sent as a `/research` turn. Icon only on a phone; the hint says what it does. */
export function ResearchChip({ sessionId, disabled }: { sessionId: string | null; disabled?: boolean }) {
    const t = useT();
    const on = useResearchStore((s) => !!s.research[sessionId ?? NEW_CHAT_RESEARCH]);
    const setResearch = useResearchStore((s) => s.setResearch);
    return (
        <ControlChip
            label={t.bare('composer.research')}
            icon={Telescope}
            chip="research"
            active={on}
            toggle
            disabled={disabled}
            onPress={() => setResearch(sessionId, !on)}
            accessibilityLabel={t('composer.research')}
            accessibilityHint={on ? t('composer.researchOnTitle') : t('composer.researchOffTitle')}
            testID="research-chip"
        />
    );
}
