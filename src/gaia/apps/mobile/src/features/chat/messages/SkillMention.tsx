// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useState, type ReactNode } from 'react';

import { findSkillCommand, namesASkill } from '@webui/utils/skillCommand';

import { useSkills } from '@/data';
import { useT } from '@/i18n/useT';
import { Sheet, Stack, Text } from '@/ui';

/** A skill's kind, name and description: the phone's stand-in for the desktop's hover tip. */
function SkillSheet({ name, description, onClose }: { name: string; description: string; onClose: () => void }) {
    const t = useT();
    return (
        <Sheet open onClose={onClose} title={`/${name}`}>
            <Stack gap="xs" testID="skill-mention-sheet">
                <Text role="caption" tone="muted">{t('skillMention.kind')}</Text>
                {description ? <Text dir="auto" align="start">{description}</Text> : null}
            </Stack>
        </Sheet>
    );
}

function MarkedText({ text, dir, numberOfLines }: { text: string; dir: 'ltr' | 'rtl'; numberOfLines?: number }) {
    const t = useT();
    const skills = useSkills();
    const [open, setOpen] = useState(false);
    const found = useMemo(() => {
        if (!skills.data) return null;
        const installed = new Map(skills.data.skills.map((s) => [s.name.toLowerCase(), s]));
        const word = findSkillCommand(text, installed);
        return word ? { word, skill: installed.get(word.name)! } : null;
    }, [skills.data, text]);
    const parts: ReactNode = found ? (
        <>
            {text.slice(0, found.word.start)}
            <Text weight="semibold" tone="accent" onPress={() => setOpen(true)} accessibilityRole="button" accessibilityHint={t('mobileApp.plain.skillMention.hint')} accessibilityLabel={`${text.slice(found.word.start, found.word.end)}, ${t('skillMention.kind')}`} testID="skill-mention">
                {text.slice(found.word.start, found.word.end)}
            </Text>
            {text.slice(found.word.end)}
        </>
    ) : (
        text
    );
    return (
        <>
            <Text role="body" hyphenate dir={dir} align={dir} numberOfLines={numberOfLines}>{parts}</Text>
            {open && found ? <SkillSheet name={found.skill.name} description={found.skill.description ?? ''} onClose={() => setOpen(false)} /> : null}
        </>
    );
}

/** A sent message's words, with the skill command that ran marked as the composer marks it; code is never marked. The skill list is read only for a text that names a command. */
export function UserText(props: { text: string; dir: 'ltr' | 'rtl'; numberOfLines?: number }) {
    if (!namesASkill(props.text)) return <Text role="body" hyphenate dir={props.dir} align={props.dir} numberOfLines={props.numberOfLines}>{props.text}</Text>;
    return <MarkedText {...props} />;
}
