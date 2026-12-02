// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { firstSentence, isTypingSkillCommand, matchSkillCommands, pickSkillCommand } from './skillCommands.core';

const SKILLS = [{ name: 'summarize' }, { name: 'sql-help' }, { name: 'coding' }];

describe('skill commands', () => {
    it('opens only for a "/" and a name, not for text around it', () => {
        expect(isTypingSkillCommand('/')).toBe(true);
        expect(isTypingSkillCommand('/sum')).toBe(true);
        expect(isTypingSkillCommand('hi /sum')).toBe(true);
        expect(isTypingSkillCommand('/tmp/x')).toBe(false);
        expect(isTypingSkillCommand('/sum now')).toBe(false);
        expect(isTypingSkillCommand('')).toBe(false);
    });

    it('filters by prefix, ignoring case', () => {
        expect(matchSkillCommands(SKILLS, '/').map((s) => s.name)).toEqual(['summarize', 'sql-help', 'coding']);
        expect(matchSkillCommands(SKILLS, '/S').map((s) => s.name)).toEqual(['summarize', 'sql-help']);
        expect(matchSkillCommands(SKILLS, '/sq').map((s) => s.name)).toEqual(['sql-help']);
        expect(matchSkillCommands(SKILLS, 'sum')).toEqual([]);
        expect(matchSkillCommands(SKILLS, 'write it with /sq').map((s) => s.name)).toEqual(['sql-help']);
        expect(matchSkillCommands([{ name: 'kit:plant' }], 'use /kit:pl').map((s) => s.name)).toEqual(['kit:plant']);
    });

    it('replaces only the word being typed', () => {
        expect(pickSkillCommand('/su', 'summarize')).toBe('/summarize ');
        expect(pickSkillCommand('write it with /sq', 'sql-help')).toBe('write it with /sql-help ');
    });

    it('keeps a description to its first sentence', () => {
        expect(firstSentence('Does a thing.  Then\nmore. Even more.')).toBe('Does a thing.');
        expect(firstSentence('No full stop')).toBe('No full stop');
    });
});
