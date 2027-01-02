// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';

import type { ActiveModel, Message, AgentPrograms, LocalModelStatus, Session, Settings, StartScreen, StreamEvent, SystemStatus } from '@/api/client.types';
import { GaiaApiError, GaiaConsentDeclinedError, GaiaNetworkError, GaiaUnreachableError } from '@/api/errors';
import { PC_ONLY_REFUSAL } from '@/api/constants';
import { createFakeClient, harnessIn, ONE_AGENT, TWO_AGENTS, withAgent } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { FAILED_RESTORE } from '@/features/model/devScenes';
import { LOST_ACTIVE } from '@/features/model/lostScene';
import { jumpToMessage } from './messages/jumpToMessage';
import { IDLE_TURN, useChatStreamStore, writeTurn } from '@/state/chatStreams';
import { failureOf, queueUnsent, useComposerQueueStore } from '@/features/composer/composerQueue';
import { FAILED_FILES } from '@/features/composer/uploadScenes';
import { boxOf, useAttachmentStore } from '@/state/attachments';
import { currentOwner } from '@/state/owner';
import { ScreenBannerProvider, SheetScope, UIProvider, useAppearance } from '@/ui';

import { ChatScreen } from './ChatScreen';
import { MeterSceneData, SessionPanelGalleryData } from './session-panel/SessionPanelGallery';
import { useResourceChoices } from './header/resourceChoices';
import { RESOURCE_SCENES, sceneChoices } from './header/resourceScenes';
import { KeyboardUpOverride, useKeyboardUp } from './header/useKeyboardUp';
import { FIXTURES } from './messages/__fixtures__/messages';

/**
 * Developer gallery (`/dev/chat?state=`): the chat screen with a turn running on the PC.
 * `question` (RC-08, CMP-10): a question card waits and the box says Send answer. `approval` (RC-07): the approval-needed card after the run.
 * `question-answered`, `question-answer-failed` (CMP-10): the same question with "Downloads" typed in the box; tap Send answer, and the answer goes through (the card resolves) or the PC refuses it (the error shows and the text returns to the box).
 * `permission-scrolled`: a tool approval card is pinned and the transcript is scrolled up, so the jump button rides above the card. `permission-room`: a short card with room above it, so the button shows. `permission-tall`: a card so tall the list is too short for the button, which hides. `permission-tall-mid` / `-end`: the tall card's preview box scrolled to the middle or the end (web only).
 * `queue` (CMP-12, CMP-13): a queued text with Add to this reply, a failed one with Send again.
 * `not-sent`: the cloud question was canceled, so the message shows as Not sent. `not-sent-voice`: what was said is back in the box under a line that says so.
 * `queue-starting`: GAIA is still starting, so two messages wait for it and the box stays open; `-one` and `-three` have that many.
 * `env-offline` (SP-17): the chat's internet is off and the session panel is closed, so the offline notice shows above the composer.
 * `one-agent`, `one-agent-recovery`, `one-agent-try-again`, `one-agent-native-failed`: a PC with one agent, so no agent chip; a failed reply whose agent can't start, with Download again, or Try again where the PC can't get it; and one the agent stopped on, with only its Try again.
 * `one-agent-recovery-invalid`: the agent fails its check. `one-agent-recovery-failed`, `-kept`: tap Download again, and the PC turns it down, or keeps it to itself.
 * `agent-fast`, `agent-recovery` (CMP-32): an older PC on gaiacpp, so the box shows Fast and light; the second adds a failed reply whose agent can't start, with the two fixes under it.
 * `custom-model-failed` (CV-84): a reply that failed on a custom model ID that is still set, so it offers to clear it.
 * `failed-files` (CMP-42): two failed uploads under a typed message, one that can be tried again.
 * `failed-no-retry` (CV-21): a failed reply whose text says asking again won't help, so it shows no Try again.
 * `failed-no-retry-unknown`: a failed reply the PC marked not retryable whose text is a generic failure, so it shows the plain no-retry body and no Try again.
 * `agent-native-failed` (CV-69): a reply Fast and light itself failed on, with the way to Full-featured under it (`#tap=native-failed-use-python` switches); `-model` is a model failure, which gets no suggestion.
 * `empty`, `empty-retired` (CV-70): a chat with no messages, and one a retired agent made.
 * `queue-stop` (CMP-15): the same queue; `#tap=composer-stop` ends the turn and the queued texts return to the box.
 * `code-card`, `code-card-keyboard`, `diff-card`, `code-card-short` (DP7 PRM-02/07/10): a 12-line script with a hidden character, the same above the keyboard, a long edit, the script on a screen too short for its details, which move to a sheet (`#tap=perm-show-details`), and `code-card-tiny`, too short even for that, which opens full screen. The pinned notices and strip are eligible and hide while the card waits.
 * `code-card-ax`: the script, with Always allow, where its heading, warnings and answers can't fit above the composer, as at the largest accessibility text sizes: it opens full screen, Deny and the timer fixed at the bottom (`#scroll=perm-modal-scroll:<px>`, `#tap=perm-show-details`). The web has no text size, so its scene is short instead.
 * `ask-command`, `ask-command-short`, `ask-write`, `ask-save`, `ask-save-short`, `ask-folder`, `ask-blanks`: what runs, shown above the answers: a long command, a short one, a file being written, one saved in a folder a lasting answer covers (web, an iPad's narrow window: `&fontScale=3.1#vp=377x1158`), a folder grant, a command with long runs of blanks; `ask-cleared`: an edit that clears an automation's quiet hours and days; `ask-cut`: a request too long to show, which can only be denied; `ask-huge`: a command of 6,000 lines, also only denied; `ask-longest`, `ask-longest-wrapped`: the longest that can be allowed, 500 short lines and 500 that wrap to 1,000 rows, drawn in parts while Allow waits; `ask-event`: a calendar event with a long description, two guests and several notes, which opens full screen at the largest text on a small phone (web: `&fontScale=2#vp=320x568`), its guests past the page's edge; `ask-files`: twelve new files, one with a long path; `ask-encoded`: PowerShell in base64, with what it runs, in a folder; `ask-tool`: a tool GAIA doesn't know, with everything it is given; `ask-tool-names`: one whose arguments are named From, Tool and in; `ask-tool-bare`: one given nothing; `ask-connector`: a connector's tool; `ask-rtl`: lines that begin in Arabic and Hebrew, or have no letters, each shown as written. `-keyboard` shows the first and the write above the keyboard, whose height follows the screen's (`#vp=`).
 * `pinned-notices`, `pinned-notices-keyboard` (DP7 PRM-01): the lighter-mode notice, the resource strip and the live-stats hint all eligible with an approval card waiting, which hides them so the card gets the room; the second shows the keyboard up, which hides them too.
 * `panel-from-meter` (CMP-37): an idle chat whose context meter shows; tap it, then Change context size: the panel opens at Context (`#tap=context-meter`, `#tap=context-change-size`).
 * `long-title`: a long chat title, to see how much room the header's actions leave it (narrow windows fold Download and the private toggle into More; `#tap=header-more` opens the menu).
 * `long-chat`: many answered questions and no card, so the older ones fade out under the header (`#scroll=transcript:<px>`, `&fontScale=`).
 * `moved-model`: a model GAIA moved. `restore-failed`: the same with a restore that failed, which shows alone. `lost-model`: the longest of them, a chosen cloud model that is gone.
 * `lost-reply`: the phone lost the PC during a reply. The PC doesn't answer, so Try again stays busy once pressed.
 * `?model=none`: the PC reports no model, so the + menu's Runs on row says Not known yet. Otherwise it says your PC · Local.
 */
export const CHAT_STATES = ['running-empty', 'running-status', 'question', 'question-answered', 'question-answer-failed', 'approval', 'permission-scrolled', 'permission-room', 'permission-tall', 'permission-tall-mid', 'permission-tall-end', 'queue', 'queue-stop', 'queue-starting', 'queue-starting-one', 'queue-starting-three', 'not-sent', 'not-sent-voice', 'env-offline', 'one-agent', 'one-agent-recovery', 'one-agent-try-again', 'one-agent-recovery-invalid', 'one-agent-recovery-failed', 'one-agent-recovery-kept', 'one-agent-native-failed', 'agent-fast','agent-recovery', 'agent-native-failed', 'agent-native-failed-model', 'custom-model-failed', 'failed-files', 'failed-no-retry','failed-no-retry-unknown', 'empty', 'empty-retired', 'pinned-notices', 'pinned-notices-keyboard', 'code-card', 'code-card-keyboard', 'code-card-short', 'code-card-tiny', 'code-card-ax', 'diff-card', 'ask-command', 'ask-command-short', 'ask-write', 'ask-save', 'ask-save-short', 'ask-folder', 'ask-blanks', 'ask-cleared', 'ask-cut', 'ask-huge', 'ask-longest', 'ask-longest-wrapped', 'ask-event', 'ask-files', 'ask-email', 'ask-image', 'ask-image-unknown', 'ask-encoded', 'ask-tool', 'ask-tool-names', 'ask-tool-bare', 'ask-connector', 'ask-rtl', 'ask-command-keyboard', 'ask-write-keyboard', 'panel-from-meter', 'long-title', 'long-chat', 'moved-model', 'restore-failed', 'lost-model', 'lost-reply'] as const;
export type ChatGalleryState = (typeof CHAT_STATES)[number];

/** The web has no soft keyboard, so its scene shrinks the screen by an iPhone's: 336 pt, 260 on one with a home button, 200 in landscape. */
const keyboardHeight = (window: number) => (window >= 700 ? 336 : window >= 500 ? 260 : 200);
/** Too short for the code card's details beside its answers, as at the largest text sizes or in landscape; tiny is too short even for its Show details row. */
const SHORT_VIEWPORT = 630;
const TINY_VIEWPORT = 560;
/** Too short for the code card's heading, warnings and answers: the room AX5 text leaves them on a 390 × 844 phone. */
const AX_VIEWPORT = 400;

const SESSION = {
    id: 'dev',
    title: 'Quarterly reports',
    created_at: '2026-11-14T10:00:00Z',
    updated_at: '2026-11-14T10:00:00Z',
    model: 'Gemma-4-E4B-it-GGUF',
    system_prompt: null,
    message_count: 1,
    document_ids: [],
    agent_type: 'gaia',
    inference_remote: false,
} as Session;

const ACTIVE_MODEL: ActiveModel = {
    provider: 'local',
    model: SESSION.model,
    display_name: 'Gemma 4 E4B',
    label: 'Gemma 4 E4B',
    remote: false,
    is_default: true,
    downloaded: true,
    inference_remote: false,
};
const LOCAL_MODEL: LocalModelStatus = {
    state: 'loaded',
    active_model: SESSION.model,
    active_display_name: 'Gemma 4 E4B',
    active_remote: false,
    model: SESSION.model,
    display_name: 'Gemma 4 E4B',
    placement: null,
    ctx_size: 65536,
    memory: null,
    memory_error: null,
    error: null,
    base_url: null,
    owner: 'gaia',
    busy: false,
    restarting: false,
    restart_error: null,
};

const QUESTION = {
    type: 'needs_input',
    request_id: 'q1',
    question: 'Which folder should I tidy?',
    options: [
        { value: 'documents', label: 'Documents' },
        { value: 'downloads', label: 'Downloads' },
    ],
    allow_free_text: true,
} as StreamEvent;
const CONFIRMATION = { type: 'needs_confirmation', action: 'send_email', summary: 'Send the report to the whole team.' } as StreamEvent;
const QUEUED = [
    { id: 9001, text: 'Also check the budget sheet', state: 'queued' as const },
    { id: 9002, text: 'Then email me the summary', state: 'failed' as const, ...failureOf(new GaiaNetworkError('http://pc.local:4200', new Error('Network request failed'))) },
];

const WAITING = [
    { id: 9003, text: 'Also check the budget sheet', state: 'queued' as const },
    { id: 9004, text: 'Then email me the summary', state: 'queued' as const },
    { id: 9005, text: 'And put the review on my calendar for Friday morning, with the budget sheet attached', state: 'queued' as const },
];
/** How many messages each scene has waiting for GAIA to be ready. */
const WAITING_IN: Partial<Record<ChatGalleryState, number>> = { 'queue-starting': 2, 'queue-starting-one': 1, 'queue-starting-three': 3 };
const STARTING = { lemonade_running: true, init_state: 'initializing', init_tasks: [{ name: 'Loading the model', status: 'running' }] } as SystemStatus;

const PERMISSION = {
    type: 'permission_request',
    confirm_id: 'p1',
    tool: 'write_file',
    tool_label: 'writing file',
    args: { file_path: '/Users/Shared/gaia-demo/notes.txt', content: 'hello' },
    always_scope: 'write_file on notes.txt',
    timeout_seconds: 600,
} as StreamEvent;
const TALL_PERMISSION = {
    ...PERMISSION,
    args: { file_path: '/Users/Shared/gaia-demo/notes.txt', content: Array.from({ length: 40 }, (_, i) => `line ${i + 1} of the file`).join('\n') },
} as StreamEvent;
const ROOM_PERMISSION = {
    type: 'permission_request',
    confirm_id: 'p2',
    tool: 'run_shell_command',
    tool_label: 'running a shell command',
    args: { command: 'git status --short' },
    timeout_seconds: 600,
} as StreamEvent;
const CODE_PERMISSION = {
    type: 'permission_request',
    confirm_id: 'p3',
    tool: 'run_python',
    args: { code: [...Array.from({ length: 11 }, (_, i) => `print("cleanup step ${String(i + 1).padStart(2, '0')}")`), 'print("pay\u200bpal.com login")'].join('\n') },
    timeout_seconds: 600,
} as StreamEvent;
const DIFF_PERMISSION = {
    type: 'permission_request',
    confirm_id: 'p4',
    tool: 'edit_file',
    tool_label: 'editing file',
    args: {
        file_path: '/Users/Shared/gaia-demo/home/Projects/demo-app/edit-me.txt',
        old_content: Array.from({ length: 12 }, (_, i) => `alpha ${String(i + 1).padStart(2, '0')}`).join('\n'),
        new_content: Array.from({ length: 12 }, (_, i) => `beta ${String(i + 1).padStart(2, '0')} edited`).join('\n'),
    },
    always_scope: 'edit_file on edit-me.txt',
    timeout_seconds: 600,
} as StreamEvent;
const ask = (id: string, fields: Record<string, unknown>) => ({ type: 'permission_request', confirm_id: id, timeout_seconds: 600, ...fields }) as StreamEvent;
const LONG_COMMAND = [
    'rsync -a --delete --exclude node_modules --exclude .venv /Users/Shared/gaia-demo/projects/demo-app/ /Volumes/Backup/demo-app/',
    ...Array.from({ length: 14 }, (_, i) => `tar -czf "/Volumes/Backup/part-${String(i + 1).padStart(2, '0')}.tar.gz" "/Users/Shared/gaia-demo/data/set-${i + 1}"`),
    'echo "backup finished"',
].join('\n');
const ASK_COMMAND = ask('a1', { tool: 'run_shell_command', args: { command: LONG_COMMAND, working_directory: '/Users/Shared/gaia-demo' }, always_scope: `bash_execute:exact:${LONG_COMMAND}` });
const ASK_WRITE = ask('a2', {
    tool: 'write_file',
    tool_label: 'writing file',
    args: { file_path: '/Users/Shared/gaia-demo/notes/summary.md', content: Array.from({ length: 28 }, (_, i) => `- point ${i + 1} of the summary`).join('\n') },
    always_scope: 'write_file on summary.md',
});
const ASK_SAVE = ask('a17', {
    tool: 'write_file',
    tool_label: 'writing file',
    args: { file_path: '/Users/Shared/Studio/Documents/notes.txt', content: ['Call with Maya and Devon', ...Array.from({ length: 10 }, (_, i) => `- point ${i + 2} of the call`)].join('\n') },
    always_scope: 'changes to files in /Users/Shared/Studio/Documents',
});
const DEEP_FOLDER = '/Users/Shared/gaia-demo/Documents/Team reports/2026/quarterly-summaries';
const ASK_FOLDER = ask('a3', {
    tool: 'edit_file',
    tool_label: 'editing file',
    args: { file_path: `${DEEP_FOLDER}/q3.md`, old_content: 'Draft', new_content: 'Final' },
    always_scope: `changes to files in ${DEEP_FOLDER}`,
});
// The PC's own words (tests/fixtures/image_consent_cases.json), which the card matches to show its own.
const askImage = (id: string, summary: string, note: string) =>
    ask(id, {
        tool: 'send_image_to_cloud',
        summary,
        args: { path: '/Users/Shared/gaia-demo/Screenshots/checkout-error.png', question: 'What does the error message say?', _risk_note: `${note} Your answer covers images for the rest of this reply.` },
    });
const ASK_FILES = ask('a11', {
    tool: 'write_files',
    tool_label: 'writing files',
    args: {
        folder: DEEP_FOLDER,
        files: ['q1.md', 'q2.md', 'q3.md', 'q4.md', 'summary of the whole year for the garden club members.md', 'budget.csv', 'members.csv', 'plants.csv', 'minutes.md', 'events.md', 'photos.md', 'readme.md'].map((name) => ({ path: `${DEEP_FOLDER}/${name}`, content: `# ${name}\n` })),
    },
});
const ASK_EMAIL = ask('a20', {
    tool: 'send_email',
    args: { _exact_text: `From: alex@example.com\nTo: ada@example.com, grace@example.com\nCc: devon@example.com\nSubject: Harbor walk on Saturday\n\nHi both,\n\n${Array.from({ length: 10 }, (_, i) => `Stop ${i + 1} is at the northern berth, ten minutes after the one before.`).join('\n')}\n\nAlex` },
});
const ASK_EVENT = ask('a9', {
    tool: 'calendar/create_calendar_event',
    tool_label: 'changing your calendar',
    args: {
        title: 'Garden club picnic',
        start: '2027-05-15T11:00:00-07:00',
        end: '2027-05-15T14:00:00-07:00',
        calendar_account: 'avery@example.com',
        location: 'Riverside Park, north lawn',
        description: 'Bring a blanket, a hat and something to share. We meet at the north gate, walk to the lawn together and eat at noon. If it rains, we move to the hall behind the library.',
        notify_attendees: ['ada@example.com', 'grace@example.com'],
        _risk_note: ['Another event is on your calendar at that time.', 'Two people get an email about it.', 'The place is outside your usual area.'].join('\n'),
    },
    always_scope: 'calendar/create_calendar_event',
});
const AX_PERMISSION = { ...CODE_PERMISSION, confirm_id: 'p5', always_scope: 'run_python' } as StreamEvent;
const CARD_PERMISSIONS: Partial<Record<ChatGalleryState, StreamEvent>> = {
    'code-card': CODE_PERMISSION,
    'code-card-keyboard': CODE_PERMISSION,
    'code-card-short': CODE_PERMISSION,
    'code-card-tiny': CODE_PERMISSION,
    'code-card-ax': AX_PERMISSION,
    'diff-card': DIFF_PERMISSION,
    'ask-command': ASK_COMMAND,
    'ask-command-short': ask('a4', { tool: 'run_shell_command', args: { command: 'git status --short' }, always_scope: 'bash_execute:cmd:git status' }),
    'ask-write': ASK_WRITE,
    'ask-save': ASK_SAVE,
    'ask-save-short': ask('a21', { tool: 'write_file', tool_label: 'writing file', args: { file_path: '/Users/Shared/Studio/Documents/notes.txt', content: 'Call with Maya and Devon\n- book the hall' }, always_scope: 'changes to files in /Users/Shared/Studio/Documents' }),
    'ask-folder': ASK_FOLDER,
    'ask-blanks': ask('a5', { tool: 'run_shell_command', args: { command: `echo "start"${' '.repeat(120)}&& echo "next"${'\n'.repeat(25)}echo "end"` } }),
    'ask-cleared': ask('a6', { tool: 'edit_automation', args: { ref: 'Morning summary', every: '1d', quiet: '', days: '' } }),
    'ask-cut': ask('a7', { tool: 'run_shell_command', args: { command: `${LONG_COMMAND}\u2026 [+81,204 more characters not shown]` }, args_truncated: true, always_scope: 'bash_execute:cmd:rsync' }),
    'ask-longest': ask('a9', { tool: 'run_shell_command', args: { command: Array.from({ length: 500 }, (_, i) => `echo ${i + 1}`).join('\n') } }),
    'ask-longest-wrapped': ask('a10', { tool: 'run_shell_command', args: { command: Array.from({ length: 500 }, (_, i) => `echo ${i + 1} `.padEnd(80, 'word ')).join('\n') } }),
    'ask-huge': ask('a8', { tool: 'run_shell_command', args: { command: Array.from({ length: 6000 }, (_, i) => `echo ${i + 1}`).join('\n') } }),
    'ask-event': ASK_EVENT,
    'ask-files': ASK_FILES,
    'ask-email': ASK_EMAIL,
    'ask-image': askImage('a13', 'Send this image to Fireworks AI?', 'Fireworks AI gets this image and what GAIA asks about it.'),
    'ask-image-unknown': askImage('a14', 'Send this image to a model outside GAIA?', "GAIA can't tell which company's model reads this image. That model gets the image and what GAIA asks about it."),
    'ask-encoded': ask('a15', { tool: 'run_shell_command', args: { command: 'powershell -NoProfile -EncodedCommand RwBlAHQALQBDAGgAaQBsAGQASQB0AGUAbQAgAC0AUABhAHQAaAAgAEMAOgBcAFUAcwBlAHIAcwBcAFAAdQBiAGwAaQBjAFwAUgBlAHAAbwByAHQAcwAgAC0ARgBpAGwAdABlAHIAIAAqAC4AdABtAHAAIAB8ACAAUgBlAG0AbwB2AGUALQBJAHQAZQBtAA==', working_directory: '/Users/Shared/gaia-demo' } }),
    'ask-tool': ask('a16', { tool: 'share_report', args: { title: 'Quarterly summary', to: ['ada@example.com', 'grace@example.com'], link: 'https://example.com/reports/2026/q3', working_directory: '/Users/Shared/gaia-demo/Documents' } }),
    'ask-tool-names': ask('a17', { tool: 'sync_harbour_ledger', args: { From: 'Whitby harbour office', Tool: 'gauge', in: 'metres', note: 'Tuesday, before the tide turns at the northern berth' }, always_scope: 'sync_harbour_ledger' }),
    'ask-tool-bare': ask('a18', { tool: 'sync_harbour_ledger', args: {} }),
    'ask-connector': ask('a19', { tool: 'mcp_tides_tide_height', mcp_server: 'tides', mcp_server_label: 'Tide Tables', mcp_tool: 'tide_height', args: { From: 'Whitby', harbour: 'Whitby', note: 'Spring tide,\nhigh water' } }),
    'ask-rtl': ask('a12', { tool: 'run_shell_command', args: { command: '"\u0645\u0631\u062D\u0628\u0627" && ls\n"\u05E9\u05DC\u05D5\u05DD" > notes.txt\n}\n1 > 2\n"\u05D0" && "\u05D1"\ncp \u05D0 \u05D1\nx = \u0639 10 - 3\necho "done"' } }),
    'ask-command-keyboard': ASK_COMMAND,
    'ask-write-keyboard': ASK_WRITE,
};
const MANY_MESSAGES = FIXTURES.many.messages;
const FAST_SETTINGS = {
    custom_model: null, model_status: null, dynamic_tools: false, dynamic_tools_locked: false,
    agent_mode: 'manual', network_policy: 'cloud_allowed', flagship_agent: 'gaiacpp', gaiacpp_available: false,
} as Settings;
const GETTABLE = { installed: false, size_bytes: 9_400_000, can_download: true };
const FAST_PROGRAMS = withAgent(TWO_AGENTS, GETTABLE);
const ONE_PROGRAMS: Record<string, AgentPrograms> = {
    'one-agent': ONE_AGENT,
    'one-agent-recovery': withAgent(ONE_AGENT, GETTABLE),
    'one-agent-try-again': withAgent(ONE_AGENT, { installed: false, unavailable_code: 'unreachable', unavailable_reason: "GAIA couldn't reach the download server." }),
    'one-agent-native-failed': ONE_AGENT,
    'one-agent-recovery-invalid': withAgent(ONE_AGENT, GETTABLE),
    'one-agent-recovery-failed': withAgent(ONE_AGENT, GETTABLE),
    'one-agent-recovery-kept': withAgent(ONE_AGENT, GETTABLE),
};
const AGENT_CANT_START = new Set(['agent-recovery', 'one-agent-recovery', 'one-agent-try-again', 'one-agent-recovery-invalid', 'one-agent-recovery-failed', 'one-agent-recovery-kept']);
/** How the PC answers Download in the scenes that refuse it. */
const DOWNLOAD_ANSWERS: Record<string, Error> = {
    'one-agent-recovery-failed': new GaiaApiError(500, 'The disk is read-only.'),
    'one-agent-recovery-kept': new GaiaApiError(403, PC_ONLY_REFUSAL),
};
const FAST_START: StartScreen = {
    cards: [],
    working_folder: { path: '/Users/Shared', name: 'Shared', gaia_folder: false, choosable: false },
    agent_problem: { code: 'gaiacpp_missing', detail: 'gaiacpp is chosen as the agent but it is not installed on this PC.' },
};
const INVALID_START: StartScreen = { ...FAST_START, agent_problem: { code: 'gaiacpp_invalid', detail: 'gaiacpp on this PC does not match what was published, so GAIA will not run it.' } };
const NATIVE_FAILED_REPLY = {
    ...FIXTURES.short.messages[0]!, id: 9102, role: 'assistant' as const, content: 'Error: the agent stopped before it answered', failed: true, failure: 'agent_failed', agent_program: 'gaiacpp',
} as Message;
const CUSTOM_MODEL = 'acme/custom-7b';
const CUSTOM_MODEL_REPLY = {
    ...FIXTURES.short.messages[0]!, id: 9105, role: 'assistant' as const, content: "Error: The model this agent needs isn't installed on the local LLM server. Download it in Settings, then send the message again.", failed: true, failure: 'model_unavailable', stats: { model: CUSTOM_MODEL },
} as Message;
const NO_RETRY_REPLY = {
    ...FIXTURES.short.messages[0]!, id: 9103, role: 'assistant' as const, content: "Error: The model this agent needs isn't installed on the local LLM server. Download it in Settings, then send the message again.", failed: true,
};
const NO_RETRY_UNKNOWN_REPLY = {
    ...FIXTURES.short.messages[0]!, id: 9104, role: 'assistant' as const, content: 'Error: Failed to start the query run: upstream reset', failed: true, retryable: false,
} as Message;
const FAILED_REPLY = {
    ...FIXTURES.short.messages[0]!, id: 9101, role: 'assistant' as const, content: 'Error: the agent did not start', failed: true,
};

const STATUS: StreamEvent = { type: 'status', phase: 'reading', message: 'Reading your request' };

function seedScene(state: ChatGalleryState) {
    if (state === 'env-offline') return;
    useAttachmentStore.setState({ byBox: state === 'failed-files' ? { [boxOf(currentOwner(), 'dev')]: FAILED_FILES } : {} });
    if (state === 'failed-files') useComposerQueueStore.setState({ byChat: {}, drafts: { dev: 'Summarize these' } });
    if (state.startsWith('pinned-') || CARD_PERMISSIONS[state]) {
        useAppearance.setState({ showResources: true });
        useResourceChoices.setState(sceneChoices(RESOURCE_SCENES.hint!));
        writeTurn('dev', { ...IDLE_TURN, status: 'streaming', pendingPermission: (CARD_PERMISSIONS[state] ?? PERMISSION) as typeof IDLE_TURN.pendingPermission });
    } else if (state.startsWith('permission-')) {
        writeTurn('dev', {
            ...IDLE_TURN,
            status: 'streaming',
            pendingPermission: (state === 'permission-room' ? ROOM_PERMISSION : state.startsWith('permission-tall') ? TALL_PERMISSION : PERMISSION) as typeof IDLE_TURN.pendingPermission,
        });
    } else if (state.startsWith('agent-') || ONE_PROGRAMS[state] || state.startsWith('empty') || WAITING_IN[state] || state.startsWith('not-sent') || state === 'panel-from-meter' || state === 'moved-model' || state === 'restore-failed' || state === 'lost-model' || state === 'long-chat' || state === 'failed-no-retry' || state === 'failed-no-retry-unknown' || state === 'custom-model-failed' || state === 'failed-files') writeTurn('dev', { ...IDLE_TURN });
    else if (state === 'lost-reply') writeTurn('dev', { ...IDLE_TURN, error: new GaiaUnreachableError(new GaiaNetworkError('https://pc.local', new Error('connection reset'))) });
    else if (state === 'approval') writeTurn('dev', { ...IDLE_TURN, pendingConfirmation: CONFIRMATION as typeof IDLE_TURN.pendingConfirmation });
    else {
        writeTurn('dev', {
            ...IDLE_TURN,
            status: 'streaming',
            events: state === 'running-status' ? [STATUS] : [],
            pendingQuestion: state.startsWith('question') ? (QUESTION as typeof IDLE_TURN.pendingQuestion) : null,
        });
    }
    if (state === 'queue' || state === 'queue-stop') useComposerQueueStore.setState({ byChat: { dev: QUEUED }, drafts: {} });
    if (state === 'not-sent') queueUnsent('dev', 'Summarize the sales figures for last quarter, compare them with the same quarter a year ago, and list the three regions that changed the most.', new GaiaConsentDeclinedError('chat'));
    if (state === 'not-sent-voice') useComposerQueueStore.setState({ byChat: {}, drafts: { dev: 'Summarize the sales figures for last quarter.' }, notSent: ['dev'] });
    if (WAITING_IN[state]) useComposerQueueStore.setState({ byChat: { dev: WAITING.slice(0, WAITING_IN[state]) }, drafts: {} });
    if (state === 'question-answered' || state === 'question-answer-failed') useComposerQueueStore.setState({ byChat: {}, drafts: { dev: 'Downloads' } });
}

const sceneTimers = new Set<ReturnType<typeof setTimeout>>();
// A scene's staged delays end with its scene, so none outlives the screen.
const sceneDelay = (ms: number) =>
    new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
            sceneTimers.delete(timer);
            resolve();
        }, ms);
        sceneTimers.add(timer);
    });

export function ChatGallery({ state, model }: { state: ChatGalleryState; model?: 'none' }) {
    // Once a real keyboard has been up, the scene follows it.
    const keyboardUp = useKeyboardUp();
    const [keyboardSeen, setKeyboardSeen] = useState(false);
    if (keyboardUp && !keyboardSeen) setKeyboardSeen(true);
    const { height: windowHeight } = useWindowDimensions();
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => {
        const base = createFakeClient({
            sessions: [state === 'empty-retired' ? { ...SESSION, agent_type: 'chat' } : state === 'long-title' ? { ...SESSION, title: 'Quarterly planning review notes' } : SESSION],
            ...(WAITING_IN[state] ? { status: STARTING } : {}),
            activeModel: model === 'none' ? undefined : state === 'lost-model' ? { ...LOST_ACTIVE, restore: { status: 'none' as const, message: null } } : state === 'moved-model' || state === 'restore-failed' ? { ...ACTIVE_MODEL, provider: 'fireworks', model: 'accounts/fireworks/models/kimi-k2p6', display_name: 'Kimi K2.6', remote: true, inference_remote: true, restore: { ...(state === 'restore-failed' ? FAILED_RESTORE : { status: 'none' as const, message: null }), moved_from: 'accounts/fireworks/models/kimi-k2-instruct', moved_to: 'accounts/fireworks/models/kimi-k2p6' } } : state === 'custom-model-failed' ? { ...ACTIVE_MODEL, model: CUSTOM_MODEL, display_name: CUSTOM_MODEL, label: CUSTOM_MODEL, is_default: false, is_custom: true } : ACTIVE_MODEL,
            localModel: model === 'none' ? undefined : LOCAL_MODEL,
            messages: { dev: state.startsWith('permission-') || state === 'long-chat' ? [...MANY_MESSAGES] : AGENT_CANT_START.has(state) ? [FIXTURES.short.messages[0]!, FAILED_REPLY] : state === 'agent-native-failed' || state === 'one-agent-native-failed' ? [FIXTURES.short.messages[0]!, NATIVE_FAILED_REPLY] : state === 'agent-native-failed-model' ? [FIXTURES.short.messages[0]!, { ...NATIVE_FAILED_REPLY, failure: 'model_unavailable' }] : state === 'custom-model-failed' ? [FIXTURES.short.messages[0]!, CUSTOM_MODEL_REPLY] : state === 'failed-no-retry' ? [FIXTURES.short.messages[0]!, NO_RETRY_REPLY] : state === 'failed-no-retry-unknown' ? [FIXTURES.short.messages[0]!, NO_RETRY_UNKNOWN_REPLY] : state.startsWith('empty') ? [] : [FIXTURES.short.messages[0]!] },
            ...(state.startsWith('agent-') || ONE_PROGRAMS[state] ? { settings: FAST_SETTINGS, agentPrograms: ONE_PROGRAMS[state] ?? FAST_PROGRAMS, ...(AGENT_CANT_START.has(state) ?{ start: state === 'one-agent-recovery-invalid' ? INVALID_START : FAST_START, agentDownloadStart: DOWNLOAD_ANSWERS[state] } : { start: { ...FAST_START, agent_problem: undefined } }) } : {}),
            ...(state.startsWith('pinned-') || CARD_PERMISSIONS[state]
                ? { harness: harnessIn('balanced', { notice: true }), resources: RESOURCE_SCENES.hint!.usage }
                : {}),
            environments: state === 'env-offline' ? { dev: { session_id: 'dev', folders: [], removed: [], internet: false, enforced: true, internet_enforced: true } } : undefined,
            // Over half full, so the meter shows.
            ...(state === 'panel-from-meter'
                ? {
                      contextUsage: { available: true as const, ...MeterSceneData.usage },
                      contexts: SessionPanelGalleryData.contexts,
                      contextFit: MeterSceneData.contextFit,
                      chatPerformance: MeterSceneData.performance,
                      environments: { dev: SessionPanelGalleryData.environment },
                      capabilities: { dev: SessionPanelGalleryData.capabilities },
                      documents: SessionPanelGalleryData.documents,
                      permissions: { dev: 'ask' as const },
                      localModel: LOCAL_MODEL,
                  }
                : {}),
        });
        if (state === 'env-offline') return base;
        if (state === 'panel-from-meter') {
            // The rows above Context arrive after the panel opens at it, staggered, as a slow PC's do.
            const later = <A extends unknown[], R>(fn: (...args: A) => Promise<R>, ms: number) => async (...args: A) => {
                await sceneDelay(ms);
                return fn(...args);
            };
            base.getEnvironment = later(base.getEnvironment, 600);
            base.getPermissions = later(base.getPermissions, 800);
            base.listDocuments = later(base.listDocuments, 1000);
            base.getCapabilities = later(base.getCapabilities, 1200);
        }
        // The turn never ends here, so the running state written below stays.
        if (state === 'queue-stop') {
            // The turn ends once GAIA is asked to stop, as it does on the PC.
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => (release = resolve));
            base.cancelChat = async () => {
                release();
                return { status: 'ok', cancelled: true };
            };
            // Stop reaches the PC only once the run has seen an event, so one arrives first.
            base.attachToRun = async function* () {
                await sceneDelay(50);
                yield STATUS;
                await gate;
                yield { type: 'done' } as StreamEvent;
            };
            return base;
        }
        if (state === 'approval') return base;
        if (state === 'lost-reply') {
            // A status that comes through would clear the note.
            base.getSystemStatus = async () => {
                throw new GaiaNetworkError('https://pc.local', new Error('connection reset'));
            };
            base.getActiveRuns = () => new Promise(() => undefined);
        }
        if (state === 'question-answer-failed') {
            base.sendUserInput = async () => {
                throw new GaiaApiError(500, 'Database is locked');
            };
        }
        base.attachToRun = () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<StreamEvent>>(() => undefined) }) });
        return base;
    });
    // The screen mounts only once seeded: a store write while rendering would update subscribers like the drawer mid-render.
    const seeded = useChatStreamStore((s) => state === 'env-offline' || s.turns.dev !== undefined);
    useEffect(() => {
        if (state === 'env-offline') return undefined;
        seedScene(state);
        return () => {
            writeTurn('dev', null);
            useComposerQueueStore.setState({ byChat: {}, drafts: {} });
            for (const timer of sceneTimers) clearTimeout(timer);
            sceneTimers.clear();
        };
    }, [state]);
    useEffect(() => {
        if (!seeded || !state.startsWith('permission-')) return undefined;
        // Scroll up once the transcript has loaded, so the jump button would show.
        const timer = setInterval(() => {
            if (jumpToMessage(MANY_MESSAGES[0]!.id)) clearInterval(timer);
        }, 200);
        return () => clearInterval(timer);
    }, [seeded, state]);
    useEffect(() => {
        if (!seeded || Platform.OS !== 'web' || !/^permission-tall-(mid|end)$/.test(state)) return undefined;
        const timer = setInterval(() => {
            const box = document.querySelector<HTMLElement>('[data-testid="perm-preview-scroll"]');
            if (!box || box.scrollHeight <= box.clientHeight) return;
            const room = box.scrollHeight - box.clientHeight;
            box.scrollTop = state.endsWith('end') ? room : Math.round(room / 2);
            clearInterval(timer);
        }, 200);
        return () => clearInterval(timer);
    }, [seeded, state]);
    if (!seeded) return null;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                  {/* In the app (the web gallery) the outer UIProvider hosts sheets under the app's client; keep this scene's sheets on its own. */}
                  <SheetScope>
                    <ScreenBannerProvider banner={null}>
                      <KeyboardUpOverride.Provider value={state.endsWith('-keyboard') ? (keyboardSeen ? null : true) : state === 'pinned-notices' || CARD_PERMISSIONS[state] ? false : null}>
                        <View style={state.endsWith('-keyboard') && Platform.OS === 'web' ? { height: windowHeight - keyboardHeight(windowHeight) } : state === 'code-card-short' && Platform.OS === 'web' ? { height: SHORT_VIEWPORT } : state === 'code-card-tiny' && Platform.OS === 'web' ? { height: TINY_VIEWPORT } : state === 'code-card-ax' && Platform.OS === 'web' ? { height: AX_VIEWPORT } : { flex: 1 }}>
                        <ChatScreen sessionId="dev" />
                        </View>
                      </KeyboardUpOverride.Provider>
                    </ScreenBannerProvider>
                  </SheetScope>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}
