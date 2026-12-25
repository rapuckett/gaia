// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { translator } from '../../i18n/translator';

import { automationArgsPhrase, automationRepeatPhrase } from '../automationSchedule.core';

const phrase = (at: string, locale: 'en' | 'pt-BR' = 'en') => automationArgsPhrase({ every: '', at, days: '' }, translator(locale));

describe('a one-time reminder schedule', () => {
    it('words a delay as plain words, not "2m", and leaves a date to the arguments as sent', () => {
        expect(phrase('2m')).toBe('in 2 minutes');
        expect(phrase('in 1 hour')).toBe('in 1 hour');
        expect(phrase('1h 30m')).toBe('in 90 minutes');
        expect(phrase('2m', 'pt-BR')).toBe('em 2 minutos');
        expect(phrase('tomorrow 9am')).toBeNull();
    });
});

describe('a saved daily automation whose next run could not be read', () => {
    it('names no time of day rather than one from 1 January 1970', () => {
        expect(automationRepeatPhrase({ every_seconds: 86400, days: 'mon,tue,wed,thu,fri', next_at: 0 }, translator('en')))
            .toBe('Every day on weekdays');
    });
});
