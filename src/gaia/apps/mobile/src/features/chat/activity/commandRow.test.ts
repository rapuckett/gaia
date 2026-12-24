// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { plainTranslator } from '@webui/i18n/translator';
import type { StreamEvent } from '@webui/types';
import { toolRowText } from '@webui/utils/agentActivity.core';

import { translator } from '@/i18n/useT';

import { stepsFromEvents } from './stepsFromEvents';

// What the server's SSE handler sends for a command, in order.
const command = (cmd: string, title: string) => [
    { type: 'tool_start', tool: 'run_shell_command', detail: 'Executing a shell command', narration: 'Running a shell command' },
    { type: 'tool_args', tool: 'run_shell_command', args: { command: cmd }, detail: `command: ${cmd}`, narration: title },
] as unknown as StreamEvent[];
const ran = [
    { type: 'tool_result', tool: 'run_shell_command', title: 'Result', summary: 'Command completed (no output)', success: true, status: 'success' },
    { type: 'tool_end', success: true },
] as unknown as StreamEvent[];
const declined = [
    { type: 'tool_result', tool: 'run_shell_command', title: 'Result', summary: 'denied: declined by the user', success: false, status: 'denied' },
    { type: 'tool_end', success: false },
] as unknown as StreamEvent[];

describe.each(['en', 'es-419', 'pt-BR', 'de', 'ar'])("a command's step line in %s", (code) => {
    const t = translator(code);
    const line = (events: StreamEvent[]) => toolRowText(stepsFromEvents(events, t)[0]!, t);
    const asked = command('rm old-leaf-list.txt', 'Deleting old-leaf-list.txt');
    const target = 'old-leaf-list.txt';

    it('names what it is doing in the chosen language while it runs', () => {
        expect(line(asked)).toBe(t('activity.cmd.delete', { target }));
    });

    it('keeps a title the model wrote as written', () => {
        const [start, args] = command('rm old-leaf-list.txt', 'Clearing the old list');
        expect(line([start!, { ...args!, model_title: true } as StreamEvent])).toBe('Clearing the old list');
    });

    it("says what it did once it has, in the desktop chat's words", () => {
        expect(line([...asked, ...ran])).toBe(t('activity.cmdDone.delete', { target }));
    });

    it('names the command that was turned down', () => {
        expect(line([...asked, ...declined])).toBe(
            // As the desktop builds it: each language's half on its own, bracketed once.
            t.compose((_, language) => {
                const own = plainTranslator(language);
                return own('tool.declined', { label: own('activity.cmd.delete', { target }) });
            }),
        );
    });
});

it('a finished echo reads "Ran echo"', () => {
    const t = translator('en');
    expect(toolRowText(stepsFromEvents([...command('echo hi', 'Running echo'), ...ran], t)[0]!, t)).toBe('Ran echo');
});
