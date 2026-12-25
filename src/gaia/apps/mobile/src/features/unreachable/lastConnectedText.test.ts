// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@webui/i18n/translator';

import { lastConnectedText } from './lastConnectedText';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const MINUTE = 60_000;
const line = (code: string, ago: number) =>
    lastConnectedText(translator(code), new Date(NOW - ago).toISOString(), NOW).replace(/[\u2066-\u2069]/g, '').replace(/\u00A0/g, ' ');

describe('lastConnectedText', () => {
    it.each([
        [20_000, 'Last connected just now'],
        [MINUTE, 'Last connected 1 minute ago'],
        [5 * MINUTE, 'Last connected 5 minutes ago'],
        [60 * MINUTE, 'Last connected 1 hour ago'],
        [3 * 60 * MINUTE, 'Last connected 3 hours ago'],
        [1440 * MINUTE, 'Last connected 1 day ago'],
        [6 * 1440 * MINUTE, 'Last connected 6 days ago'],
    ])('spells out %d ms in English', (ago, expected) => {
        expect(line('en', ago)).toBe(expected);
    });

    it.each([
        [1, 'دقيقة واحدة'],
        [2, 'دقيقتين'],
        [5, '5 دقائق'],
        [15, '15 دقيقة'],
    ])('uses the Arabic form for %d minutes', (n, expected) => {
        expect(line('ar', n * MINUTE)).toContain(`آخر اتصال قبل ${expected}`);
    });

    it.each([
        ['de', 'Zuletzt verbunden vor 1 Minute', 'Zuletzt verbunden vor 2 Minuten'],
        ['es-419', 'Última conexión: hace 1 minuto', 'Última conexión: hace 2 minutos'],
        ['pt-BR', 'Última conexão: há 1 minuto', 'Última conexão: há 2 minutos'],
    ])('has singular and plural in %s', (code, one, two) => {
        expect(line(code, MINUTE)).toContain(one);
        expect(line(code, 2 * MINUTE)).toContain(two);
    });
});
