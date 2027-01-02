// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Permission-prompt wording and consent rules, with no store, so the phone app can import them. */

import type { GaiaNotification } from '../types/agent';
import { isMessageKey, ref, type MessageKey, type MessageRef, type Params, type Say } from '../i18n/registry';
import { tEn, type Translate } from '../i18n/translator';
import { isGaiaNote } from './riskNote.core';
import { unseenCode, unseenCommand, unseenStrict, visibleBlankRuns, visibleCode, visibleCommand, visibleStrict } from './calendarApproval.core';
import { askedFiles, askedFilesText, askedPaths } from './permissionFiles.core';
import { ENVIRONMENT_SCRIPT_ALLOWS_ONCE } from './scriptSwitch.core';

/** These decisions apply to one displayed snapshot or code scope, never a tool name. */
/** The prompt raised when a tool reaches outside the chat's files (security.py). */
export const PATH_ACCESS_TOOL = 'allow_path_access';

/** The prompt asking whether to read a folder's CLAUDE.md, AGENTS.md and skills. Answered per folder, never "always". */
export const PROJECT_TRUST_TOOL = 'trust_project_folder';

/** Prompt-only name: an image GAIA opened itself, before a model not proven to run on the PC gets it (`SEND_IMAGE_PROMPT_TOOL` in tool_grants.py). */
export const SEND_IMAGE_TOOL = 'send_image_to_cloud';

/** How long an approval card ignores taps and clicks once it has settled, so a press meant for something else can't grant. */
export const APPROVAL_ARM_MS = 400;

/** The buttons must move or resize by more than this many pixels to restart the wait; smaller drift is layout noise. */
export const APPROVAL_MOVE_PX = 4;

/** The longest Deny waits, counted from the card's first paint, whatever moves; an allow's press must also fall in one wait, so moves can hold it longer. */
export const APPROVAL_ARM_CAP_MS = 1000;

/** A command or script of at most this many lines, as its card draws them, is seen to the end of its last line before anything allows it. */
export const SHORT_RUN_LINES = 40;

/** Arguments that run something, in the order a phone's card lists them. */
export const RUN_ARGS = ['command', 'cmd', 'argv', 'script', 'code'];

/** Whether a listed argument of this name runs: an automation's `check` does too. */
export const runsByName = (name: string): boolean => name === 'check' || RUN_ARGS.includes(name);

/** Whether this command or script is short enough to be seen to its end. Lines of only whitespace around it don't count. */
export function isShortRun(text: string): boolean {
  const withText = text.split('\n').flatMap((line, i) => (line.trim() ? [i] : []));
  return !withText.length || withText[withText.length - 1] - withText[0] < SHORT_RUN_LINES;
}

/** Where the answer buttons sit on screen. */
export interface ButtonsBox { top: number; left: number; width: number; height: number }

/** The wait restarts only when the buttons themselves moved or resized by more than APPROVAL_MOVE_PX; a change elsewhere (a streaming reply, a re-wrapped heading) leaves a tap's target where it was. */
export function buttonsMoved(was: ButtonsBox | null, now: ButtonsBox): boolean {
  return !was || ['top', 'left', 'width', 'height'].some((k) => Math.abs(was[k as keyof ButtonsBox] - now[k as keyof ButtonsBox]) > APPROVAL_MOVE_PX);
}

/** How long to wait from now before arming: the full APPROVAL_ARM_MS, cut short only so the wait is over by APPROVAL_ARM_CAP_MS after the card's first paint. */
export function armDelay(sinceFirstPaintMs: number): number {
  return Math.max(0, Math.min(APPROVAL_ARM_MS, APPROVAL_ARM_CAP_MS - sinceFirstPaintMs));
}

function pathAccessArgs(args: unknown): { target: string | null; kind: unknown; removed: boolean } {
  const { path, kind, removed } = (args ?? {}) as { path?: unknown; kind?: unknown; removed?: unknown };
  return { target: typeof path === 'string' && path.trim() ? path : null, kind, removed: removed === true };
}

/**
 * The question a path-access prompt asks. `kind` is the agent's: it omits it only
 * when nothing exists at the path yet, so a prompt that names no path at all
 * says nothing about whether it exists. `followUp` means it backs a call just allowed.
 */
export function pathAccessQuestion(
  args: unknown,
  followUp = false,
  t: Translate = tEn,
  mark: (path: string) => string = (p) => p,
): string {
  const { target, kind, removed } = pathAccessArgs(args);
  const several = askedPaths(args as Record<string, unknown> | undefined);
  if (several.length) return t('prompt.path.askFiles', { n: several.length });
  // The user took this file off the chat; say so, so an Allow is a choice to bring it back.
  if (target && removed && !followUp) {
    return t('prompt.path.askRemoved', { path: mark(target.split(/[\\/]/).pop() || target) });
  }
  const what = !target
    ? ref('prompt.path.what.unknown')
    : ref(kind === 'folder' ? 'prompt.path.what.folder' : kind === 'file' ? 'prompt.path.what.file' : 'prompt.path.what.new', {
      path: mark(target),
    });
  return t(followUp ? 'prompt.path.askAlso' : 'prompt.path.ask', { what });
}

/** The path-access prompt's heading, in the user's terms rather than the tool's name. */
export function pathAccessTitle(args: unknown, followUp = false, t: Translate = tEn): string {
  const { kind } = pathAccessArgs(args);
  if (kind === 'files') return t('prompt.path.title.files');
  const noun = kind === 'folder' ? 'folder' : kind === 'file' ? 'file' : 'location';
  return t(`prompt.path.${followUp ? 'titleAlso' : 'title'}.${noun}`);
}

/**
 * A permission prompt's heading and question, worded from the call in the UI
 * language rather than from its stored English title and message.
 */
/** Every gated tool's whole-sentence title: one key per sentence, never an action phrase put into another sentence. */
export const PLAIN_TITLES: Record<string, MessageKey> = {
  run_python: 'prompt.title.python',
  execute_python_file: 'prompt.title.pythonFile',
  run_shell_command: 'prompt.title.command',
  bash_execute: 'prompt.title.command',
  write_file: 'prompt.title.write_file',
  file_write: 'prompt.title.write_file',
  write_markdown_file: 'prompt.title.write_markdown_file',
  write_python_file: 'prompt.title.write_python_file',
  edit_file: 'prompt.title.edit_file',
  file_edit: 'prompt.title.edit_file',
  edit_python_file: 'prompt.title.edit_python_file',
  replace_function: 'prompt.title.replace_function',
  update_gaia_md: 'prompt.title.update_gaia_md',
  forget_everything: 'prompt.title.forget_everything',
  forget: 'prompt.title.forget',
  remember: 'prompt.title.remember',
  update_memory: 'prompt.title.update_memory',
  install_cli: 'prompt.title.install_cli',
  sign_in_cli: 'prompt.title.sign_in_cli',
  install_skill: 'prompt.title.install_skill',
  capture_skill: 'prompt.title.capture_skill',
  remove_skill: 'prompt.title.remove_skill',
  open_url: 'prompt.title.open_url',
  web_fetch: 'prompt.title.web_fetch',
  download_file: 'prompt.title.download_file',
  take_screenshot: 'prompt.title.take_screenshot',
  list_windows: 'prompt.title.list_windows',
  read_clipboard: 'prompt.title.read_clipboard',
  write_clipboard: 'prompt.title.write_clipboard',
  notify_desktop: 'prompt.title.notify_desktop',
  wait_for_condition: 'prompt.title.wait_for_condition',
  search_documentation: 'prompt.title.search_documentation',
  generate_image: 'prompt.title.generate_image',
  [SEND_IMAGE_TOOL]: 'prompt.title.send_image',
  git_status: 'prompt.title.git',
  git_diff: 'prompt.title.git',
  git_log: 'prompt.title.git',
  git_show: 'prompt.title.git',
  create_automation: 'prompt.title.create_automation',
  edit_automation: 'prompt.title.edit_automation',
  delete_automation: 'prompt.title.delete_automation',
  remove_automation: 'prompt.title.delete_automation',
  pause_automation: 'prompt.title.pause_automation',
  resume_automation: 'prompt.title.resume_automation',
  send_now: 'prompt.title.send_now',
  send_draft: 'prompt.title.send_now',
  reply_to_message: 'prompt.title.send_now',
  forward_message: 'prompt.title.send_now',
  discard_draft: 'prompt.title.discard_draft',
  update_draft: 'prompt.title.update_draft',
  'send-email/send_now': 'prompt.title.send_now',
  'send-email/send_draft': 'prompt.title.send_now',
  'send-email/reply_to_message': 'prompt.title.send_now',
  'send-email/forward_message': 'prompt.title.send_now',
  'send-email/create_draft': 'prompt.title.create_draft',
  'send-email/discard_draft': 'prompt.title.discard_draft',
  'send-email/update_draft': 'prompt.title.update_draft',
  'calendar/create_calendar_event': 'prompt.title.calendar_create',
  'calendar/update_calendar_event': 'prompt.title.calendar_update',
  'calendar/cancel_calendar_event': 'prompt.title.calendar_delete',
  browser_click: 'prompt.title.browser_do',
  browser_press: 'prompt.title.browser_do',
  browser_type: 'prompt.title.browser_do',
  browser_batch: 'prompt.title.browser_do',
  browser_upload: 'prompt.title.browser_upload',
  browser_open: 'prompt.title.browser_open',
  browser_browse: 'prompt.title.browser_open',
  browser_snapshot: 'prompt.title.browser_snapshot',
  browser_wait_for_login: 'prompt.title.browser_wait_for_login',
  share_engineering_context: 'prompt.title.share_engineering_context',
  append_engineering_context: 'prompt.title.append_engineering_context',
  approve_engineering_code: 'prompt.title.approve_engineering_code',
  open_engineering_app: 'prompt.title.open_engineering_app',
  revoke_engineering_context: 'prompt.title.revoke_engineering_context',
  start_gaia_fix: 'prompt.title.start_gaia_fix',
  bookmark: 'prompt.title.bookmark',
  create_table: 'prompt.title.create_table',
  insert_data: 'prompt.title.insert_data',
  drop_table: 'prompt.title.drop_table',
  run_skill_tool: 'prompt.title.run_skill_tool',
  review_skill_suggestion: 'prompt.title.review_skill_suggestion',
  dismiss_skill_suggestion: 'prompt.title.dismiss_skill_suggestion',
  undo_skill_changes: 'prompt.title.undo_skill_changes',
  edit_image: 'prompt.title.edit_image',
  upscale_image: 'prompt.title.upscale_image',
  generate_3d_model: 'prompt.title.generate_model_three_d',
  generate_music: 'prompt.title.generate_music',
  text_to_speech: 'prompt.title.text_to_speech',
  dictate_document: 'prompt.title.dictate_document',
  transcribe_media: 'prompt.title.transcribe_media',
  refine_transcript: 'prompt.title.refine_transcript',
  analyze_transcript: 'prompt.title.analyze_transcript',
  export_transcript: 'prompt.title.export_transcript',
  generate_sound_effect: 'prompt.title.generate_sound_effect',
  add_watch_directory: 'prompt.title.add_watch_directory',
  browser_login: 'prompt.title.browser_login',
};

/** A tool's own entry in a table, never one every object has (`constructor`). */
const entryOf = <T>(table: Partial<Record<string, T>>, tool: string | undefined): T | undefined =>
  tool !== undefined && Object.prototype.hasOwnProperty.call(table, tool) ? table[tool] : undefined;

/** A tool's whole-sentence title key; a connector's tool has its own (`mcpCall`), and an unlisted tool gets `prompt.title.unknownTool`. */
export function plainTitleKey(tool: string | undefined): MessageKey {
  return entryOf(PLAIN_TITLES, tool) ?? 'prompt.title.unknownTool';
}

/** The catalog key of a request's allow button: one wording on the chat card and in the panel. */
export function allowButtonKey(tool: string | undefined): 'prompt.trust.allow' | 'prompt.image.allow' | 'prompt.allowForChat' | 'prompt.allowOnce' {
  if (tool === PROJECT_TRUST_TOOL) return 'prompt.trust.allow';
  if (tool === SEND_IMAGE_TOOL) return 'prompt.image.allow';
  return tool === PATH_ACCESS_TOOL ? 'prompt.allowForChat' : 'prompt.allowOnce';
}

/** Longest path a notification row shows whole; a longer one is answered from the chat card. */
export const ROW_TARGET_CHARS = 512;

/**
 * Nothing can show all of this request, so it may only be denied: the PC cut part of
 * it to send it, or the script it runs is past the shown cap or couldn't be read.
 */
export function cutShort(n: Pick<GaiaNotification, 'argsTruncated' | 'tool' | 'toolArgs' | 'summary'>): boolean {
  if (n.argsTruncated === true) return true;
  if (n.tool === SKILL_REVIEW_TOOL && !n.summary?.trim()) return true;
  if (markedDenyOnly(n.toolArgs)) return true;
  const script = shownScript(n.tool, n.toolArgs ?? {});
  return !!script && (script.hiddenLines > 0 || script.unreadable !== null || (!!script.unchecked && !uncheckedAllowedOnce(n.toolArgs?._script)));
}

/** A script shown whole beside which Python may load other code: this exact shape, while the switch is on. */
function uncheckedAllowedOnce(script: unknown): boolean {
  if (!ENVIRONMENT_SCRIPT_ALLOWS_ONCE) return false;
  const { text, hidden_lines: hidden, unsure, unsure_reason: why, ...more } = script as Record<string, unknown>;
  return typeof text === 'string' && hidden === 0 && unsure === true && why === 'environment' && !Object.keys(more).length;
}

/** What to say beside Allow on a script GAIA can show but not vouch for; null on any other request. */
export function uncheckedNoteKey(n: Pick<GaiaNotification, 'argsTruncated' | 'tool' | 'toolArgs' | 'summary'>): MessageKey | null {
  return !cutShort(n) && shownScript(n.tool, n.toolArgs ?? {})?.unchecked ? 'prompt.scriptUncheckedAllow' : null;
}

/** The PC says the script this request carries can't be allowed from here, whatever tool it is on. */
function markedDenyOnly(args: Record<string, unknown> | undefined): boolean {
  const script = args?._script;
  return typeof script === 'object' && script !== null && isMarked((script as Record<string, unknown>).deny_only);
}

/** A mark of the PC's that only takes an answer away counts unless it is plainly off. */
const isMarked = (mark: unknown): boolean => mark !== undefined && mark !== null && mark !== false;

/** What a deny-only request says about itself: that its script can't be read, else that it is too long. */
export function cutNoteKey(n: Pick<GaiaNotification, 'argsTruncated' | 'tool' | 'toolArgs' | 'summary'>): MessageKey | null {
  if (!cutShort(n)) return null;
  const script = shownScript(n.tool, n.toolArgs ?? {});
  const reason = script?.unreadable;
  if (script?.variable) return 'prompt.scriptVariable';
  if (reason) return reason === 'unsure' || reason === 'environment' ? SCRIPT_UNREADABLE[reason] : 'prompt.scriptCantRead';
  if (script?.hiddenLines) return 'prompt.cutShort';
  if (script?.unchecked) return 'prompt.scriptUnchecked';
  return markedDenyOnly(n.toolArgs) ? 'prompt.scriptDenyOnly' : 'prompt.cutShort';
}

/** `cutNoteKey` in words; `mark` wraps the variable's name it may give. */
export function cutNoteText(n: Pick<GaiaNotification, 'argsTruncated' | 'tool' | 'toolArgs' | 'summary'>, t: Translate, mark: (name: string) => string = (name) => name): string | null {
  const key = cutNoteKey(n);
  const variable = shownScript(n.tool, n.toolArgs ?? {})?.variable;
  return key && (variable ? t(key, { name: mark(variable) }) : t(key));
}

/**
 * Whether a notification row shows exactly and fully what its Allow allows. Only a request for one
 * named file or folder does: its question carries the whole path. A command, code, a write, a folder's
 * instructions or several files read as a heading alone, so they are answered from the chat card.
 */
export function rowShowsWholeRequest(n: GaiaNotification): boolean {
  if (n.tool !== PATH_ACCESS_TOOL || cutShort(n) || n.rerunQuestion) return false;
  const args = n.toolArgs ?? {};
  if (askedPaths(args).length) return false;
  const { target, removed } = pathAccessArgs(args);
  return !!target && !removed && target.length <= ROW_TARGET_CHARS;
}

/** Who reads the image of a `SEND_IMAGE_TOOL` prompt: a named provider, one the PC says it can't tell, or one it worded in a way this app doesn't know. */
export type ImageReader = { provider: string } | 'unknown' | 'unnamed';

const IMAGE_TO = /^Send this image to (.+)\?$/s;
const IMAGE_GETS = /^.+ gets this image and what GAIA asks about it\. Your answer covers images for the rest of this reply\.$/s;
const IMAGE_CANT_TELL = /^GAIA can't tell which company's model reads this image\./;

/** Read from the PC's fixed wording, which image_consent_cases.json holds for both sides; null for any other prompt. */
export function imageReader(n: Pick<GaiaNotification, 'tool' | 'toolArgs' | 'summary'>): ImageReader | null {
  if (n.tool !== SEND_IMAGE_TOOL) return null;
  const note = typeof n.toolArgs?._risk_note === 'string' ? n.toolArgs._risk_note.trim() : '';
  if (IMAGE_CANT_TELL.test(note)) return 'unknown';
  const provider = IMAGE_GETS.test(note) ? IMAGE_TO.exec(n.summary?.trim() ?? '')?.[1] : undefined;
  // The article belongs to the English sentence, not to the name.
  return provider ? { provider: provider.replace(/^the (?=AMD LLM Gateway$)/, '') } : 'unnamed';
}

/** What the reader gets and how long the answer lasts; null when only the PC's own note says it. */
export function imageNoteText(reader: ImageReader | null, t: Translate, mark: (text: string) => string): string | null {
  if (!reader || reader === 'unnamed') return null;
  return t.compose((say) => {
    const gets = reader === 'unknown' ? say('prompt.image.unknown') : say('prompt.image.gets', { provider: mark(reader.provider) });
    return `${gets} ${say('prompt.image.covers')}`;
  });
}

export function permissionPromptText(
  n: GaiaNotification,
  t: Translate = tEn,
  mark: (text: string) => string = (s) => s,
): { heading: string; question: string } {
  const args = n.toolArgs ?? {};
  if (n.tool === PATH_ACCESS_TOOL) {
    return {
      heading: pathAccessTitle(args, n.pathFollowUp, t),
      question: pathAccessQuestion(args, n.pathFollowUp, t, mark),
    };
  }
  const image = imageReader(n);
  if (image) {
    const heading = image === 'unknown' ? t('prompt.image.titleUnknown') : image === 'unnamed' ? t('prompt.image.titleUnnamed') : t('prompt.image.title', { provider: mark(image.provider) });
    return { heading, question: '' };
  }
  const files = askedFiles(n);
  if (files) return { heading: askedFilesText(files, t, mark).heading, question: '' };
  if (n.tool === PROJECT_TRUST_TOOL) {
    return { heading: t('prompt.trust.title'), question: t('prompt.trust.ask') };
  }
  const mcp = mcpCall(n);
  if (mcp) {
    const server = mark(mcp.server);
    const tool = mcp.tool ? mcpToolWords(mcp.tool) : server;
    return {
      heading: t('prompt.mcp.title', { server: server }),
      question: t('prompt.mcp.ask', { server, tool }),
    };
  }
  // The action fills each half of the question in its own language, so Arabic never lands in the English gloss.
  const tool = (say: Say) => toolAction(n, say) ?? mark(n.toolLabel ?? n.tool ?? '');
  return {
    heading: t(plainTitleKey(n.tool)),
    question: t.compose((say) => say('prompt.needsOk', { tool: tool(say) })),
  };
}

function toolActionKey(n: GaiaNotification): { key: MessageKey; isAction: boolean } | null {
  if (!n.toolLabel || !n.tool) return null;
  const actionKey = `tool.${n.tool}.action`;
  if (isMessageKey(actionKey)) return { key: actionKey, isAction: true };
  const activeKey = `tool.${n.tool}.active`;
  if (isMessageKey(activeKey)) return { key: activeKey, isAction: false };
  return null;
}

/** The call in the UI language ("writing file"), preferring infinitive `.action` over `.active`. */
function toolAction(n: GaiaNotification, say: Say): string | null {
  const found = toolActionKey(n);
  if (!found) return null;
  const label = say(found.key);
  return found.isAction ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** The scope of a folder grant shared by writes, edits and renames. */
const FILE_CHANGE_SCOPE = 'changes to files in ';
/** A chat's grants that also open a folder outside its own (`is_chat_only_scope` in native_tools.py). */
const NEW_FILES_SCOPE = 'new files in ';
const READING_SCOPE = 'reading files in ';
/** A site grant in GAIA Browser: gaiacpp's key for it, or its words in `grantLabel` (cpp/src/approval_text.cpp). */
const BROWSER_SCOPE = /^(?:browser_site:site:|Use GAIA Browser on )(.+)$/;
const BASH_EXACT_SCOPE = 'bash_execute:exact:';
const BASH_CMD_SCOPE = 'bash_execute:cmd:';
/** A connector's tool grant (`MCP_SCOPE_PREFIX` in tool_grants.py): this chat only. */
const MCP_SCOPE = "mcp:";
/** A grant for a skill's tool, gaiacpp's `run_skill_tool:<skill>/<tool>`; it ends with the chat. */
const SKILL_TOOL_SCOPE = 'run_skill_tool:';
/** Programs that run any code they are given, allowed for this chat only. */
const CHAT_COMMAND_SCOPE = /^(?:bash_execute|wait_for_condition):chat:/;
const CODE_LANGUAGES: Record<string, string> = {
  python: 'Python', node: 'JavaScript', perl: 'Perl', ruby: 'Ruby', php: 'PHP', rscript: 'R',
};

/** A shell grant that ends with the chat. */
export function chatOnlyCommand(scope: string | undefined): boolean {
  return !!scope && CHAT_COMMAND_SCOPE.test(scope);
}

/**
 * Localized message ref for a gaiacpp shell grant (`bash_execute:exact:` / `bash_execute:cmd:`),
 * so both the UI language and any bracketed English gloss translate without raw backticks.
 */
export function alwaysCommandScopeRef(
  alwaysScope: string | undefined,
  formatCommand: (cmd: string) => string = (s) => s,
): MessageRef | null {
  if (alwaysScope?.startsWith(BASH_EXACT_SCOPE)) {
    const command = alwaysScope.slice(BASH_EXACT_SCOPE.length);
    if (command) return ref('prompt.always.command', { command: formatCommand(command) });
  }
  if (alwaysScope?.startsWith(BASH_CMD_SCOPE)) {
    const command = alwaysScope.slice(BASH_CMD_SCOPE.length);
    if (command) return ref('prompt.always.commands', { command: formatCommand(command) });
  }
  if (alwaysScope && chatOnlyCommand(alwaysScope)) {
    const command = alwaysScope.replace(CHAT_COMMAND_SCOPE, '');
    const language = CODE_LANGUAGES[command];
    if (language) return ref('prompt.always.code', { language });
    if (command) return ref('prompt.always.commands', { command: formatCommand(command) });
  }
  return null;
}

/**
 * Localized message ref for a translated "always allow" scope (`changes to files in ...`,
 * `<tool> on ...`, `bash_execute:exact:...`, `bash_execute:cmd:...`), so both the UI
 * language and any bracketed English gloss translate without leaking UI words into English.
 */
export function alwaysScopeRef(
  n: GaiaNotification,
  formatName: (value: string) => string = (s) => s,
): MessageRef | null {
  const bashRef = alwaysCommandScopeRef(n.alwaysScope, formatName);
  if (bashRef) return bashRef;
  if (n.alwaysScope?.startsWith(FILE_CHANGE_SCOPE)) {
    return ref('prompt.always.changes', { folder: formatName(n.alwaysScope.slice(FILE_CHANGE_SCOPE.length)) });
  }
  for (const [start, key] of [[NEW_FILES_SCOPE, 'prompt.always.newFiles'], [READING_SCOPE, 'prompt.always.reading']] as const) {
    if (n.alwaysScope?.startsWith(start)) return ref(key, { folder: formatName(n.alwaysScope.slice(start.length)) });
  }
  if (n.alwaysScope === `${SKILL_TOOL_SCOPE}send-email/create_draft`) return ref('prompt.always.drafts');
  if (n.alwaysScope === `${SKILL_TOOL_SCOPE}slide-decks/update_deck_prefs`) return ref('prompt.always.deckStyle');
  const found = toolActionKey(n);
  const prefix = `${n.tool} `;
  if (!found?.isAction || !n.alwaysScope?.startsWith(prefix)) return null;
  const rest = n.alwaysScope.slice(prefix.length);
  if (rest.startsWith('on files in ')) {
    return ref('prompt.always.folder', {
      action: ref(found.key),
      folder: formatName(rest.slice('on files in '.length)),
    });
  }
  return ref('prompt.always.file', {
    action: ref(found.key),
    name: formatName(rest.startsWith('on ') ? rest.slice(3) : rest),
  });
}

const FOLDER_GRANTS: readonly MessageKey[] = ['prompt.always.folder', 'prompt.always.changes', 'prompt.always.newFiles', 'prompt.always.reading'];

/** A lasting answer that covers a whole folder, which a button names by its full path. */
export function coversFolder(n: GaiaNotification): boolean {
  const scope = alwaysScopeRef(n);
  return !!scope && FOLDER_GRANTS.includes(scope.ref);
}

/** Longest name or command prefix an Always button shows; the card's preview and the button's label keep the whole. */
export const BUTTON_NAME_CHARS = 24;

/** A file or folder name cut in the middle with "…", its extension kept. */
export function capName(name: string, max = BUTTON_NAME_CHARS): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : '';
  const stem = name.slice(0, name.length - ext.length);
  const tail = stem.slice(-Math.min(4, Math.floor((max - 1 - ext.length) / 2))) + ext;
  return `${name.slice(0, max - 1 - tail.length)}…${tail}`;
}

/** A command prefix cut at the end after a whole word. */
export function capCommandPrefix(command: string, max = BUTTON_NAME_CHARS): string {
  if (command.length <= max) return command;
  const words = command.split(/\s+/);
  let kept = '';
  for (const word of words) {
    const next = kept ? `${kept} ${word}` : word;
    if (next.length > max - 1) break;
    kept = next;
  }
  return `${kept || command.slice(0, max - 1)}…`;
}

type SentencePair = readonly [chat: MessageKey, every: MessageKey];

const sentencePair = (name: string): SentencePair => {
  const chat = `prompt.alwaysSentence.${name}`;
  const every = `prompt.alwaysSentenceEvery.${name}`;
  if (!isMessageKey(chat) || !isMessageKey(every)) throw new Error(`no Always sentence keys for ${name}`);
  return [chat, every];
};
const WRITE = sentencePair('write');
const EDIT = sentencePair('edit');
const REPLACE = sentencePair('replace');
const WRITE_FOLDER = sentencePair('writeFolder');
const EDIT_FOLDER = sentencePair('editFolder');
const REPLACE_FOLDER = sentencePair('replaceFolder');

/** Tools whose one-file grant has a whole-sentence Always button. */
const SENTENCE_FILE_TOOLS: Partial<Record<string, SentencePair>> = {
  write_file: WRITE,
  file_write: WRITE,
  write_python_file: WRITE,
  write_markdown_file: WRITE,
  edit_file: EDIT,
  file_edit: EDIT,
  edit_python_file: EDIT,
  replace_function: REPLACE,
  update_gaia_md: sentencePair('gaiaMd'),
};

/** Tools whose per-folder grant has a whole-sentence Always button. */
const SENTENCE_FOLDER_TOOLS: Partial<Record<string, SentencePair>> = {
  write_file: WRITE_FOLDER,
  file_write: WRITE_FOLDER,
  write_python_file: WRITE_FOLDER,
  write_markdown_file: WRITE_FOLDER,
  edit_file: EDIT_FOLDER,
  file_edit: EDIT_FOLDER,
  edit_python_file: EDIT_FOLDER,
  replace_function: REPLACE_FOLDER,
};
const BROWSER = sentencePair('browser');

const SENTENCE_SCOPES: Partial<Record<MessageKey, SentencePair>> = {
  'prompt.always.changes': sentencePair('changes'),
  'prompt.always.command': sentencePair('command'),
  'prompt.always.commands': sentencePair('commands'),
  'prompt.always.exactCommand': sentencePair('exactCommand'),
};

/**
 * The Always button as one sentence for exactly what the grant covers; null when no sentence fits, and the caller
 * words the scope itself. `exact` is `exactCommandRef`'s answer, and `shown` words a name, folder or command.
 */
export function alwaysSentence(n: GaiaNotification, everywhere: boolean, exact: MessageRef | null, shown: (value: string) => string, say: Say, capNames = true, unit: (capped: string) => string = (v) => v): string | null {
  const site = exact ? null : alwaysBrowserSite(n);
  if (site) return say(BROWSER[everywhere ? 1 : 0], { site: shown(visibleStrict(site)) });
  const scope = exact ?? alwaysScopeRef(n, shown);
  if (!scope) return null;
  const pair = scope.ref === 'prompt.always.file' ? entryOf(SENTENCE_FILE_TOOLS, n.tool)
    : scope.ref === 'prompt.always.folder' ? entryOf(SENTENCE_FOLDER_TOOLS, n.tool)
    : SENTENCE_SCOPES[scope.ref];
  if (!pair) return null;
  const { action: _action, ...given } = (scope.params ?? {}) as Params;
  const params: Record<string, Params[string]> = { ...given };
  if (capNames) {
    const cuts: Partial<Record<MessageKey, [string, (v: string) => string]>> = {
      'prompt.always.file': ['name', capName],
      'prompt.always.folder': ['folder', capName],
      'prompt.always.changes': ['folder', capName],
      'prompt.always.commands': ['command', capCommandPrefix],
    };
    const cut = cuts[scope.ref];
    const value = cut ? params[cut[0]] : undefined;
    if (cut && typeof value === 'string') {
      const [, lead, text, tail] = /^([\u2066-\u2069\ue000\ue001]*)([^]*?)([\u2066-\u2069\ue000\ue001]*)$/.exec(value) ?? [];
      params[cut[0]] = `${lead}${unit(cut[1](text))}${tail}`;
    }
  }
  return say(pair[everywhere ? 1 : 0], params);
}

/**
 * The site of a GAIA Browser grant, else null. Its Always button and hint are whole sentences
 * (`prompt.alwaysSentence.browser` and the others), never a phrase put into "Always allow {scope}".
 */
export function alwaysBrowserSite(n: Pick<GaiaNotification, 'alwaysScope'>): string | null {
  return (n.alwaysScope && BROWSER_SCOPE.exec(n.alwaysScope)?.[1]) || null;
}

/**
 * What an "always allow" answer covers, in the UI language. The backend words
 * its scope in English (`write_file on notes.txt`, `changes to files in /x`,
 * `bash_execute:exact:...`, `bash_execute:cmd:...`); null when the scope isn't
 * one of those, and the caller keeps the backend's text.
 */
export function alwaysScopeText(n: GaiaNotification, t: Translate): string | null {
  return alwaysScopeWith(n, (key, params) => t.bare(key, params));
}

/** `alwaysScopeText` in the language `say` writes, for a line built inside `t.compose`. */
export function alwaysScopeWith(n: GaiaNotification, say: Say, wrapName: (name: string) => string = (name) => name): string | null {
  const command = alwaysCommandScopeRef(n.alwaysScope, wrapName);
  if (command) return say(command.ref, command.params);
  if (n.alwaysScope?.startsWith(FILE_CHANGE_SCOPE)) {
    return say('prompt.always.changes', { folder: wrapName(n.alwaysScope.slice(FILE_CHANGE_SCOPE.length)) });
  }
  for (const [start, key] of [[NEW_FILES_SCOPE, 'prompt.always.newFiles'], [READING_SCOPE, 'prompt.always.reading']] as const) {
    if (n.alwaysScope?.startsWith(start)) return say(key, { folder: wrapName(n.alwaysScope.slice(start.length)) });
  }
  const action = toolAction(n, say);
  const prefix = `${n.tool} `;
  if (!action || !n.alwaysScope?.startsWith(prefix)) return null;
  const rest = n.alwaysScope.slice(prefix.length);
  if (rest.startsWith('on files in ')) return say('prompt.always.folder', { action, folder: wrapName(rest.slice('on files in '.length)) });
  return say('prompt.always.file', { action, name: wrapName(rest.startsWith('on ') ? rest.slice(3) : rest) });
}

/**
 * The path in the backend's "outside this chat's folders" risk note, else null.
 * The backend sends only that English sentence (`call_risk` has no structured flag), so the
 * phone matches it and words the note from the catalog.
 */
export function outsideFolderPath(note: string): string | null {
  const m = /^([^]+) is outside this chat's folders\. Allowing this also lets GAIA use that file for the rest of the chat\.$/.exec(note);
  return m ? m[1] : null;
}

/** `C:\A\b.txt` and `c:/a/b.txt/` compare equal. Picks card wording only; too loose for an access check. */
function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** The path a gated tool call acts on, if its arguments name one. */
function toolTargetPath(args: Record<string, unknown> | undefined): string | null {
  const value = ['file_path', 'path', 'directory', 'dir_path', 'destination']
    .map((k) => args?.[k])
    .find((v) => typeof v === 'string' && v.trim());
  return typeof value === 'string' ? value : null;
}

/**
 * Whether a path-access request backs the call this chat just allowed — the same
 * path, or a folder holding it. Only then may the prompt read as a follow-up.
 */
export function isPathAccessFollowUp(
  notifications: GaiaNotification[],
  sessionId: string,
  args: unknown,
): boolean {
  const previous = notifications.find((n) => n.type === 'permission_request' && n.sessionId === sessionId);
  if (!previous || previous.response !== 'allow' || previous.tool === PATH_ACCESS_TOOL) return false;
  const acted = toolTargetPath(previous.toolArgs);
  const { path } = (args ?? {}) as { path?: unknown };
  if (!acted || typeof path !== 'string' || !path.trim()) return false;
  const a = normalizePath(acted);
  const p = normalizePath(path);
  if (a === p || a.startsWith(`${p}/`)) return true;
  // A relative argument resolves against a directory the prompt doesn't show.
  const relative = !/^([a-z]:)?\//.test(a) && !a.startsWith('~');
  return relative && p.endsWith(`/${a.replace(/^\.\//, '')}`);
}

export function requiresFreshConsent(tool: string | undefined): boolean {
  return tool === 'share_engineering_context'
    || tool === 'append_engineering_context'
    || tool === 'approve_engineering_code'
    || tool === 'start_gaia_fix'
    || tool === 'open_engineering_app'
    || tool === 'revoke_engineering_context'
    || tool === PATH_ACCESS_TOOL
    || tool === PROJECT_TRUST_TOOL
    || tool === SEND_IMAGE_TOOL;
}

/** The folder a chat-only grant covers, and whether it is for new files or for reading; null for any other scope. */
export function chatOnlyScope(scope: string | undefined): { kind: 'new' | 'reading'; folder: string } | null {
  if (scope?.startsWith(NEW_FILES_SCOPE)) return { kind: 'new', folder: scope.slice(NEW_FILES_SCOPE.length) };
  if (scope?.startsWith(READING_SCOPE)) return { kind: 'reading', folder: scope.slice(READING_SCOPE.length) };
  return null;
}

/**
 * Whether the lasting answer on this prompt ends with the chat: a folder
 * outside it, or a connector's tool, whose next call can do something else
 * entirely (`is_chat_only_scope` in native_tools.py).
 */
export function isChatOnlyGrant(
  n: Pick<
    GaiaNotification,
    "tool" | "alwaysScope" | "mcpServer" | "mcpServerLabel" | "mcpTool"
  >,
): boolean {
  return (
    chatOnlyScope(n.alwaysScope) !== null ||
    n.alwaysScope?.startsWith(SKILL_TOOL_SCOPE) === true ||
    n.alwaysScope?.startsWith(MCP_SCOPE) === true ||
    mcpCall(n) !== null
  );
}

/** The lasting answer a card may offer: none where every call asks afresh or a script is shown for this run, but reading a folder's files is one. */
export function offeredScope(n: Pick<GaiaNotification, 'tool' | 'alwaysScope' | 'toolArgs'>): string | undefined {
  if (shownScript(n.tool, n.toolArgs ?? {})) return undefined;
  if (!requiresFreshConsent(n.tool)) return n.alwaysScope;
  return n.tool === PATH_ACCESS_TOOL && chatOnlyScope(n.alwaysScope)?.kind === 'reading' ? n.alwaysScope : undefined;
}

/**
 * How many earlier prompts in this chat asked the same thing and were allowed:
 * same tool, same "always" scope, same risk. Only counts when "always" is on
 * offer, so the prompt can point at it instead of asking a tenth time.
 */
export function repeatedAllowCount(notifications: GaiaNotification[], prompt: GaiaNotification): number {
  if (!prompt.alwaysScope || !prompt.sessionId || requiresFreshConsent(prompt.tool)) return 0;
  if (prompt.risk === 'destructive') return 0;
  return notifications.filter((n) =>
    n.id !== prompt.id
    && n.type === 'permission_request'
    && n.sessionId === prompt.sessionId
    && n.response === 'allow'
    && n.tool === prompt.tool
    && n.alwaysScope === prompt.alwaysScope
    && n.risk === prompt.risk
  ).length;
}

/**
 * The argument a card leads with, and its text. Empty for a connector, and for a tool GAIA doesn't
 * know that takes more than one: it can't tell which says what the call does, so the card lists them all.
 */
export function summarizeField(n: GaiaNotification): { key: string; text: string } {
  const none = { key: '', text: '' };
  if (mcpCall(n)) return none;
  const args = n.toolArgs ?? {};
  // Native downloads bind approval to both the source and the new local file.
  if (n.tool === 'download_file' && typeof args.url === 'string' && typeof args.path === 'string') {
    return { key: 'path', text: args.url + ' → ' + args.path };
  }
  const any = takesAnyArgs(n);
  const key = (any ? ANY_MAIN_ARGS : mainArgs(n.tool)).find((k) => textArg(args[k]));
  if (!key || (any && Object.keys(args).some((k) => k !== key && args[k] !== undefined && !SHOWN_APART.has(k)))) return none;
  return { key, text: args[key] as string };
}

/**
 * The argument that says what each of GAIA's own tools does: the card's main line. Its first name present is used.
 * A tool left out has every argument listed instead (`dev_server`, whose command only some calls carry).
 */
const MAIN_ARGS: ReadonlyMap<string, readonly string[]> = new Map(
  ([
    [['command'], ['run_shell_command', 'bash_execute', 'wait_for_condition', 'install_cli', 'sign_in_cli']],
    [['file_path', 'path'], [
      'write_file', 'edit_file', 'write_python_file', 'write_markdown_file', 'edit_python_file', 'replace_function',
      'execute_python_file', 'read_file', 'generate_diff', 'get_file_info', 'analyze_data_file', 'index_document',
      'query_specific_file', 'summarize_document', 'dictate_document', 'transcribe_media',
    ]],
    [['path', 'file_path'], [
      PATH_ACCESS_TOOL, 'file_write', 'file_edit', 'file_read', 'run_python', 'git_diff', 'git_log',
      'transcribe_audio', 'tree', 'file_info', 'list_files', 'bookmark', 'send_image_to_cloud',
    ]],
    [['url'], ['open_url', 'web_fetch', 'fetch_page', 'fetch_webpage', 'download_file', 'browser_login', 'browser_wait_for_login']],
    // _site: the site a browser-pane call would show the model (SITE_ARG in tool_grants.py).
    [['url', '_site'], ['browser_open']],
    [['start_url', '_site'], ['browser_browse']],
    [['_site'], [
      'browser_snapshot', 'browser_find', 'browser_back', 'browser_screenshot', 'browser_logs', 'browser_click',
      'browser_type', 'browser_upload', 'browser_press', 'browser_dialog', 'browser_eval', 'browser_batch',
    ]],
    [['query'], [
      'search_web', 'web_search', 'search_documentation', 'query_documents', 'search_email', 'search_code_index',
      'recall', 'search_past_conversations', 'search_tools', 'search_skill_hub',
    ]],
    [['name'], ['install_skill', 'load_skill', 'unload_skill', 'remove_skill', 'capture_skill']],
  ] as Array<[string[], string[]]>).flatMap(([args, tools]) => tools.map((tool) => [tool, args] as const)),
);

/** The browser-pane skill's tools are the browser tools under its own prefix (`pane_tool_name` in tool_grants.py). */
const mainArgs = (tool: string | undefined): readonly string[] =>
  MAIN_ARGS.get((tool ?? '').replace(/^browser-pane\//, '')) ?? [];

const ANY_MAIN_ARGS = ['command', 'file_path', 'path', 'url', '_site', 'query', 'name'];

/** GAIA's own additions with a place of their own on the card. */
const SHOWN_APART: ReadonlySet<string> = new Set(['_risk_note', '_exact_text']);

/** Whether GAIA can't say which arguments a call's tool takes: a connector's, or one with no entry here. */
export function takesAnyArgs(n: Pick<GaiaNotification, 'tool'>): boolean {
  return !mainArgs(n.tool).length && entryOf(PLAIN_TITLES, n.tool) === undefined && n.tool !== PROJECT_TRUST_TOOL;
}

const textArg = (value: unknown): string => (typeof value === 'string' && value.trim() ? value : '');

/** The command a call runs, '' for a tool that takes none. */
export function callCommand(n: Pick<GaiaNotification, 'tool' | 'toolArgs'>): string {
  return takesAnyArgs(n) || mainArgs(n.tool).includes('command') ? textArg(n.toolArgs?.command) : '';
}

/** The code a call hands over, '' for a tool that takes none. */
export function callCode(n: Pick<GaiaNotification, 'tool' | 'toolArgs'>): string {
  return takesAnyArgs(n) || n.tool === 'run_python' ? textArg(n.toolArgs?.code) : '';
}

/** Keys naming who a call reaches: approving it sends to them, so they show before Allow. */
const RECIPIENT_ARG = /^(to|cc|bcc|recipients?|attendees?|invitees?|guests?|participants?|members?|notify_attendees|notify|emails?|email_addresses|addresses|channels?|channel_ids?|users?|user_ids?|chat_ids?|phone_numbers?|numbers?)$/;

/** Every recipient-like argument, whole: lists joined, anything else as JSON. */
export function recipientArgs(args: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(args).flatMap(([key, value]): Array<[string, string]> => {
    const snake = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    if (!RECIPIENT_ARG.test(snake) || value === null || value === undefined || value === '') return [];
    if (Array.isArray(value)) {
      if (!value.length) return [];
      return [[key, value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ')]];
    }
    return [[key, typeof value === 'string' ? value : JSON.stringify(value)]];
  });
}

/** A command keeps its layout, a search query is shown strictly like code, and anything else is a name. */
export function shownField(key: string, text: string): { shown: string; coded: boolean } {
  if (COMMAND_ARG.test(key)) return { shown: visibleCommand(text), coded: unseenCommand(text) };
  if (key === 'query') return { shown: visibleCode(text, true), coded: unseenCode(text) };
  return { shown: visibleStrict(text), coded: unseenStrict(text) };
}

/** Keys that hold a command, read with the command rule wherever they show. */
const COMMAND_ARG = /^(command|cmd|argv)$/;

/**
 * Keys read as a name or a command: `summarize`'s list less `query` (prose), plus any key
 * shaped like a path, folder, file, URL, name, id or move end, so a tool's `output_path`
 * or an MCP server's `destination` gets the name rule without being listed by hand.
 */
const NAME_LIKE_ARG = new RegExp(
  '^(command|cmd|argv|_site|to|from|href)$'
  + '|(^|_)(files?|urls?|uris?|ids?|guids?|uuids?|cwds?|src|dest|source|destination|target|location|branch|repo)$'
  + '|(paths?|dirs?|director(y|ies)|folders?|names?)(_hint)?$',
);

/** Whether a key, snake_case or camelCase (`baseURI`, `HTTPUrl`, `path2`), names a thing rather than holding prose. */
export function nameLikeArg(key: string): boolean {
  const snake = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .replace(/\d+$/, '');
  return NAME_LIKE_ARG.test(snake);
}

/** Nesting past this depth is printed without further indent, so the text stays as long as the payload. */
const ARGS_INDENT_DEPTH = 64;

/**
 * The arguments as `JSON.stringify(args, null, 2)` prints them, with each name-like string,
 * alone or in a list, marked with the main field's rule, so the expanded view reads like the
 * card above it. The rest — code, prose, the approved-exact text — stay as written for the
 * prose pass. Built with a stack, not recursion: no nesting depth can overflow it.
 */
export function argsText(args: Record<string, unknown>): string {
  return jsonText('', args);
}

/** One value as `argsText` prints it under its key. */
function jsonText(name: string, root: unknown): string {
  type Step = { text: string } | { key: string; value: unknown; indent: string; depth: number };
  const out: string[] = [];
  const steps: Step[] = [{ key: name, value: root, indent: '', depth: 0 }];
  while (steps.length) {
    const step = steps.pop()!;
    if ('text' in step) {
      out.push(step.text);
      continue;
    }
    const { key, value, indent, depth } = step;
    if (typeof value === 'string') {
      out.push(JSON.stringify(nameLikeArg(key) ? shownField(key, value).shown : value));
      continue;
    }
    if (value === null || typeof value !== 'object') {
      out.push(JSON.stringify(value) ?? 'null');
      continue;
    }
    const list = Array.isArray(value);
    // A list's items keep its key's rule; an object's values take their own keys'.
    const items: Array<[string, unknown]> = list
      ? (value as unknown[]).map((item) => [key, item])
      : Object.entries(value).filter(([, v]) => v !== undefined && typeof v !== 'function');
    if (!items.length) {
      out.push(list ? '[]' : '{}');
      continue;
    }
    const inner = depth < ARGS_INDENT_DEPTH ? `${indent}  ` : indent;
    const next: Step[] = [{ text: list ? '[' : '{' }];
    items.forEach(([k, v], i) => {
      next.push({ text: `${i ? ',' : ''}\n${inner}${list ? '' : `${JSON.stringify(k)}: `}` });
      next.push({ key: k, value: v, indent: inner, depth: depth + 1 });
    });
    next.push({ text: `\n${indent}${list ? ']' : '}'}` });
    for (let i = next.length - 1; i >= 0; i--) steps.push(next[i]);
  }
  return out.join('');
}

/** The keys GAIA adds to a prompt's arguments for its own use: PROMPT_ONLY_ARGS in agents/base/tool_grants.py, held to it by the phone app's test. */
export const PROMPT_ONLY_ARGS: ReadonlySet<string> = new Set([
  '_risk_note',
  '_scratch_dir',
  '_exact_text',
  '_image_reader',
  '_resolved_file_path',
  '_needs_person',
  '_new_files',
  '_rerun_question',
  '_script',
  '_site',
  '_grant',
  '_shown',
]);

/**
 * What the PC says it added to a call: the keys, where the file really goes when that isn't the path given, and the site.
 * The same key without the PC's word may be the model's, so it is listed like any argument.
 */
export function addedByGaia(n: Pick<GaiaNotification, 'toolArgs' | 'addedArgs'>): { keys: ReadonlySet<string>; realPath: string; site: string } {
  const args = n.toolArgs ?? {};
  const keys = new Set(n.addedArgs?.filter((key) => PROMPT_ONLY_ARGS.has(key)));
  const text = (key: string) => (keys.has(key) ? textArg(args[key]) : '');
  const realPath = text('_resolved_file_path');
  return { keys, realPath: realPath === args.file_path ? '' : realPath, site: text('_site') };
}

/** The arguments a card shows nowhere else, given the keys it does, so none is left behind Details. */
export function unshownArgs(n: Pick<GaiaNotification, 'tool' | 'toolArgs'>, shown: ReadonlySet<string>): Record<string, unknown> | null {
  // One of GAIA's own tools reads null as not given; to any other tool it may mean something.
  const nulls = takesAnyArgs(n);
  const left = Object.entries(n.toolArgs ?? {}).filter(([key, value]) => !shown.has(key) && value !== undefined && (value !== null || nulls));
  return left.length ? Object.fromEntries(left) : null;
}

/** One listed argument. `coded`: something in it that doesn't show is shown as a code. */
export interface ArgRow { key: string; text: string; coded: boolean }

const PLAIN_KEY = /^[\w.$-]+$/;
const SHOWN_CODE = /\[U\+[0-9A-F]{4,6}\]/;

/** Each argument as a card lists it: text keeps its line breaks, anything else is JSON. */
export function argRows(args: Record<string, unknown>): ArgRow[] {
  return listRows(args).map((row) => {
    const [key, text] = [visibleBlankRuns(row.key), visibleBlankRuns(row.text)];
    return { key, text, coded: row.coded || key !== row.key || text !== row.text };
  });
}

function listRows(args: Record<string, unknown>): ArgRow[] {
  return Object.entries(args).map(([key, value]) => {
    // A name the caller made up can hold anything, a line break included.
    const name = PLAIN_KEY.test(key) ? key : visibleStrict(JSON.stringify(key));
    const oddName = !PLAIN_KEY.test(key) && SHOWN_CODE.test(name);
    if (typeof value !== 'string' || !value.trim()) {
      const json = jsonText(key, value);
      return { key: name, text: visibleCode(json, true), coded: oddName || unseenCode(json) || SHOWN_CODE.test(json) };
    }
    return nameLikeArg(key)
      ? { key: name, text: visibleCommand(value), coded: oddName || unseenCommand(value) }
      : { key: name, text: visibleCode(value, true), coded: oddName || unseenCode(value) };
  });
}

/** The rows as plain text. A value of several lines is barred on every one, so none of them reads as the next argument. */
export function argLines(rows: ReadonlyArray<Pick<ArgRow, 'key' | 'text'>>): string {
  return rows
    .map(({ key, text }) => (text.includes('\n') ? `${key}:\n${text.split('\n').map((line) => `\u2502 ${line}`).join('\n')}` : `${key}: ${text}`))
    .join('\n');
}

/** Tools that run code GAIA hands over whole (`CODE_SUMMARY_TOOLS` in sse_translation.py). */
export const CODE_TOOLS = new Set(['run_python', 'execute_python_file']);

/** Tools whose prompt carries the file they run: `SCRIPT_TOOL` in script_preview.py, and gaiacpp's commands that run a Python file. */
const SCRIPT_TOOLS = new Set(['execute_python_file', 'run_shell_command', 'bash_execute', 'wait_for_condition']);

/** Why a script is not on its card (`unreadable` in script_preview.py), as message keys. */
export const SCRIPT_UNREADABLE = {
  missing: 'prompt.scriptUnreadable.missing',
  not_text: 'prompt.scriptUnreadable.not_text',
  too_large: 'prompt.scriptUnreadable.too_large',
  unreadable: 'prompt.scriptUnreadable.unreadable',
  unsure: 'prompt.scriptUnsure',
  environment: 'prompt.commandUnchecked',
} as const;

/** A shell variable's name short enough for a card, as in `script_refusal` in call_risk.py. */
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * The script a file-running call runs, as GAIA read it when it built the prompt
 * (`SCRIPT_ARG` in call_risk.py): its text and the lines past the cap, or why there is none.
 */
export function shownScript(tool: string | undefined, args: Record<string, unknown>): {
  text: string | null;
  hiddenLines: number;
  unreadable: keyof typeof SCRIPT_UNREADABLE | null;
  /** Python may load code beside the script that GAIA can't check. */
  unchecked?: boolean;
  /** The variable an earlier command changed, when that is why the file is in doubt. */
  variable?: string;
} | null {
  const script = args._script;
  if (!SCRIPT_TOOLS.has(tool ?? '') || script === undefined) return null;
  // Anything but the shapes the PC sends is a script that can't be shown, so it is never allowed.
  if (typeof script !== 'object' || script === null) return { text: null, hiddenLines: 0, unreadable: 'unreadable' };
  const { text, hidden_lines: hidden, unreadable, unsure, unsure_reason: why, unsure_variable: changed } = script as Record<string, unknown>;
  const unchecked = isMarked(unsure) && why === 'environment';
  // The PC couldn't pin the command to one file, so there is nothing to read. Any other reason counts as this one.
  if (isMarked(unsure) && !unchecked) {
    const variable = why === 'file' && typeof changed === 'string' && VARIABLE_NAME.test(changed) ? { variable: changed } : {};
    return { text: null, hiddenLines: 0, unreadable: 'unsure', ...variable };
  }
  if (typeof text === 'string' && unreadable === undefined && Number.isInteger(hidden) && (hidden as number) >= 0) {
    return { text, hiddenLines: hidden as number, unreadable: null, ...(unchecked ? { unchecked } : {}) };
  }
  if (unchecked) return { text: null, hiddenLines: 0, unreadable: 'environment', unchecked };
  const reason = typeof unreadable === 'string' && Object.prototype.hasOwnProperty.call(SCRIPT_UNREADABLE, unreadable)
    ? unreadable as keyof typeof SCRIPT_UNREADABLE
    : 'unreadable';
  return { text: null, hiddenLines: 0, unreadable: reason };
}

/** Whether a card shows all of the script it asks about: none of it cut, missing or in doubt. */
export const showsWholeScript = (script: ReturnType<typeof shownScript>): boolean =>
  !!script?.text?.trim() && !script.hiddenLines && !script.unreadable;

/**
 * A connector's tool call: the server it reaches and the tool's own name, as
 * the backend sent them. Null for anything that is not an MCP tool.
 */
export function mcpCall(
  n: Pick<
    GaiaNotification,
    "tool" | "mcpServer" | "mcpServerLabel" | "mcpTool"
  >,
): { server: string; tool: string } | null {
  if (!n.tool?.startsWith("mcp_")) return null;
  const rest = n.tool.slice("mcp_".length);
  const tool = (n.mcpTool ?? "").trim();
  const raw = (n.mcpServer ?? "").trim();
  const server =
    (n.mcpServerLabel ?? "").trim() ||
    raw ||
    (tool && rest.endsWith(`_${tool}`)
      ? rest.slice(0, -tool.length - 1)
      : rest) ||
    n.tool;
  return {
    server,
    // A prompt saved before the identity travelled: read the tool off the tail.
    tool:
      tool ||
      (raw && rest.startsWith(`${raw}_`) ? rest.slice(raw.length + 1) : ""),
  };
}

/** The name to show for a tool with no title of its own that isn't a connector's either, or null. */
export function unlistedToolName(n: GaiaNotification): string | null {
  if (!n.tool || n.tool === PATH_ACCESS_TOOL || n.tool === PROJECT_TRUST_TOOL || entryOf(PLAIN_TITLES, n.tool)) return null;
  return mcpCall(n) || askedFiles(n) ? null : n.toolLabel || n.tool;
}

/** A connector grant's name on an Always button: the tool, with "from {server}" only when the backend says a second server offers a tool of that name (its scope reads `tool from server`). Null for a call that isn't a connector's. */
export function mcpAlwaysLabel(
  n: Pick<GaiaNotification, "tool" | "alwaysScope" | "mcpServer" | "mcpServerLabel" | "mcpTool">,
  max = BUTTON_NAME_CHARS,
  t: Translate = tEn,
  mark: (name: string) => string = (name) => name,
): string | null {
  const call = mcpCall(n);
  if (!call) return null;
  if (!call.tool) return mark(capName(call.server, max));
  const tool = mark(capName(call.tool, max));
  if (!n.alwaysScope?.startsWith(`${call.tool} from `)) return tool;
  return t.bare("prompt.mcp.alwaysFrom", { tool, server: mark(capName(call.server, max)) });
}

/** An MCP tool's name for a sentence: `tide_height` -> "tide height". */
function mcpToolWords(tool: string): string {
  return tool.replace(/[_-]+/g, " ").trim();
}

/** A connector call's relayed summary without the tool's name before its arguments (`tide height · harbour: Whitby` -> `harbour: Whitby`). */
export function mcpSummaryArgs(n: GaiaNotification): string {
  const summary = n.summary ?? "";
  const call = mcpCall(n);
  if (!call?.tool) return summary;
  for (const name of [mcpToolWords(call.tool), call.tool, n.toolLabel ?? ""]) {
    if (name && summary.toLowerCase().startsWith(`${name.toLowerCase()} · `)) return summary.slice(name.length + 3);
  }
  return summary;
}

/** Whether a connector call's relayed summary says anything beyond its tool's name: then it is the call's arguments. */
export function summaryIsArgs(n: GaiaNotification): boolean {
  const call = mcpCall(n);
  return !!call && ![call.tool, n.toolLabel ?? ""].some((name) => mcpToolWords(name).toLowerCase() === mcpToolWords(mcpSummaryArgs(n)).toLowerCase());
}

/** Nesting past this depth prints as an ellipsis, the cap `argsText` uses too. */
const MAX_ARG_DEPTH = 64;

/**
 * *value* as one line of JSON, built with a stack and a depth cap, never recursion:
 * an argument nested deeply enough to overflow `JSON.stringify` still renders.
 */
function inlineArg(value: unknown): string {
  type Step = { text: string } | { value: unknown; depth: number };
  const out: string[] = [];
  const steps: Step[] = [{ value, depth: 0 }];
  while (steps.length) {
    const step = steps.pop()!;
    if ('text' in step) {
      out.push(step.text);
      continue;
    }
    const { value: v, depth } = step;
    if (v === null || typeof v !== 'object') {
      out.push(JSON.stringify(v) ?? String(v));
      continue;
    }
    if (depth >= MAX_ARG_DEPTH) {
      out.push(Array.isArray(v) ? '[…]' : '{…}');
      continue;
    }
    const list = Array.isArray(v);
    const entries: Array<[string, unknown]> = list
      ? (v as unknown[]).map((item, i) => [String(i), item])
      : Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined && typeof x !== 'function');
    // Reading order, then pushed last-to-first below so the stack pops it in
    // that same order: open, each key and value, close.
    const next: Step[] = [{ text: list ? '[' : '{' }];
    entries.forEach(([k, x], i) => {
      next.push({ text: `${i ? ',' : ''}${list ? '' : `${JSON.stringify(k)}:`}` });
      next.push({ value: x, depth: depth + 1 });
    });
    next.push({ text: list ? ']' : '}' });
    for (let i = next.length - 1; i >= 0; i--) steps.push(next[i]);
  }
  return out.join('');
}

/** A connector call's arguments as entries. GAIA's own risk note rides along in the args for the relay to speak; it is not sent to the server, so it is never an entry. */
function mcpArgEntries(args: Record<string, unknown>): Array<{ key: string; value: unknown }> {
  return Object.entries(args)
    .filter(([key, value]) => value !== undefined && key !== '_risk_note')
    .map(([key, value]) => ({ key, value }));
}

/** A connector call's arguments on one line, e.g. `harbour: Whitby`. */
function mcpArgsLine(args: Record<string, unknown>): string {
  return mcpArgEntries(args)
    .map(({ key, value }) => `${key}: ${typeof value === 'string' ? value : inlineArg(value)}`)
    .join(' · ');
}

/** A connector call split for the card to mark up: its tool in words, and each argument the server gets. */
export function mcpCallParts(n: GaiaNotification): { head: string; args: Array<{ key: string; value: unknown }> } {
  const call = mcpCall(n);
  return {
    head: call?.tool ? mcpToolWords(call.tool) : '',
    args: mcpArgEntries(n.toolArgs ?? {}),
  };
}

/** A connector call in one line: its tool, then the arguments sent, e.g. `tide height · harbour: Whitby`. */
export function mcpCallLine(n: GaiaNotification): string {
  const call = mcpCall(n);
  return [
    call?.tool ? mcpToolWords(call.tool) : '',
    mcpArgsLine(n.toolArgs ?? {}),
  ].filter(Boolean).join(' · ');
}

/** Tools whose relayed summary is a command and its risk note (`COMMAND_SUMMARY_TOOLS` in sse_translation.py). */
export const COMMAND_SUMMARY_TOOLS = new Set(['run_shell_command', 'wait_for_condition']);

/** Tools whose relayed summary is the exact text being approved (`EXACT_TEXT_ARG` in call_risk.py). The flagship runs them from its send-email skill, so they also arrive namespaced. */
const EXACT_MAIL_TOOLS = ['send_now', 'send_draft', 'reply_to_message', 'forward_message', 'discard_draft', 'update_draft'];
/** Its summary is the whole change to a skill: the text an Allow applies. */
export const SKILL_REVIEW_TOOL = 'review_skill_suggestion';
export const EXACT_SUMMARY_TOOLS = new Set([...EXACT_MAIL_TOOLS, ...EXACT_MAIL_TOOLS.map((tool) => `send-email/${tool}`)]);

// The header lines `render_preview` in outgoing.py writes, longest label first so the regex picks it.
export const MAIL_FIELDS: ReadonlyArray<[string, MessageKey]> = [
  ['Attachments left out, not sent', 'permission.mail.leftOut'], // english: matched against the backend's header line
  ['Attachments', 'permission.mail.attachments'],
  ['Subject', 'permission.mail.subject'],
  ['Format', 'permission.mail.format'],
  ['From', 'permission.mail.from'],
  ['Bcc', 'permission.mail.bcc'],
  ['Cc', 'permission.mail.cc'],
  ['To', 'permission.mail.to'],
];
const MAIL_FIELD = new RegExp(`^(${MAIL_FIELDS.map(([label]) => label).join('|')}): (.*)$`);
export const MAIL_ADDRESS_FIELDS: ReadonlySet<string> = new Set(['From', 'To', 'Cc', 'Bcc']);

export interface MailHeader {
  /** Text above the header, such as a note about hidden characters. */
  before: string;
  fields: Array<[label: string, value: string]>;
  body: string;
}

/** A To or Cc with nobody in it, which the card says in words. A character that doesn't show is not nobody. */
export const mailFieldEmpty = (label: string, value: string): boolean => (label === 'To' || label === 'Cc') && /^[ \t]*$/.test(value);

/** Whether a send reaches people by Bcc alone, the unusual case. */
export function mailBccOnly(header: MailHeader): boolean {
  const people = (label: string) => header.fields.some(([l, value]) => l === label && !/^[ \t]*$/.test(value));
  return people('Bcc') && !people('To') && !people('Cc');
}

/**
 * An email being approved, split into its header lines and its body so the
 * labels can be translated. Every value stays exactly as it will be sent.
 * `null` when the text is not a header GAIA wrote, which then shows whole.
 */
export function splitMailHeader(text: string): MailHeader | null {
  const lines = text.split('\n');
  const opens = (line: string | undefined) => !!line && /^(From|To): /.test(line);
  // Notes come first, each its own paragraph; the header is the first paragraph that opens like one.
  let start = 0;
  while (!opens(lines[start])) {
    const gap = lines.indexOf('', start);
    if (gap < 0) return null;
    start = gap + 1;
  }
  const fields: MailHeader['fields'] = [];
  let at = start;
  for (; at < lines.length && lines[at] !== ''; at++) {
    const match = MAIL_FIELD.exec(lines[at]);
    if (!match) return null;
    fields.push([match[1], match[2]]);
  }
  if (!fields.some(([label]) => label === 'To')) return null;
  return { before: lines.slice(0, Math.max(0, start - 1)).join('\n'), fields, body: lines.slice(at + 1).join('\n') };
}

/**
 * A relayed command prompt with no args: `command[\n…]\nin <folder>[\n(extras)][\n<risk note>]`
 * (`render_command_summary` in sse_translation.py). The command keeps its own lines, and every
 * line that is not one of the others in its own place.
 */
export function splitCommandSummary(summary: string): { command: string; folder: string; extras: string; note: string } | null {
  const lines = summary.split('\n');
  if (lines.length < 2) return null;
  const last = lines[lines.length - 1];
  const note = isGaiaNote(last) ? last : '';
  const body = note ? lines.slice(0, -1) : lines;
  const folderAt = (at: number) => at > 0 && body[at].startsWith('in ');
  const end = body.length - 1;
  const listed = /^\(.*\)$/.test(body[end]) && folderAt(end - 1);
  const at = listed ? end - 1 : end;
  if (!folderAt(at)) return { command: body.join('\n'), folder: '', extras: '', note };
  return {
    command: body.slice(0, at).join('\n'),
    folder: body[at].slice(3).trim(),
    extras: listed ? body[end].trim() : '',
    note,
  };
}

/** Longest command a button shows whole; a longer one keeps both ends around a visible "…". */
export const SCOPE_COMMAND_CHARS = 64;

export function shortCommand(cmd: string): string {
  if (cmd.length <= SCOPE_COMMAND_CHARS) return cmd;
  return `${cmd.slice(0, SCOPE_COMMAND_CHARS - 20)} … ${cmd.slice(-16)}`;
}

/**
 * "running this exact command", for a grant of exactly the multi-line command the card shows, which
 * one button can't show readably. Null when the grant is anything else, so the words never cover more.
 */
export function exactCommandRef(n: GaiaNotification): MessageRef | null {
  if (!n.alwaysScope?.startsWith(BASH_EXACT_SCOPE)) return null;
  const granted = n.alwaysScope.slice(BASH_EXACT_SCOPE.length).trim();
  const arg = n.toolArgs?.command;
  const shown = typeof arg === 'string' ? arg : splitCommandSummary(n.summary ?? '')?.command ?? '';
  if (!granted || granted !== shown.trim()) return null;
  return /[\r\n]/.test(granted) ? ref('prompt.always.exactCommand') : null;
}

/** A grant's folder by its name alone, for a button; the full path stays in its tooltip. */
export function shortPath(path: string): string {
  if (!/^(?:[A-Za-z]:)?[\\/]/.test(path)) return path;
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function shortScope(scope: string): string {
  // A command (gaiacpp quotes it in backticks) is never shortened by its paths: `cp /a/x /b/y`
  // would read `cp y`, and `mkdir /a && rm -rf /b` would read `mkdir b`. It is shown as written,
  // or cut where the cut shows.
  if (scope.includes('`')) return shortCommand(scope);
  // A translated scope wraps its path in direction isolates (U+2068 ... U+2069).
  return scope.replace(/(\s\u2068?)((?:[A-Za-z]:)?[\\/][^\u2069]*)(\u2069?)$/, (_, lead: string, path: string, close: string) => {
    const name = path.split(/[\\/]/).filter(Boolean).pop();
    return `${lead}${name ?? path}${close}`;
  });
}

/** Lines of code a prompt shows before "Show all". */
export const PROMPT_CODE_PREVIEW_LINES = 12;

/** `45` -> "45s", `600` -> "10:00". */
export function formatCountdown(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

