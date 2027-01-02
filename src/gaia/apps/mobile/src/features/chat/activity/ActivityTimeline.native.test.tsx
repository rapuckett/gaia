// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { AgentStep } from '@webui/types';
import { Platform } from 'react-native';

import type { StreamEvent } from '@/api/client.types';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';

import { ActivityTimeline } from './ActivityTimeline';
import { stepsFromEvents } from './stepsFromEvents';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const DONE = 'Downloaded the speech model (2.4 GB)';

const call = (id: number, extra: Partial<AgentStep> = {}): AgentStep => ({
    id, type: 'tool', label: 'Using tool', tool: 'run_shell_command', narration: 'Running echo', active: false, success: true, timestamp: id, ...extra,
});

describeNative('a download the user waited on', () => {
    it('stays in the turn after later steps, drawn as done rather than as a warning', async () => {
        const events = [
            { type: 'status', status: 'working', phase: 'speech_model_download', message: 'Downloading the speech model, one time (2.4 GB)' },
            { type: 'status', status: 'working', phase: 'speech_model_downloaded', message: DONE },
            { type: 'tool_start', tool: 'transcribe_media', detail: 'path: a.wav', narration: 'Transcribing a.wav' },
            { type: 'tool_result', success: true, summary: 'done' },
        ] as StreamEvent[];
        const steps = stepsFromEvents(events, translator('en'));
        expect(steps.filter((s) => s.kept)).toHaveLength(1);

        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByRole('button'));
        expect(screen.getByText(DONE)).toBeTruthy();
        expect(screen.getByTestId('kept-step')).toBeTruthy();
    });
});

describeNative("a voice turn's note", () => {
    it('shows its words without the spoken tags', async () => {
        const note: AgentStep = { id: 1, type: 'commentary', label: 'Note', detail: '<spoken>Four invoices.</spoken>\n\nTable below.', active: false, timestamp: 1 };
        await render(<ActivityTimeline steps={[note, call(2)]} />, { wrapper: ThemeProvider });
        expect(screen.getByText('Four invoices.\n\nTable below.')).toBeTruthy();
    });
});

describeNative('the folded line over a call that failed', () => {
    const steps = [call(1), call(2, { tool: 'search_web', narration: 'Searching web', success: false })];

    it('says it calmly once GAIA went on and answered', async () => {
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        expect(screen.getByText('Ran 1 command, tried searching the web')).toBeTruthy();
    });

    it('says it failed on a turn that stopped short', async () => {
        await render(<ActivityTimeline steps={steps} stoppedShort />, { wrapper: ThemeProvider });
        expect(screen.getByText('Ran 1 command, searching web failed')).toBeTruthy();
    });
});

describeNative('a gated call GAIA turned down unasked', () => {
    it('says so, apart from a decline by the person and from a timeout', async () => {
        const steps = [
            call(1, { autoDeclined: true, success: false }),
            call(2, { tool: 'write_file', narration: undefined, declined: true, success: false }),
            call(3, { tool: 'read_file', narration: undefined, timedOut: true, success: false }),
        ];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByRole('button'));
        expect(screen.getByText('Not run, not needed for this request: Running echo')).toBeTruthy();
        expect(screen.getByText(/^You declined: /)).toBeTruthy();
        expect(screen.getByText(/^Timed out, nothing ran: /)).toBeTruthy();
    });

    it('is read from the stream as autoDeclined, not declined', () => {
        const events = [
            { type: 'tool_start', tool: 'run_shell_command', detail: 'command: echo hi' },
            { type: 'tool_result', status: 'denied', declined_by: 'agent', success: false, summary: 'Not run' },
        ] as StreamEvent[];
        expect(stepsFromEvents(events, translator('en'))[0]).toMatchObject({ autoDeclined: true });
        expect(stepsFromEvents(events, translator('en'))[0]!.declined).toBeFalsy();
    });
});

describeNative('a failed shell step in Arabic', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it('translates the exit line under Details', async () => {
        useLocaleStore.getState().setLocale('ar');
        const steps = [call(1, { success: false, result: 'exit 2', commandOutput: { command: 'ls', stdout: '', stderr: 'x', returnCode: 2 } as never })];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getAllByRole('button')[0]);
        await fireEvent.press(screen.getByText(translator('ar')('activity.details')));
        expect(screen.queryByText('exit 2')).toBeNull();
        expect(screen.getAllByText(/رمز الخروج/).length).toBeGreaterThan(0);
    });
});

describeNative('an open failed shell step', () => {
    it('says its exit code once, under Details', async () => {
        const steps = [call(1, { success: false, result: 'exit 2', commandOutput: { command: 'ls', stdout: '', stderr: 'x', returnCode: 2 } as never })];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getAllByRole('button')[0]);
        expect(screen.queryAllByText(/exit/i)).toHaveLength(0);
        await fireEvent.press(screen.getByText(translator('en')('activity.details')));
        expect(screen.getAllByText(/exit/i)).toHaveLength(1);
    });
});

describeNative('step rows with a folded thought', () => {
    it('each get their own testID', async () => {
        const thought = (id: number): AgentStep => ({ id, type: 'thinking', label: 'Thinking', detail: `plan ${id}`, active: false, timestamp: id });
        const steps = [thought(1), call(2, { detail: 'command: a' }), thought(3), call(4, { detail: 'command: b' })];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByRole('button'));
        expect(screen.getByTestId('step-row-1')).toBeTruthy();
        expect(screen.getByTestId('step-row-3')).toBeTruthy();
        expect(screen.queryByTestId('step-row--1')).toBeNull();
    });
});

describeNative('a confirmation that timed out', () => {
    const RAW = 'Tool approval for write_file timed out after 60 s';

    it('is a translated warning with the raw text under a closed Details', async () => {
        const steps = stepsFromEvents([{ type: 'status', status: 'warning', phase: 'confirm_timeout', message: RAW }] as StreamEvent[], translator('en'));
        expect(steps[0]).toMatchObject({ type: 'status', success: false, detail: RAW });

        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        expect(screen.getByText("You didn't answer in time, so GAIA didn't do this step.")).toBeTruthy();
        expect(screen.queryByText(RAW)).toBeNull();
        await fireEvent.press(screen.getByTestId('step-warning-details-toggle'));
        expect(screen.getByTestId('step-warning-details-text')).toBeTruthy();
    });

    it('gives other warnings no Details', async () => {
        const steps = stepsFromEvents([{ type: 'status', status: 'warning', message: 'Execution paused' }] as StreamEvent[], translator('en'));
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        expect(screen.queryByTestId('step-warning-details-toggle')).toBeNull();
    });
});

const autoNote = (id: number, mode: string, action: string): AgentStep => ({ id, type: 'status', label: `${mode} is on, so GAIA didn't ask first. ${action}`, active: false, success: false, timestamp: id });

describeNative('calls a permission mode ran without asking', () => {
    it('fold into one chip per mode with the right counts, and no line before each call', async () => {
        const steps = [
            autoNote(1, 'Full access', 'Running npm test'),
            call(2),
            autoNote(3, 'Full access', 'Running git status'),
            call(4),
            autoNote(5, 'Auto mode', 'Saving notes.md'),
            call(6, { tool: 'write_file' }),
        ];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        expect(screen.queryByText(/didn't ask first/)).toBeNull();
        screen.getByText(translator('en').plural('activity.autoApproved', 2));
        screen.getByText(translator('en').plural('activity.autoModeApproved', 1));
        await fireEvent.press(screen.getByTestId('auto-approved-full-chip'));
        screen.getByText('Running npm test');
        screen.getByText('Running git status');
        expect(screen.queryByText('Saving notes.md')).toBeNull();
    });
});

describeNative('calls Workspace ran without asking', () => {
    it('fold into their own chip, apart from Auto, and keep their list', async () => {
        const steps = [
            autoNote(1, 'Workspace access', 'Running npm test'),
            call(2),
            autoNote(3, 'Auto mode', 'Running git status'),
            call(4),
        ];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        expect(screen.queryByText(/didn't ask first/)).toBeNull();
        screen.getByText('Workspace: 1 action ran without asking');
        screen.getByText(translator('en').plural('activity.autoModeApproved', 1));
        await fireEvent.press(screen.getByTestId('auto-approved-workspace-chip'));
        screen.getByText('Running npm test');
        expect(screen.queryByText('Running git status')).toBeNull();
    });
});

describeNative('a long run of steps', () => {
    const TOOLS = ['read_file', 'search_files', 'list_dir'];
    const many = (n: number, running: boolean) => Array.from({ length: n }, (_, i) => call(i + 1, { tool: TOOLS[i % 3], narration: `Step ${i + 1}`, active: running && i === n - 1 }));

    it('scrolls in a window while running, with every step still in the tree', async () => {
        await render(<ActivityTimeline steps={many(12, true)} running />, { wrapper: ThemeProvider });
        expect(screen.getByTestId('steps-window')).toBeTruthy();
        expect(screen.getByTestId('steps-window').props.accessibilityLabel).toBe('Steps so far');
        expect(screen.getByTestId('steps-window').props.accessible).toBeUndefined();
        expect(screen.getByRole('header', { name: 'Steps so far' }).props.accessible).toBe(true);
        expect(screen.getByText('Step 1')).toBeTruthy();
        expect(screen.getByText('Step 12', { exact: false })).toBeTruthy();
    });

    it('caps the summary line as titles do, so its words are not split at the largest sizes', async () => {
        await render(<ActivityTimeline steps={many(12, false)} />, { wrapper: ThemeProvider });
        const title = within(screen.getByTestId('steps-summary')).getAllByText(/./)[0]!;
        expect(title.props.maxFontSizeMultiplier).toBe(2);
    });

    it('shows a finished run folded, and opens all its steps in the window', async () => {
        await render(<ActivityTimeline steps={many(12, false)} />, { wrapper: ThemeProvider });
        expect(screen.queryByTestId('steps-window')).toBeNull();
        await fireEvent.press(within(screen.getByTestId('steps-summary')).getAllByLabelText(/./)[0]!);
        expect(screen.getByTestId('steps-window')).toBeTruthy();
        expect(screen.getByText('Step 12')).toBeTruthy();
    });
});

describeNative('a refused memory save beside a kept one', () => {
    it('says so once in the summary line', async () => {
        const save = (id: number, extra: Partial<AgentStep>): AgentStep => call(id, { tool: 'remember', narration: `Saving ${id}`, ...extra });
        const steps = [save(1, { skipped: true, result: 'skipped: private chat' }), save(2, { result: 'stored' })];
        await render(<ActivityTimeline steps={steps} />, { wrapper: ThemeProvider });
        screen.getByText('Saved 1 thing to memory (1 not saved)');
    });
});

describeNative('steps saved with a turn, read in German', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it('draws a saved warning from its key and params (CV-41)', async () => {
        useLocaleStore.getState().setLocale('de');
        const step: AgentStep = {
            id: 1, type: 'status', label: 'Your MCP servers are unavailable this session. disk full', active: false, success: false, timestamp: 1,
            key: 'chat.mcpUnavailable', params: { detail: 'disk full' },
        };
        await render(<ActivityTimeline steps={[step]} />, { wrapper: ThemeProvider });
        expect(screen.getByText('Deine MCP-Server sind in dieser Sitzung nicht verfügbar. disk full')).toBeTruthy();
        expect(screen.queryByText(/unavailable this session/)).toBeNull();
    });

    it('keeps the saved English sentence for a key this build lacks', async () => {
        const step: AgentStep = { id: 1, type: 'status', label: 'Something new happened', active: false, success: false, timestamp: 1, key: 'chat.notAKey' };
        await render(<ActivityTimeline steps={[step]} />, { wrapper: ThemeProvider });
        expect(screen.getByText('Something new happened')).toBeTruthy();
    });

    it('translates the model server outage sentence on an error step (CV-40)', async () => {
        useLocaleStore.getState().setLocale('de');
        const step: AgentStep = { id: 1, type: 'error', label: 'Error', detail: "The model server isn't answering, so GAIA couldn't reply.", active: false, success: false, timestamp: 1 };
        await render(<ActivityTimeline steps={[step]} />, { wrapper: ThemeProvider });
        expect(screen.getByText('Der Modellserver antwortet nicht, daher konnte GAIA nicht antworten.')).toBeTruthy();
    });

    it('leaves an error step in English as the PC sent it', async () => {
        const step: AgentStep = { id: 1, type: 'error', label: 'Error', detail: "The model server isn't answering, so GAIA couldn't reply.", active: false, success: false, timestamp: 1 };
        await render(<ActivityTimeline steps={[step]} />, { wrapper: ThemeProvider });
        expect(screen.getByText("The model server isn't answering, so GAIA couldn't reply.")).toBeTruthy();
    });
});
