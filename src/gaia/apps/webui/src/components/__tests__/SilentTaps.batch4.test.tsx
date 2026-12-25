// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Silent taps, batch 4: document pills, schedules, skill chips, voice settings and the GPU panel's wait lines. */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import * as scheduleApi from '../../services/scheduleApi';
import * as voiceApi from '../../services/voiceApi';
import * as speechApi from '../../services/speechApi';
import { useChatStore } from '../../stores/chatStore';
import { useScheduleStore } from '../../stores/scheduleStore';
import { ScheduleManager } from '../ScheduleManager';
import { SessionDocsBar } from '../SessionDocsBar';
import { AddSkillsFromLink } from '../settings/AddSkillsFromLink';
import { VoiceSettings } from '../settings/VoiceSettings';
import { VoiceQuickSettings } from '../voice/VoiceQuickSettings';
import { GpuMemoryPanel } from '../setup/GpuMemoryPanel';
import { gpuStatus } from '../setup/__tests__/fixtures';
import type { Document, Schedule } from '../../types';

vi.mock('../../services/api', async (importOriginal) => {
    const real = await importOriginal<typeof api>();
    return { ...real, detachDocument: vi.fn(), listFeaturedSkillLibraries: vi.fn(), previewSkillLink: vi.fn(), dismissGpuMemoryPending: vi.fn(), recordGpuMemoryPending: vi.fn(), getGpuMemory: vi.fn() };
});
vi.mock('../../services/scheduleApi');
vi.mock('../../services/voiceApi');
vi.mock('../../services/speechApi');
vi.mock('../settings/ReadAloudSettings', () => ({ ReadAloudSettings: () => null }));

const mocked = vi.mocked(api);

beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ locale: 'en' });
});

const never = () => new Promise<never>(() => {});

describe('the x on a document pill', () => {
    const doc: Document = {
        id: 'd1', filename: 'notes.txt', filepath: '/docs/notes.txt', file_size: 10, chunk_count: 1,
        indexed_at: '2026-11-12T10:00:00Z', last_accessed_at: null, sessions_using: 1, indexing_status: 'complete',
    };
    const session = { id: 's1', title: 'Chat', created_at: '', updated_at: '', model: '', system_prompt: null, message_count: 0, document_ids: ['d1'] };

    beforeEach(() => useChatStore.setState({ sessions: [session as never], documents: [doc] }));

    it('dims the pill, shows busy and sends one detach however often it is clicked', async () => {
        mocked.detachDocument.mockReturnValue(never());
        render(<SessionDocsBar sessionId="s1" onDetachFailed={vi.fn()} />);
        const x = screen.getByRole('button', { name: 'Remove notes.txt from this chat' });
        fireEvent.click(x);
        fireEvent.click(x);
        await waitFor(() => expect(x).toHaveAttribute('aria-busy', 'true'));
        expect(x.closest('.doc-pill')).toHaveClass('doc-pill-detaching');
        expect(mocked.detachDocument).toHaveBeenCalledTimes(1);
    });

    it('returns to full and reports the error when the detach fails', async () => {
        mocked.detachDocument.mockRejectedValue(new Error('locked'));
        const failed = vi.fn();
        render(<SessionDocsBar sessionId="s1" onDetachFailed={failed} />);
        const x = screen.getByRole('button', { name: 'Remove notes.txt from this chat' });
        fireEvent.click(x);
        await waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
        expect(x).not.toHaveAttribute('aria-busy');
        expect(x.closest('.doc-pill')).not.toHaveClass('doc-pill-detaching');
    });

    it('fades out on success, then leaves the chat', async () => {
        mocked.detachDocument.mockResolvedValue(undefined as never);
        render(<SessionDocsBar sessionId="s1" onDetachFailed={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt from this chat' }));
        await waitFor(() => expect(useChatStore.getState().sessions[0].document_ids).toEqual([]), { timeout: 2000 });
    });
});

describe('schedule cards', () => {
    const base: Schedule = {
        id: 's1', name: 'news', interval_seconds: 3600, description: 'Every hour',
        description_parts: { kind: 'every', count: 1, unit: 'hour', days: null, time: null, start_hour: null, end_hour: null },
        prompt: 'summarise the news', status: 'active', created_at: null, last_run_at: null, next_run_at: null,
        last_result: null, run_count: 0, error_count: 0, session_id: null, schedule_config: null, last_error: null,
    };
    beforeEach(() => {
        useChatStore.setState({ showSchedules: true });
        useScheduleStore.setState({ schedules: [base], loading: false, error: null, actionError: null, loadSchedules: vi.fn(async () => {}), loadAutomations: vi.fn(async () => {}) });
    });

    it('Run now shows busy, ignores a second click, and hands over to Running', async () => {
        let release!: (s: Schedule) => void;
        vi.mocked(scheduleApi.runScheduleNow).mockReturnValue(new Promise((r) => { release = r; }));
        render(<ScheduleManager />);
        const run = screen.getByRole('button', { name: /Run now/ });
        fireEvent.click(run);
        fireEvent.click(run);
        expect(run).toHaveAttribute('aria-busy', 'true');
        expect(scheduleApi.runScheduleNow).toHaveBeenCalledTimes(1);
        await act(async () => { release({ ...base, running: true }); });
        expect(screen.getByRole('button', { name: /Running…/ })).toBeDisabled();
    });

    it('Pause flips the pill and the button at once, and puts both back when the server refuses', async () => {
        let refuse!: (e: Error) => void;
        vi.mocked(scheduleApi.updateSchedule).mockReturnValue(new Promise((_, r) => { refuse = r; }));
        render(<ScheduleManager />);
        fireEvent.click(screen.getByRole('button', { name: /Pause/ }));
        expect(screen.getByRole('button', { name: /Resume/ })).toBeInTheDocument();
        expect(document.querySelector('.schedule-card-status')).toHaveClass('paused');
        await act(async () => { refuse(new Error('no')); });
        expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument();
        expect(document.querySelector('.schedule-card-status')).toHaveClass('active');
        expect(useScheduleStore.getState().actionError).not.toBeNull();
    });
});

describe('a featured skill chip', () => {
    it('shows busy on the chip tapped while the link is read, with its label unchanged', async () => {
        mocked.listFeaturedSkillLibraries.mockResolvedValue({ libraries: [{ id: 'pstack', name: 'pstack', url: 'https://github.com/x/pstack', description: 'Workflows' }] });
        mocked.previewSkillLink.mockReturnValue(never());
        render(<AddSkillsFromLink onAdded={vi.fn()} />);
        const chip = await screen.findByRole('button', { name: /pstack/ });
        const name = chip.getAttribute('aria-label');
        fireEvent.click(chip);
        await waitFor(() => expect(chip).toHaveAttribute('aria-busy', 'true'));
        expect(chip.getAttribute('aria-label')).toBe(name);
        expect(chip).toHaveTextContent('Get pstack');
    });
});

describe('voice settings downloads', () => {
    const settings = { language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 1000, status_updates: true, captions: true, wake_word: false, volume: 80, chime: true } as never;

    it('a second Download is queued, then starts when the first finishes', async () => {
        vi.mocked(voiceApi.getVoiceSettings).mockResolvedValue(settings);
        vi.mocked(voiceApi.getVoiceStatus).mockResolvedValue({ models: [
            { id: 'Whisper-Base', purpose: 'asr', downloaded: false, size_gb: 0.1 },
            { id: 'kokoro-v1', purpose: 'tts', downloaded: false, size_gb: 0.3 },
        ] } as never);
        let first!: () => void;
        vi.mocked(voiceApi.downloadVoiceModel).mockImplementation((id: string) => (id === 'Whisper-Base' ? new Promise<never>((r) => { first = r as () => void; }) : Promise.resolve(undefined as never)));
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: vi.fn().mockResolvedValue([]) } });
        render(<VoiceSettings />);
        const buttons = await screen.findAllByRole('button', { name: /Download/ });
        fireEvent.click(buttons[0]);
        fireEvent.click(await screen.findByRole('button', { name: /Download.*GB/ }));
        expect(await screen.findByRole('button', { name: 'Queued' })).toBeDisabled();
        expect(voiceApi.downloadVoiceModel).toHaveBeenCalledTimes(1);
        await act(async () => { first(); });
        await waitFor(() => expect(voiceApi.downloadVoiceModel).toHaveBeenCalledWith('kokoro-v1'));
    });
});

describe('the voice quick settings', () => {
    it('keeps the selects in place and marks them busy while the voices load', async () => {
        vi.mocked(speechApi.getSpeechSettings).mockReturnValue(never());
        render(<VoiceQuickSettings />);
        fireEvent.click(screen.getByRole('button', { name: /settings/i }));
        const selects = await screen.findAllByRole('combobox');
        expect(selects).toHaveLength(2);
        for (const s of selects) {
            expect(s).toBeDisabled();
            expect(s).toHaveAttribute('aria-busy', 'true');
        }
    });
});

describe('the GPU panel wait lines', () => {
    const pendingGuided = () => gpuStatus({ pending: { state: 'restart_required', setting_gb: 96, source: 'guided' } } as never);

    it('says Saving while it keeps the size, Checking while it records "I\'ve done this"', async () => {
        mocked.dismissGpuMemoryPending.mockReturnValue(never());
        render(<GpuMemoryPanel status={pendingGuided()} onStatus={vi.fn()} mode="settings" names={{}} />);
        fireEvent.click(screen.getAllByRole('button', { name: /^Keep/ })[0]);
        expect(await screen.findByText('Saving…')).toBeInTheDocument();
        expect(screen.queryByText('Waiting for permission…')).toBeNull();
    });

    it("says Checking while it records \"I've done this\"", async () => {
        const status = gpuStatus({ method: 'guided', guided_value: 64, guided_steps: ['Open AMD Software.'] } as never);
        mocked.getGpuMemory.mockResolvedValue(status);
        mocked.recordGpuMemoryPending.mockReturnValue(never());
        render(<GpuMemoryPanel status={status} onStatus={vi.fn()} mode="settings" names={{}} />);
        fireEvent.click(screen.getByRole('button', { name: 'Show me how' }));
        fireEvent.click(await screen.findByRole('button', { name: /done this/ }));
        expect(await screen.findByText('Checking…')).toBeInTheDocument();
        expect(screen.queryByText('Waiting for permission…')).toBeNull();
    });

    it('words the Windows way in the UI language, not as the server worded it', () => {
        const status = gpuStatus({ os: 'windows', method: 'guided', method_reason: 'On Windows this is changed in AMD Software. GAIA shows you where.', recommended_setting_gb: null } as never);
        useChatStore.setState({ locale: 'de' });
        render(<GpuMemoryPanel status={status} onStatus={vi.fn()} mode="settings" names={{}} />);
        expect(screen.getByText('Unter Windows legst du das in AMD Software fest.')).toBeInTheDocument();
        expect(screen.queryByText(/GAIA shows you where/)).toBeNull();
    });
});
