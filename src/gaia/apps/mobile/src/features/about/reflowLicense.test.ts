// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import npmNotices from './notices.gen.json';
import { reflowLicense } from './reflowLicense';

const apache = npmNotices.find((n) => n.license === 'Apache-2.0' && n.licenseText.includes('Apache License'))?.licenseText ?? '';

describe('reflowLicense', () => {
    it('keeps every word of the Apache-2.0 text, only moving whitespace', () => {
        expect(apache).toContain('Apache License');
        const out = reflowLicense(apache);
        expect(out.replace(/\s+/g, '')).toBe(apache.replace(/\s+/g, ''));
        expect(out.length).toBeLessThan(apache.length);
    });

    it('joins a hard-wrapped paragraph into one line and drops its indentation', () => {
        expect(reflowLicense('   "License" shall mean the terms\n      and conditions for use.\n\nSecond paragraph\nhere.')).toBe('"License" shall mean the terms and conditions for use.\n\nSecond paragraph here.');
    });

    it('keeps each list item on its own line, with its continuation joined to it', () => {
        expect(reflowLicense('You must:\n(a) give a copy of\n    this License; and\n(b) keep notices.\n1. Definitions.\n- dash item')).toBe('You must:\n(a) give a copy of this License; and\n(b) keep notices.\n1. Definitions.\n- dash item');
    });

    it('keeps an all-caps heading on its own line, joining its own wrapped lines', () => {
        expect(reflowLicense('Intro text\nthat wraps.\nTERMS AND CONDITIONS FOR USE,\nREPRODUCTION, AND DISTRIBUTION\nBody starts\nhere.')).toBe('Intro text that wraps.\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\nBody starts here.');
    });
});
