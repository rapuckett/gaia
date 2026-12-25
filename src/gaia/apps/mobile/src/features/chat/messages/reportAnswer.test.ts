// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@/i18n/useT';

import { answerReport, REPORT_LINK_MAX } from './reportAnswer';

const en = translator('en');
const parse = (link: string) => {
    const [to, query] = link.split('?');
    const fields = Object.fromEntries(query!.split('&').map((f) => f.split('=').map(decodeURIComponent)));
    return { to, fields };
};

describe('answerReport', () => {
    it('is a visible draft: the prompt line, that answer, the app version and the model', () => {
        const { to, fields } = parse(answerReport(en, 'Two & two = 5?', 'fireworks.accounts/x/glm', '1.2.3').link);
        expect(to).toBe('mailto:support@extropolis.ai');
        expect(Object.keys(fields)).toEqual(['subject', 'body']);
        expect(fields.subject).toBe('GAIA answer report');
        expect(fields.body).toBe("What's wrong with this answer? (write here)\r\n\r\n\r\nThe answer:\r\nTwo & two = 5?\r\n\r\nApp version: 1.2.3\r\nModel: glm");
    });

    it('says an answer came from the demo, and only then', () => {
        const report = answerReport(en, 'Two.', null, '1.2.3', true);
        expect(report.text).toBe("What's wrong with this answer? (write here)\n\n\nThe answer:\nTwo.\n\nThis answer came from the GAIA demo.\nApp version: 1.2.3");
        expect(parse(report.link).fields.body).toContain('This answer came from the GAIA demo.');
        expect(answerReport(en, 'Two.', null, '1.2.3').text).not.toContain('demo');
        const long = answerReport(en, 'word '.repeat(5000), null, '1.2.3', true);
        expect(long.link.length).toBeLessThanOrEqual(REPORT_LINK_MAX);
        expect(parse(long.link).fields.body).toContain('This answer came from the GAIA demo.');
    });

    it.each(['en', 'ar'])('carries nothing invisible in %s, and keeps emoji whole', (locale) => {
        const hidden = 'a\u200Bb\u2066c\u2069\uFEFF\u{E0041}\u0007 \u{1F469}\u200D\u{1F4BB}';
        const report = answerReport(translator(locale), hidden, 'glm', '1.2.3');
        expect(report.text).toContain('abc \u{1F469}\u200D\u{1F4BB}');
        expect(report.text).not.toMatch(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u0007]|\u{E0041}/u);
    });

    it.each([['plain', 'word '], ['Arabic', 'كلمة '], ['emoji', '\u{1F600}']])('cuts a long %s answer to fit, says so, and copies it whole', (_kind, unit) => {
        const answer = unit.repeat(5000).trim();
        const report = answerReport(en, answer, 'glm', '1.2.3');
        expect(report.link.length).toBeLessThanOrEqual(REPORT_LINK_MAX);
        const { body } = parse(report.link).fields;
        expect(body).toContain('too long for an email draft');
        expect(body).toContain('Model: glm');
        expect(body).not.toContain('\uFFFD');
        expect(report.text).toContain(answer);
        expect(report.text).not.toContain('too long');
    });
});
