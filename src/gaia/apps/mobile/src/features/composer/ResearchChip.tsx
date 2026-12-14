// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { isResearchMessage, withResearchCommand } from '@webui/utils/research';
import { namesASkill } from '@webui/utils/skillCommand';

import type { SkillList } from '@/api/client.types';
import { useGaiaClient } from '@/data/GaiaClientProvider';
import { queryKeys, requireClient } from '@/data/queries';
import { useSkills } from '@/data/skills';
import { useT } from '@/i18n/useT';
import { NEW_CHAT_RESEARCH, useResearchStore } from '@/state/research';

import type { ComposerOptions } from './composerOptions';

/** Research mode for a chat (null: the new-chat screen), the placeholder it asks for, `wrap` for each outgoing message, `prepare`, which reads the skill list when a send has to wait for it, and `option`, its switch in the + menu (with why it can't be used, when it can't). */
export function useResearch(sessionId: string | null, unavailable?: string) {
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
    const setResearch = useResearchStore((s) => s.setResearch);
    const option = useMemo<NonNullable<ComposerOptions['research']>>(() => ({ on, onChange: (next) => setResearch(sessionId, next), unavailable }), [on, setResearch, sessionId, unavailable]);
    return { on, wrap, prepare, option, placeholder: on ? t('composer.researchPlaceholder') : undefined };
}
