// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ar } from './ar';
import { de } from './de';
import { en } from './en';
import { es419 } from './es-419';
import { ptBR } from './pt-BR';
import type { SampleText } from './types';

export type { SampleExchange, SampleText } from './types';

/** The chat the demo opens on. */
export const GARDEN_CHAT = 'demo-garden';
export const NOTES_CHAT = 'demo-notes';

export const SAMPLE_TEXTS: Readonly<Record<string, SampleText>> = { en, ar, de, 'es-419': es419, 'pt-BR': ptBR };

export function sampleText(locale: string): SampleText {
    return SAMPLE_TEXTS[locale] ?? en;
}
