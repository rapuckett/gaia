// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { AgentCapabilities, AgentTool } from '@/api/client.types';
import { useCapabilities, useHasAgentChoice } from '@/data';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { useT, type Translate } from '@/i18n/useT';
import { Notice, Presence, Row, Stack, Text } from '@/ui';
import { isolate } from '@webui/i18n/registry';
import type { MessageKey } from '@webui/i18n/registry';

import { capabilityFailure } from './capabilityState';
import { PanelSection } from './PanelSection';
import { useSessionPanelStore } from './panelStore';
import type { SectionProps } from './sections';

const NAMED_CATEGORIES: Record<string, MessageKey> = {
    mcp: 'tools.cat.mcp',
    skill: 'tools.cat.skill',
    agent: 'tools.cat.agent',
    vlm: 'tools.cat.vlm',
    shell: 'tools.cat.shell',
    automations: 'tools.cat.automations',
    file_io: 'tools.cat.file_io',
    file_search: 'tools.cat.file_search',
    code_index: 'tools.cat.code_index',
    rag: 'tools.cat.rag',
    skills: 'tools.cat.skills',
    browser: 'tools.cat.browser',
};

/** A category's heading; an unnamed mixin (`custom_tools`) reads as `custom tools`. */
function categoryLabel(category: string, t: Translate): string {
    const key = NAMED_CATEGORIES[category];
    return key ? t(key) : category.replace(/_/g, ' ');
}

/** Tools grouped by category, groups in the order their first tool appears. */
function groupTools(tools: AgentTool[]): [string, AgentTool[]][] {
    const groups = new Map<string, AgentTool[]>();
    for (const tool of tools) groups.set(tool.category, [...(groups.get(tool.category) ?? []), tool]);
    return [...groups.entries()];
}

export function AgentInfoSection({ sessionId, live }: SectionProps) {
    const t = useT();
    const open = useSessionPanelStore((s) => s.sections.tools);
    const query = useCapabilities(sessionId, { enabled: open, live });
    return (
        <PanelSection id="tools" title={t('tools.title')} divider={false}>
            <ToolList tools={query.data?.tools} program={query.data?.program ?? null} error={query.error} />
        </PanelSection>
    );
}

const PROGRAM_NAMES: Record<NonNullable<AgentCapabilities['program']>, MessageKey> = {
    gaiapy: 'setup.agent.gaiapy',
    gaiacpp: 'setup.agent.gaiacpp',
};

/** "Runs on gaiacpp" or "gaiapy": the program the agent is on, where the PC has both. */
function ProgramLine({ program }: { program: NonNullable<AgentCapabilities['program']> }) {
    const t = useT();
    const twoAgents = useHasAgentChoice();
    return (
        <Presence show={twoAgents} kind="height">
            <Row gap="sm" align="center" wrap>
                <Text role="caption" tone="secondary">{t('tools.program', { name: t(PROGRAM_NAMES[program]), id: isolate(program, 'ltr') })}</Text>
            </Row>
        </Presence>
    );
}

function ToolList({ tools, program, error }: { tools: AgentTool[] | undefined; program: AgentCapabilities['program']; error: unknown }) {
    const t = useT();
    if (isPcRefusal(error)) return <PcOnlyNotice testID="tools-pc-only" />;
    if (error) {
        const failure = capabilityFailure(error, t, 'tools.listError', 'mobileApp.tools.listErrorShort');
        if (failure.notRunning) return <Text tone="secondary">{t('tools.notRunning')}</Text>;
        return <Notice tone="danger" message={failure.text} detail={failure.detail} />;
    }
    if (!tools) return <Text tone="muted">{t('sp.checking')}</Text>;
    const beta = program && PROGRAM_NAMES[program] ? <ProgramLine program={program} /> : null;
    if (tools.length === 0) {
        return (
            <Stack gap="sm">
                {beta}
                <Text tone="secondary">{t('tools.empty')}</Text>
            </Stack>
        );
    }
    return (
        <Stack gap="md">
            {beta}
            <Stack gap="md" accessibilityRole="list">
                {groupTools(tools).map(([category, group]) => (
                    <Stack key={category} gap="sm">
                        <Row gap="sm">
                            <Text role="label" weight="semibold" accessibilityRole="header">
                                {categoryLabel(category, t)}
                            </Text>
                            <Text role="caption" tone="muted">
                                {String(group.length)}
                            </Text>
                        </Row>
                        {group.map((tool) => (
                            <Stack key={tool.name} gap="xs">
                                <Text mono weight="medium">
                                    {isolate(tool.name, 'ltr')}
                                </Text>
                                {tool.description ? (
                                    <Text role="caption" tone="muted" numberOfLines={2}>
                                        {tool.description.split('\n', 1)[0]!.trim()}
                                    </Text>
                                ) : null}
                            </Stack>
                        ))}
                    </Stack>
                ))}
            </Stack>
        </Stack>
    );
}
