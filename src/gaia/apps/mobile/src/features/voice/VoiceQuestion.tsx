// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { QuestionRequest } from '@/data';
import { QuestionCard, questionCardData } from '@/features/questions';

/** GAIA's question over voice mode. Choices are tapped here; a typed answer goes in the chat's message box. */
export function VoiceQuestion({ chatId, question, onBackToChat, onExpired }: { chatId: string; question: QuestionRequest; onBackToChat: () => void; onExpired?: () => void }) {
    const data = questionCardData(chatId, question);
    return data ? <QuestionCard key={data.requestId} data={data} onTypeInChat={onBackToChat} onExpired={onExpired} /> : null;
}
