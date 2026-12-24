// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { shortModelName } from '@webui/utils/modelList.core';

import type { Translate } from '@/i18n/useT';

/** Where a report about an answer goes. */
export const REPORT_EMAIL = 'support@extropolis.ai';

/** The longest `mailto:` link made: past this, some mail apps open an empty draft or none. */
export const REPORT_LINK_MAX = 8000;

// Characters that show nothing: controls, direction marks, zero-width spaces and tag characters. Joiners stay, since emoji and some scripts need them.
const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;

const visible = (text: string): string => text.replace(/\r\n?|\u2028|\u2029/g, '\n').replace(INVISIBLE, '');

/** Lone surrogates, which can't be put in a link, become the replacement character. */
const encode = (text: string): string => encodeURIComponent(text.replace(/[\uD800-\uDFFF]/gu, '\uFFFD').replace(/\n/g, '\r\n'));

export interface AnswerReport {
    /** Opens a draft in the person's mail app. */
    link: string;
    /** The whole report, for copying. */
    text: string;
}

/** The report about one answer: that answer, the app's version and the model, and nothing else. */
export function answerReport(t: Translate, answer: string, model: string | null | undefined, version: string | undefined): AnswerReport {
    const subject = visible(t.bare('mobileApp.answerReport.subject'));
    const head = visible(`${t.bare('mobileApp.answerReport.prompt')}\n\n\n${t.bare('mobileApp.answerReport.answer')}\n`);
    const about = [
        version ? t.bare('mobileApp.answerReport.version', { version }) : null,
        model ? t.bare('mobileApp.answerReport.model', { model: shortModelName(model) }) : null,
    ].filter((line) => line !== null);
    const foot = visible(about.length ? `\n\n${about.join('\n')}` : '');
    const said = visible(answer).trim();
    const link = (body: string) => `mailto:${REPORT_EMAIL}?subject=${encode(subject)}&body=${encode(body)}`;

    const text = `${head}${said}${foot}`;
    const whole = link(text);
    if (whole.length <= REPORT_LINK_MAX) return { link: whole, text };

    const tail = `\n${visible(t.bare('mobileApp.answerReport.cut'))}${foot}`;
    let room = REPORT_LINK_MAX - link(head + tail).length;
    let kept = '';
    for (const char of said) {
        room -= encode(char).length;
        if (room < 0) break;
        kept += char;
    }
    return { link: link(`${head}${kept.trimEnd()}${tail}`), text };
}
