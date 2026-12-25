// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Paths as the sample PC would show them; nothing is ever opened by them outside the demo. */
export const DOCUMENTS = '~/Documents';
export const GARDEN_FOLDER = `${DOCUMENTS}/Garden`;

export const CHECKLIST_FILE = `${GARDEN_FOLDER}/garden-cleanup-checklist.md`;
export const NOTES_FILE = `${DOCUMENTS}/notes.txt`;
export const CREW_FILE = `${DOCUMENTS}/crew-list.txt`;
export const CREW_LIST = 'Maya\nDevon\n';

/** What the trail crew plan is made from. */
export const TRAIL_FILES: Readonly<Record<string, string>> = {
    'signups.csv': 'name,arrives\nMaya,9:00\nDevon,9:00\nPriya,10:00\nSam,9:30\n',
    'tools.txt': '4 loppers, 3 rakes, 2 saws, 6 pairs of gloves, 1 first aid kit\n',
    'weather.txt': 'Saturday: dry, 58 F at 9:00, 66 F at noon.\n',
    'last-year.txt': 'Start at the north gate. Bring extra water.\n',
};

export interface SampleLease {
    id: string;
    name: string;
    pages: readonly (readonly string[])[];
}

function lease(street: string, rent: string, pets: string): SampleLease {
    const name = `${street.replace(' ', '-')}-lease.pdf`;
    return {
        id: name.replace('.pdf', '').toLowerCase(),
        name,
        pages: [
            [`Residential lease, ${street}`, 'Term: 12 months.', `Rent: ${rent} dollars per month, due on the first.`, 'Deposit: one month of rent.'],
            ['House rules', pets, 'Quiet hours: 10 pm to 7 am.', 'Notice to end the lease: 60 days in writing.'],
        ],
    };
}

export const LEASES: readonly [SampleLease, SampleLease] = [
    lease('Maple Street', '2,150', 'Pets: one cat is allowed. A one-time pet fee of 300 dollars applies.'),
    lease('Oak Avenue', '2,050', 'Pets: no pets of any kind are allowed.'),
];

/** A plain text PDF, a page per entry. ASCII only: the offsets count characters. */
export function pdfBytes(pages: SampleLease['pages']): Uint8Array {
    const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        ...pages.flatMap((lines, i) => {
            const text = lines.map((line) => `(${line.replace(/([\\()])/g, '\\$1')}) Tj T*`).join('\n');
            const content = `BT /F1 12 Tf 16 TL 72 740 Td\n${text}\nET`;
            return [
                `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
                `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
            ];
        }),
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((object, i) => {
        const at = pdf.length;
        pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
        return at;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Uint8Array.from(pdf, (c) => c.charCodeAt(0));
}
