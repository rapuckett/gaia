// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { keepTogether, stripIsolates, type MessageKey } from '@webui/i18n/registry';

import { translator } from '@/i18n/useT';

import { changeText } from './changeText';

const t = translator('en');
const text = (kind: string, params: Record<string, string | number | boolean> = {}) => stripIsolates(changeText({ id: 'x', kind, params, at: '2026-11-18T00:00:00Z' }, t).title).replace(/ /g, ' ');

describe('changeText', () => {
    it.each([
        ['connectorGrant', { agent: 'GAIA', connector: 'Gmail' }, 'Let GAIA use Gmail'],
        ['connectorGrant', { agent: 'GAIA', connector: 'Gmail', granted: false }, 'Stopped GAIA from using Gmail'],
        ['connectorActivation', { agent: 'GAIA', connector: 'Gmail', active: true }, 'Turned on Gmail for GAIA'],
        ['connectorActivation', { agent: 'GAIA', connector: 'Gmail', active: false }, 'Turned off Gmail for GAIA'],
        ['connectorEnable', { connector: 'GitHub' }, 'Turned on GitHub'],
        ['connectorDisable', { connector: 'GitHub' }, 'Turned off GitHub'],
        ['discordControl', { action: 'start' }, 'Started the Discord bot'],
        ['discordControl', { action: 'forgetAlways' }, "Cleared the Discord bot's always-allow approvals"],
        ['discordControl', { action: 'connect' }, 'Connected the Discord bot'],
        ['discordControl', { action: 'pair' }, 'Started pairing a different Discord account'],
        ['discordControl', { action: 'disconnect' }, 'Disconnected the Discord bot'],
        ['memoryCommit', { source: 'discovery', count: 1 }, 'Saved 1 item from scanning your PC to memory'],
        ['memoryCommit', { source: 'discovery', count: 12 }, 'Saved 12 items from scanning your PC to memory'],
        ['memoryCommit', { source: 'inference', count: 1 }, 'Saved 1 insight about you to memory'],
        ['memoryCommit', { source: 'inference', count: 3 }, 'Saved 3 insights about you to memory'],
        ['serverTarget', { mode: 'gaia' }, 'Switched GAIA back to its own model server'],
        ['serverTarget', {}, 'Pointed GAIA at a different model server'],
        ['deviceRemoved', { device: 'Pixel 9' }, 'Removed the paired device Pixel 9'],
        ['deviceRemoved', {}, 'Removed a paired device'],
        ['pairingClosed', {}, 'Closed pairing to new devices'],
        ['gpuMemoryChanged', { action: 'gpuMemoryApply' }, 'Changed the GPU memory'],
        ['gpuMemoryChanged', { action: 'gpuMemoryRevert' }, 'Undid the GPU memory change'],
        ['npuMemlockFixed', { action: 'npuMemlockFix' }, 'Raised the NPU locked-memory limit'],
        ['profileScanOn', {}, 'Turned on System discovery'],
        ['profileScanOff', {}, 'Turned off System discovery'],
        ['permissionsDefault', { mode: 'ask' }, 'New chats now ask before acting'],
        ['permissionsDefault', { mode: 'full_access' }, 'New chats now start with full access'],
        ['permissionsDefault', {}, 'Changed the permission new chats start with'],
        ['localOnlyOn', {}, 'Turned on Local only'],
        ['agentInstalled', {}, 'Installed the GAIA agent'],
        ['folderAdded', { folder: 'taxes' }, 'Gave a chat the folder taxes'],
        ['folderRemoved', { folder: 'taxes' }, 'Took the folder taxes from a chat'],
        ['agentProgramDownloaded', { program: 'gaiacpp' }, 'Downloaded the agent program gaiacpp'],
        ['agentProgramSwitched', { program: 'gaiacpp' }, 'Switched the agent program to gaiacpp'],
        ['skillRemoved', { name: 'notes' }, 'Removed the skill notes'],
        ['usageCleared', {}, 'Cleared the usage history'],
        ['chatRetentionChanged', { days: 30, previous_days: 0 }, 'Set GAIA to delete chats older than 30 days'],
        ['chatRetentionChanged', { days: 0, previous_days: 30 }, 'Turned off deleting old chats'],
        ['memoryPruned', { days: 30, removed: 6 }, 'Deleted 6 memory items older than 30 days'],
        ['memoryPruned', { days: 90, removed: 1 }, 'Deleted 1 memory item older than 90 days'],
        ['featuresChanged', {}, 'Changed which features run'],
        ['goalRetried', {}, 'Retried a goal'],
        ['runModeEdited', {}, 'Changed the run mode settings'],
        ['runModeChanged', { mode: 'cloud', model: 'GLM 5.3 Flash' }, 'Switched chats to Cloud, on GLM 5.3 Flash'],
        ['runModeChanged', { mode: 'local', model: 'Qwen3 4B' }, 'Switched chats to Local, on Qwen3 4B'],
        ['chatPermissionsAuto', {}, 'Set a chat to auto'],
        ['savedGrantAdded', { action: 'git push' }, 'Always allowed git push in every chat'],
        ['providerAdded', { provider: 'Venice', provider_id: 'venice' }, 'Added the provider Venice'],
        ['providerRemoved', { provider: 'Venice', provider_id: 'venice' }, 'Removed the provider Venice'],
        ['modelsFolderSet', { folder: 'hub' }, 'Used the models in the folder hub'],
        ['modelsFolderReset', {}, 'Went back to the default models folder'],
        ['documentSaved', { name: 'notes.md', session: 's1' }, 'Edited the document notes.md'],
        ['savedGrantsRemoved', { all: true }, 'Removed everything allowed in every chat'],
        ['savedGrantsRemoved', { count: 1 }, 'Removed 1 action allowed in every chat'],
        ['savedGrantsRemoved', { count: 4 }, 'Removed 4 actions allowed in every chat'],
        ['experimentalBackendsOn', {}, 'Turned on Experimental backends'],
        ['llamacppBackendChanged', { backend: 'vulkan' }, 'Set the llama.cpp backend to vulkan'],
        ['modelDownloaded', { model: 'Qwen3.5-4B-GGUF' }, 'Started downloading the model Qwen3.5-4B-GGUF'],
        ['contextCapSet', { size: 32768 }, "Capped every model's context at 32768 tokens"],
        ['contextSizeAutomatic', { model: 'Gemma 4 E4B' }, 'Set the context size for Gemma 4 E4B back to automatic'],
        ['thinkingLevelSet', { model: 'Qwen4', level: 'high' }, 'Set thinking for Qwen4 to high'],
        ['historyCompactionOff', {}, 'Turned off summarizing long chats'],
    ])('%s %j reads "%s"', (kind, params, expected) => {
        expect(text(kind, params)).toBe(expected);
    });

    it('reads an unknown permission mode as the generic row and warns once', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(text('permissionsDefault', { mode: 'yolo' })).toBe('Changed the permission new chats start with');
        expect(text('permissionsDefault', { mode: 'yolo' })).toBe('Changed the permission new chats start with');
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    it('reads a variant it cannot word as a generic change', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(text('discordControl', { action: 'nope' })).toBe('Changed a setting');
        warn.mockRestore();
    });

    it('reads a kind it has no label for as a generic change', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(text('someFutureKind')).toBe('Changed a setting');
        warn.mockRestore();
    });
});

describe('changeText, undone from this device', () => {
    const forms = [
        [0, 'zero', 'other'],
        [1, 'one', 'one'],
        [2, 'two', 'other'],
        [3, 'few', 'other'],
        [11, 'many', 'other'],
        [100, 'other', 'other'],
    ] as const;
    const cases = (['turnUndone', 'chatUndone'] as const).flatMap((kind) =>
        forms.flatMap(([files, arabic, english]) => [
            { kind, files, code: 'en', form: english, arabic },
            { kind, files, code: 'ar', form: arabic, arabic },
        ]),
    );

    it.each(cases)('$kind of $files files reads in $code', ({ kind, files, code, arabic }) => {
        const to = translator(code);
        const english = forms.find((f) => f[0] === files)![2];
        const expected = to.compose((say, half) => say(`settings.devices.change.${kind}.${half === 'ar' ? arabic : english}` as MessageKey, { n: keepTogether(String(files)) }));
        expect(changeText({ id: 'x', kind, params: { files, session: 's1' }, at: '2026-11-18T00:00:00Z' }, to).title).toBe(expected);
    });

    it('reads a change without its file count as a generic change', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(text('turnUndone', { session: 's1' })).toBe('Changed a setting');
        warn.mockRestore();
    });
});
