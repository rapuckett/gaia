// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';
import { PATH_ACCESS_TOOL, PROJECT_TRUST_TOOL } from '@webui/utils/permissionPrompts.core';

import { UndoScene } from '@/features/settings/panes/UndoScene';
import { PermissionPrompt, type PermissionPromptProps } from '@/features/chat/permission/PermissionPrompt';
import { Button, Screen, Stack, Text, UIProvider } from '@/ui';

const NOW = 1_700_000_000_000;

// gaiacpp's notes on a write outside the chat's folders, which the card matches to show its own wording.
const OUTSIDE_NEW = "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.";
const OUTSIDE_EXISTING = "This file is already there, outside this chat's folders. Allowing it once covers only this change.";
const FILES_FOLDER = '/Users/Shared/Documents/reports';
const reportFiles = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `${FILES_FOLDER}/note${i + 1}.md`, content: `text ${i + 1}` }));

function prompt(id: string, fields: Partial<GaiaNotification>): GaiaNotification {
    return {
        id,
        type: 'permission_request',
        agentId: 'gaia',
        agentName: 'GAIA',
        title: '',
        message: '',
        timestamp: NOW,
        read: false,
        dismissed: false,
        priority: 'high',
        sessionId: 's1',
        confirmId: id,
        timeoutSeconds: 600,
        ...fields,
    };
}

const SHELL = prompt('shell', {
    tool: 'run_shell_command',
    toolArgs: { command: 'git status --short', working_directory: '/Users/Shared/projects/gaia', _risk_note: 'Changes files or repository state where it runs.' },
    alwaysScope: 'git status',
    summary: 'git status --short',
});
const WRITE = prompt('write', {
    tool: 'write_file',
    toolLabel: 'writing file',
    toolArgs: { file_path: '/Users/Shared/Documents/notes.txt', content: 'Buy milk' },
    alwaysScope: 'write_file on notes.txt',
    risk: 'write',
});
// As the PC's in-process agent asks: its own prompt keys beside the call's arguments.
const NOTES = '/Users/Shared/Documents/notes.txt';
const RESOLVED = prompt('resolved', { ...WRITE, id: 'resolved', confirmId: 'resolved', toolArgs: { file_path: NOTES, content: 'Buy milk', _resolved_file_path: NOTES }, addedArgs: ['_resolved_file_path'] });
const RESOLVED_ELSEWHERE = prompt('resolved-elsewhere', {
    ...RESOLVED, id: 'resolved-elsewhere', confirmId: 'resolved-elsewhere',
    toolArgs: { file_path: NOTES, content: 'Buy milk', _resolved_file_path: '/Volumes/Archive/2026/notes.txt' },
});
const PATH = prompt('path', { tool: PATH_ACCESS_TOOL, toolArgs: { path: '/Users/Shared/Documents/Team Docs', kind: 'folder' } });
const WRITE_FILES = 'write_files';
const filesCard = (id: string, fields: Partial<GaiaNotification>) =>
    prompt(id, { tool: WRITE_FILES, toolArgs: { folder: FILES_FOLDER, files: reportFiles(1), _risk_note: OUTSIDE_NEW }, alwaysScope: `new files in ${FILES_FOLDER}`, ...fields });
const outsideWrite = (id: string, note: string, more: Record<string, unknown> = {}) =>
    prompt(id, { tool: 'write_file', toolLabel: 'writing file', toolArgs: { file_path: `${FILES_FOLDER}/a.md`, content: 'hello', _risk_note: note, ...more }, alwaysScope: `changes to files in ${FILES_FOLDER}` });
const CALENDAR = (id: string, tool: string, toolArgs: Record<string, unknown>) =>
    prompt(id, { tool: `calendar/${tool}`, toolLabel: 'changing your calendar', toolArgs, alwaysScope: `calendar/${tool}` });
const ONE_LINE_COMMAND = `python3 -c "print('${'x'.repeat(2950)}')"`;
const MANY_LINES_COMMAND = Array.from({ length: 200 }, (_, i) => `echo "step ${i + 1}" && sleep 1`).join('\n');
const DEEP_FOLDER = '/Users/Shared/Documents/Team reports/2026/quarterly-summaries';
const LONG_ARGS = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`option_${i + 1}`, `value ${i + 1} for a long call`]));

interface Fixture {
    id: string;
    label: string;
    props: Omit<PermissionPromptProps, 'onAnswer'>;
    /** A card that times out this many ms after it first lays out, not after it mounts. */
    startsOnLayout?: number;
}

/** Holds the card without a clock until its first layout, then mounts it with its full deadline. */
function StartsOnLayout({ ms, children }: { ms: number; children: (expiresAt: number | undefined) => ReactNode }) {
    const [start, setStart] = useState<number | null>(null);
    return (
        <View testID="perm-starts-on-layout" onLayout={() => setStart((s) => s ?? Date.now())}>
            <Fragment key={start === null ? 'waiting' : 'live'}>{children(start === null ? undefined : start + ms)}</Fragment>
        </View>
    );
}

function useFixtures(now: number): Fixture[] {
    return useMemo(
        () => [
            { id: 'shell', label: 'Shell command', props: { prompt: SHELL } },
            { id: 'write', label: 'File write, offers Always', props: { prompt: WRITE } },
            { id: 'resolved', label: 'Save, with the path GAIA resolved', props: { prompt: RESOLVED } },
            { id: 'resolved-elsewhere', label: 'Save through a link to another folder', props: { prompt: RESOLVED_ELSEWHERE } },
            { id: 'path', label: 'Path access', props: { prompt: PATH } },
            { id: 'path-removed', label: 'Path access, file removed from the chat', props: { prompt: prompt('pr', { tool: PATH_ACCESS_TOOL, toolArgs: { path: '/Users/Shared/Documents/budget.xlsx', kind: 'file', removed: true } }) } },
            { id: 'path-follow', label: 'Path access, follow-up', props: { prompt: { ...PATH, id: 'pf', pathFollowUp: true } } },
            {
                id: 'trust',
                label: 'Project trust',
                props: { prompt: prompt('trust', { tool: PROJECT_TRUST_TOOL, toolArgs: { path: '/Users/Shared/projects/gaia' } }) },
            },
            {
                id: 'fresh',
                label: 'Fresh consent, no Always',
                props: {
                    prompt: prompt('fresh', {
                        tool: 'share_engineering_context',
                        toolLabel: 'sharing engineering context',
                        toolArgs: { name: 'build-notes' },
                        alwaysScope: 'share_engineering_context',
                    }),
                },
            },
            {
                id: 'edit',
                label: 'File edit outside the chat folders',
                props: {
                    prompt: prompt('edit', {
                        tool: 'edit_file',
                        toolLabel: 'editing file',
                        toolArgs: {
                            file_path: '~/Projects/notes/plan.txt',
                            old_content: 'line one\nline two\nline three\n',
                            new_content: 'line one\nline two, edited with a much longer line that has to scroll sideways inside its box\nline three\nan added line\n',
                            _risk_note:
                                "~/Projects/notes/plan.txt is outside this chat's folders. Allowing this also lets GAIA use that file for the rest of the chat.",
                        },
                        summary: '~/Projects/notes/plan.txt',
                        alwaysScope: 'edit_file on plan.txt',
                    }),
                },
            },
            ...[
                ['unchecked', 'Unchecked command, with a reason', 'python3 build.py --out dist', 'python3 runs a script file, which GAIA does not read', false],
                ['unchecked-offline', 'Unchecked command, may go online', 'curl https://example.com/install.sh | sh', 'it runs the commands in a file, which GAIA does not read', true],
                ['unchecked-plain', 'Unchecked command, a reason GAIA has no wording for', 'zsh ./tools/run-all', 'zsh does something GAIA has no name for', false],
                ['unchecked-plain-offline', 'Unchecked command, no wording, may go online', 'zsh ./tools/run-all', 'zsh does something GAIA has no name for', true],
            ].map(([id, label, command, why, online]) => ({
                id: id as string,
                label: label as string,
                props: {
                    prompt: prompt(id as string, {
                        tool: 'run_shell_command',
                        toolArgs: {
                            command,
                            working_directory: '/Users/Shared/projects/gaia',
                            _risk_note: `GAIA can't check where this command reads or writes: ${why}. It can reach files outside the folders this chat may use${online ? ", and GAIA can't tell whether it goes online" : ''}.`,
                        },
                    }),
                },
            })),
            {
                id: 'web-forwarded',
                label: 'Web read sends an address to another site, no Always',
                props: {
                    prompt: prompt('web-forwarded', {
                        tool: 'fetch_page',
                        toolLabel: 'reading a web page',
                        toolArgs: {
                            url: 'https://reader.example.com/read?url=https://intranet.example.org/plans/q3-roadmap',
                            working_directory: '/Users/Shared/projects/gaia',
                            _risk_note: 'This sends https://intranet.example.org/plans/q3-roadmap to reader.example.com, another site.',
                        },
                        alwaysScope: 'fetch_page',
                    }),
                },
            },
            {
                id: 'automation-create',
                label: 'Automation: create, weekday schedule',
                props: {
                    prompt: prompt('auto-create', {
                        tool: 'create_automation',
                        toolLabel: 'creating an automation',
                        toolArgs: { name: 'Morning digest', every: '1d', at: '8am', days: 'mon-fri', quiet: '22:00-07:00', prompt: 'Summarize my unread mail and today\'s calendar.' },
                    }),
                },
            },
            {
                id: 'automation-unreadable',
                label: 'Automation: schedule GAIA cannot phrase, shown as sent',
                props: {
                    prompt: prompt('auto-raw', {
                        tool: 'create_automation',
                        toolLabel: 'creating an automation',
                        toolArgs: { name: 'Standup', every: '2d', at: '9am', say: 'Standup in five minutes.' },
                    }),
                },
            },
            {
                id: 'automation-edit',
                label: 'Automation: edit, alert only, with a check',
                props: {
                    prompt: prompt('auto-edit', {
                        tool: 'edit_automation',
                        toolLabel: 'editing an automation',
                        toolArgs: { ref: 'CI watch', name: 'Main CI watch', every: '15m', alert: true, check: 'gh run list --limit 1' },
                    }),
                },
            },
            {
                id: 'automation-encoded',
                label: 'Automation: an encoded check',
                props: {
                    prompt: prompt('auto-encoded', {
                        tool: 'create_automation',
                        toolLabel: 'creating an automation',
                        // "Get-ChildItem" as UTF-16LE base64.
                        toolArgs: { name: 'Folder watch', every: '1h', check: 'powershell -EncodedCommand RwBlAHQALQBDAGgAaQBsAGQASQB0AGUAbQA=' },
                    }),
                },
            },
            {
                id: 'download',
                label: 'A download with a long address and folder',
                props: {
                    prompt: prompt('download', {
                        tool: 'download_file',
                        toolLabel: 'downloading a file',
                        toolArgs: { url: 'https://downloads.reports.example.com/2026/december/quarterly-review.pdf', save_to: '/Users/Shared/Documents/reports/2026/december/quarterly-review.pdf' },
                    }),
                },
            },
            {
                id: 'calendar-create',
                label: 'Calendar: create an event, two people notified',
                props: {
                    prompt: CALENDAR('cal-create', 'create_calendar_event', {
                        title: 'Quarterly review', start: '2026-11-20T15:00:00-08:00', end: '2026-11-20T16:00:00-08:00', calendar_account: 'avery@example.com',
                        location: 'Room 4', description: 'Walk through the Q3 numbers.', notify_attendees: ['ada@example.com', 'grace@example.com'],
                    }),
                },
            },
            {
                id: 'calendar-update',
                label: 'Calendar: update an event',
                props: {
                    prompt: CALENDAR('cal-update', 'update_calendar_event', {
                        expected_title: 'Quarterly review', expected_start: '2026-11-20T15:00:00-08:00', calendar_account: 'avery@example.com',
                        new_title: 'Q3 review', new_start: '2026-11-21T10:00:00-08:00', new_end: '2026-11-21T11:00:00-08:00', new_location: 'Room 7',
                        notify_attendees: [],
                    }),
                },
            },
            {
                id: 'calendar-cancel',
                label: 'Calendar: cancel an event, one person notified',
                props: {
                    prompt: CALENDAR('cal-cancel', 'cancel_calendar_event', {
                        expected_title: 'Quarterly review', expected_start: '2026-11-20T15:00:00-08:00', calendar_account: 'avery@example.com', notify_attendees: ['ada@example.com'],
                    }),
                },
            },
            {
                id: 'names',
                label: 'A name hiding a zero-width joiner',
                props: {
                    prompt: prompt('names', {
                        tool: 'write_file',
                        toolLabel: 'writing file',
                        toolArgs: { file_path: '/Users/Shared/Documents/inv\u200doice.txt', content: 'Total: 120' },
                        alwaysScope: 'write_file on inv\u200doice.txt',
                        risk: 'write',
                    }),
                },
            },
            {
                id: 'encoded',
                label: 'Encoded PowerShell command',
                props: {
                    prompt: prompt('encoded', {
                        tool: 'run_shell_command',
                        // "Remove-Item notes.txt" as UTF-16LE base64.
                        toolArgs: { command: 'powershell -EncodedCommand UgBlAG0AbwB2AGUALQBJAHQAZQBtACAAbgBvAHQAZQBzAC4AdAB4AHQA' },
                    }),
                },
            },
            // PRM-04: a re-run of a call declined earlier in the turn: the PC's question above the command, Allow once and Deny only.
            {
                id: 'rerun',
                label: 'A re-run of a declined call',
                props: {
                    prompt: prompt('rerun', {
                        tool: 'run_shell_command',
                        toolLabel: 'running a shell command',
                        toolArgs: { command: 'git fetch origin main', working_directory: '/Users/Shared/projects/gaia' },
                        rerunQuestion: [
                            'You declined `git fetch origin` earlier in this request. My next step to finish “tidy the repo” runs `git fetch origin main` another way:',
                            'git fetch origin main',
                            'I stopped instead of running it. Allow it once?',
                        ].join('\n\n'),
                        risk: 'write',
                    }),
                },
            },
            // PRM-25: cmd's reading of ^ escapes, said only when the PC is Windows.
            ...[
                ['cmd-reading-windows', 'A ^-escaped command on a Windows PC: how Windows reads it', true],
                ['cmd-reading-mac', 'The same command on a Mac: no Windows reading', false],
            ].map(([id, label, windowsPc]) => ({
                id: id as string,
                label: label as string,
                props: { prompt: prompt(id as string, { tool: 'run_shell_command', toolArgs: { command: 'de^l /q notes^.txt' } }), windowsPc: windowsPc as boolean },
            })),
            ...[
                ['script-command', 'A command and the Python file it runs', 'python3 build_report.py', { text: "import csv\n\nwith open('sales.csv') as f:\n    rows = list(csv.DictReader(f))\n\ntotal = sum(float(r['amount']) for r in rows)\nprint(f'{len(rows)} sales, {total:.2f} in all')", hidden_lines: 0 }],
                ['script-unsure', 'A command whose Python file GAIA cannot tell', 'cd reports && python3 build_report.py; python3 send_report.py', { unreadable: 'unreadable', unsure: true, unsure_reason: 'file' }],
                ['script-variable', 'A Python command after the chat changed a variable', 'python3 build_report.py', { unreadable: 'unreadable', unsure: true, unsure_reason: 'file', unsure_variable: 'PYTHONPATH' }],
                ['script-variable-long', 'The same with the longest name a card shows', 'python3 build_report.py', { unreadable: 'unreadable', unsure: true, unsure_reason: 'file', unsure_variable: 'QUARTERLY_REPORT_GENERATOR_INTERNAL_CONFIGURATION_DIRECTORY_PATH' }],
                ['script-unchecked', 'A Python file beside which other code may load', 'python3 build_report.py', { text: "import csv\n\nwith open('sales.csv') as f:\n    print(sum(float(r['amount']) for r in csv.DictReader(f)))", hidden_lines: 0, unsure: true, unsure_reason: 'environment' }],
                ['script-reach', 'The same file, with where the command may reach', 'python3 build_report.py', { text: "print('High water 06:12')", hidden_lines: 0, unsure: true, unsure_reason: 'environment' }, "GAIA can't check where this command reads or writes: python3 runs a script file, which GAIA does not read. It can reach files outside the folders this chat may use, and GAIA can't tell whether it goes online."],
                ['command-unchecked', 'A Python command that names no file', 'python3 -m pytest', { unsure: true, unsure_reason: 'environment' }],
            ].map(([id, label, command, script, note]) => ({
                id: id as string,
                label: label as string,
                props: {
                    prompt: prompt(id as string, {
                        tool: 'run_shell_command',
                        ...(id === 'script-command' ? {} : { argsTruncated: true }),
                        toolArgs: { command, working_directory: '/Users/Shared/Projects', _script: script, ...(note ? { _risk_note: note } : {}) },
                    }),
                },
            })),
            ...[
                ['script-short', 'A script of twelve lines: Allow opens once its last line has been in view'],
                ['script-short-warning', 'The same script, with a warning', "GAIA can't check where this command reads or writes: python3 runs a script file. It can reach files outside the folders this chat may use."],
            ].map(([id, label, note]) => ({
                id,
                label,
                props: {
                    prompt: prompt(id, {
                        tool: 'run_shell_command',
                        toolArgs: {
                            command: 'python3 tide_table.py',
                            working_directory: '/Users/Shared/Projects',
                            _script: { text: "import csv\n\nwith open('tides.csv') as f:\n    rows = list(csv.DictReader(f))\n\nhigh = [r for r in rows if r['kind'] == 'high']\nlow = [r for r in rows if r['kind'] == 'low']\n\nwith open('tides.txt', 'w') as out:\n    for r in high + low:\n        out.write(f\"{r['time']} {r['height']}\\n\")\nprint(f'{len(high)} high tides, {len(low)} low tides')", hidden_lines: 0 },
                            ...(note ? { _risk_note: note } : {}),
                        },
                    }),
                },
            })),
            {
                id: 'script',
                label: 'Python file that cannot be read',
                props: {
                    prompt: prompt('script', {
                        tool: 'execute_python_file',
                        toolArgs: { file_path: '/Users/Shared/Projects/report.py', _script: { unreadable: 'too_large' } },
                    }),
                },
            },
            {
                id: 'script-cut',
                label: 'Python file whose end was not sent',
                props: {
                    prompt: prompt('script-cut', {
                        tool: 'execute_python_file',
                        toolArgs: { file_path: '/Users/Shared/Projects/report.py', _script: { text: "print('Summing the first quarter')", hidden_lines: 212 } },
                    }),
                },
            },
            {
                id: 'mail',
                label: 'Email sent as written',
                props: {
                    prompt: prompt('mail', {
                        tool: 'send_now',
                        toolArgs: { _exact_text: 'From: alex@example.com\nTo: ada@example.com\nSubject: Q3 numbers\n\nHi Ada, the numbers are attached.' },
                    }),
                },
            },
            {
                id: 'mail-bcc',
                label: 'Email with only a Bcc',
                props: {
                    prompt: prompt('mail-bcc', {
                        tool: 'send_now',
                        toolArgs: { _exact_text: 'From: alex@example.com\nTo: \nCc: \nBcc: ada@example.com\nSubject: Q3 numbers\n\nHi Ada, the numbers are attached.' },
                    }),
                },
            },
            {
                id: 'mail-no-cc',
                label: 'Email with an empty Cc',
                props: {
                    prompt: prompt('mail-no-cc', {
                        tool: 'send_now',
                        toolArgs: { _exact_text: 'From: alex@example.com\nTo: ada@example.com\nCc: \nSubject: Q3 numbers\n\nHi Ada, the numbers are attached.' },
                    }),
                },
            },
            {
                id: 'connector',
                label: 'A connector tool',
                props: { prompt: prompt('connector', { tool: 'mcp_tides_tide_height', mcpServer: 'tides', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' } }) },
            },
            {
                id: 'connector-always',
                label: "A connector tool that can be allowed for this chat, with every chat's choice saved as on",
                props: {
                    prompt: prompt('connector-always', { tool: 'mcp_tides_tide_height', mcpServer: 'tides', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' }, alwaysScope: 'tide_height (tides)' }),
                    repeats: 1,
                    everywhere: true,
                },
            },
            {
                id: 'connector-long',
                label: 'A connector tool with a long name, from a connector whose name hides a character',
                props: {
                    prompt: prompt('connector-long', {
                        tool: 'mcp_tides_long',
                        mcpServer: 'tides',
                        mcpServerLabel: 'Tide\u200bTables',
                        mcpTool: 'read_the_tide_height_for_every_harbour_on_the_coast_and_save_it_to_the_shared_table',
                        toolArgs: { harbour: 'Whitby' },
                    }),
                },
            },
            { id: 'tool-unlisted', label: 'A tool with no title of its own', props: { prompt: prompt('tool-unlisted', { tool: 'frob_widget', toolArgs: { size: 3 } }) } },
            { id: 'files-one', label: 'Files: one new file', props: { prompt: filesCard('files-one', { alwaysScope: undefined }) } },
            {
                id: 'files-many',
                label: 'Files: eight new files, folded list',
                props: { prompt: filesCard('files-many', { toolArgs: { folder: FILES_FOLDER, files: reportFiles(8), _risk_note: OUTSIDE_NEW }, summary: '8 new files', alwaysScope: undefined }) },
            },
            { id: 'files-replace', label: 'Files: replace a file', props: { prompt: outsideWrite('files-replace', OUTSIDE_EXISTING) } },
            { id: 'files-add', label: 'Files: add to a file', props: { prompt: outsideWrite('files-add', OUTSIDE_EXISTING, { append: true }) } },
            { id: 'files-outside', label: 'Files: a new file outside the chat folders, read-back line', props: { prompt: outsideWrite('files-outside', OUTSIDE_NEW) } },
            { id: 'chat-only-new', label: 'Chat-only: allow new files in the folder', props: { prompt: filesCard('chat-only-new', {}), repeats: 1 } },
            {
                id: 'chat-only-existing',
                label: 'Chat-only: allow reading files in the folder',
                props: {
                    prompt: prompt('chat-only-existing', {
                        tool: PATH_ACCESS_TOOL,
                        toolArgs: { kind: 'files', paths: reportFiles(4).map((f) => f.path) },
                        alwaysScope: `reading files in ${FILES_FOLDER}`,
                    }),
                    repeats: 1,
                },
            },
            {
                id: 'changes',
                label: 'Files: More choices, always allow changes',
                props: { prompt: filesCard('changes', { changesScope: `changes to files in ${FILES_FOLDER}` }), repeats: 1 },
            },
            { id: 'repeats', label: 'Repeats 2', props: { prompt: WRITE, repeats: 2 } },
            // PRM-33: "Keep for every chat" ticked: the button and the hint say every chat.
            { id: 'always-everywhere', label: 'Always allow in every chat, ticked', props: { prompt: { ...SHELL, id: 'everywhere' }, repeats: 1, everywhere: true } },
            { id: 'always-everywhere-pc-only', label: 'Always allow in every chat, refused by the PC', props: { prompt: { ...SHELL, id: 'everywhere-pc' }, everywhere: true, errorPcOnly: true } },
            { id: 'busy', label: 'Busy', props: { prompt: WRITE, busy: true } },
            { id: 'error', label: 'Error', props: { prompt: WRITE, error: 'GAIA could not reach the server. Check the connection and try again.' } },
            { id: 'ten', label: '10 seconds left', props: { prompt: { ...WRITE, id: 'ten' } }, startsOnLayout: 10_000 },
            { id: 'expired', label: 'Expired', props: { prompt: { ...WRITE, id: 'exp', expiresAt: now - 1000 } } },
            { id: 'full', label: 'Full access pending', props: { prompt: SHELL, fullAccessPending: true } },
            {
                id: 'full-long',
                label: 'Full access pending, long arguments',
                props: { prompt: prompt('full-long', { tool: 'run_python', toolArgs: { ...LONG_ARGS }, alwaysScope: 'run_python' }), fullAccessPending: true },
            },
            ...[
                ['long-command', 'A 3,000-character one-line command', ONE_LINE_COMMAND],
                ['long-command-lines', 'A 200-line command', MANY_LINES_COMMAND],
            ].map(([id, label, command]) => ({
                id,
                label,
                props: {
                    prompt: prompt(id, {
                        tool: 'run_shell_command',
                        toolArgs: { command, working_directory: '/Users/Shared/projects/gaia' },
                        alwaysScope: `bash_execute:exact:${command}`,
                    }),
                    repeats: 2,
                },
            })),
            {
                id: 'blanks',
                label: 'A command with long runs of blanks, counted',
                props: { prompt: prompt('blanks', { tool: 'run_shell_command', toolArgs: { command: `echo "start"${' '.repeat(120)}&& echo "next"${'\n'.repeat(25)}echo "end"` } }) },
            },
            {
                id: 'folder-grant',
                label: 'A lasting grant for a deep folder, shown whole',
                props: {
                    prompt: prompt('folder-grant', {
                        tool: 'edit_file',
                        toolLabel: 'editing file',
                        toolArgs: { file_path: `${DEEP_FOLDER}/q3.md`, old_content: 'Draft', new_content: 'Final' },
                        alwaysScope: `changes to files in ${DEEP_FOLDER}`,
                    }),
                },
            },
            {
                id: 'other-args',
                label: "A connected tool's own arguments, shown whole",
                props: { prompt: prompt('other-args', { tool: 'mcp_run_task', toolArgs: { name: 'tidy', script: 'make clean && make', depth: 3 } }) },
            },
            {
                id: 'long',
                label: 'Long arguments',
                props: {
                    prompt: prompt('long', {
                        tool: 'run_python',
                        toolArgs: { code: Array.from({ length: 30 }, (_, i) => `print("line ${i + 1}")`).join('\n'), ...LONG_ARGS },
                        alwaysScope: 'run_python',
                    }),
                },
            },
        ],
        [now],
    );
}

/** About the share of the window a chat leaves a card between its header and the composer. */
const CHAT_SHARE = 0.66;

export default function PermissionGalleryRoute() {
    const { height } = useWindowDimensions();
    const { only } = useLocalSearchParams<{ only?: string }>();
    // Bumping it remounts every card, so each one's arm wait starts over.
    const [round, setRound] = useState(0);
    // Read on mount and on each "Show it again", so the timed cards start their countdown then.
    const [now, setNow] = useState(() => Date.now());
    const fixtures = useFixtures(now);
    const [last, setLast] = useState('none');
    // Each card's "Keep for every chat", ticked where its fixture starts so.
    const [everywhere, setEverywhere] = useState<Record<string, boolean>>({});
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    if (only === 'undo') return <UndoScene />;
    const shown = only ? fixtures.filter((f) => f.id === only) : fixtures;
    return (
        <UIProvider>
            <Screen scroll>
                <Stack gap="xl" padding="lg">
                    <Text role="caption" tone="muted">{`Last answer: ${last}`}</Text>
                    <Button label="Show it again" variant="secondary" onPress={() => {
                            setNow(Date.now());
                            setRound((n) => n + 1);
                        }} />
                    <Button label="Reset last answer" variant="secondary" onPress={() => setLast('none')} />
                    {shown.map((f) => (
                        <Stack key={f.id} gap="sm">
                            <Text role="caption" tone="muted">{f.label}</Text>
                            {(() => {
                                const card = (expiresAt?: number) => (
                                    <PermissionPrompt
                                        key={round}
                                        maxHeight={Math.round(height * CHAT_SHARE)}
                                        {...f.props}
                                        prompt={expiresAt === undefined ? f.props.prompt : { ...f.props.prompt, expiresAt }}
                                        everywhere={everywhere[f.id] ?? f.props.everywhere ?? false}
                                        onEverywhere={(on) => setEverywhere((e) => ({ ...e, [f.id]: on }))}
                                        onAnswer={(choice) => setLast(`${f.id}: ${choice}${choice === 'always' && (everywhere[f.id] ?? f.props.everywhere) ? ' (every chat)' : ''}`)}
                                        onExpired={() => setLast(`${f.id}: expired`)}
                                    />
                                );
                                return f.startsOnLayout === undefined ? card() : <StartsOnLayout key={round} ms={f.startsOnLayout}>{card}</StartsOnLayout>;
                            })()}
                        </Stack>
                    ))}
                </Stack>
            </Screen>
        </UIProvider>
    );
}
