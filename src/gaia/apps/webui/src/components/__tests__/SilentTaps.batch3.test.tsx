// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Silent taps, batch 3: setup's provider form, the GPU split, download rows, NPU fixes and voice settings. */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import * as voiceApi from '../../services/voiceApi';
import { useChatStore } from '../../stores/chatStore';
import { DownloadProgress } from '../setup/DownloadProgress';
import { GpuMemoryPanel } from '../setup/GpuMemoryPanel';
import { NpuNotReady } from '../setup/NpuNotReady';
import { ProviderConnect } from '../setup/ProviderConnect';
import { SetupFooterSlot } from '../setup/SetupFooter';
import { VoiceSettings } from '../settings/VoiceSettings';
import { GEMMA, QWEN, gpuStatus, progress, runStatus } from '../setup/__tests__/fixtures';

vi.mock('../../services/api', async (importOriginal) => {
    const real = await importOriginal<typeof api>();
    return { ...real, recheckSetupNpu: vi.fn(), fixSetupNpuMemlock: vi.fn(), applyGpuMemory: vi.fn(), getGpuMemory: vi.fn(), dismissGpuMemoryPending: vi.fn() };
});
vi.mock('../../services/voiceApi');
vi.mock('../settings/ReadAloudSettings', () => ({ ReadAloudSettings: () => null }));

const mocked = vi.mocked(api);

beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ locale: 'en' });
});

describe('GPU memory in Settings with Keep as it is picked', () => {
    it('Apply and Show me how stay tappable and say to choose a size first', () => {
        const status = gpuStatus({ gpu_gb: 32, recommended_setting_gb: null });
        render(<GpuMemoryPanel status={status} onStatus={vi.fn()} mode="settings" names={{}} />);
        fireEvent.click(screen.getByRole('radio', { name: /Keep/ }));
        const apply = screen.getByRole('button', { name: 'Apply' });
        expect(apply).not.toBeDisabled();
        expect(apply).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(apply);
        expect(screen.getByText('Choose a new size first.')).toBeInTheDocument();
        expect(screen.queryByRole('alertdialog')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Show me how' }));
        expect(mocked.getGpuMemory).not.toHaveBeenCalled();
    });

    it('marks the radio group busy and the Apply button while it waits for permission', async () => {
        let release!: (s: ReturnType<typeof gpuStatus>) => void;
        mocked.applyGpuMemory.mockReturnValue(new Promise((r) => { release = r; }));
        render(<GpuMemoryPanel status={gpuStatus()} onStatus={vi.fn()} mode="settings" names={{}} />);
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(screen.getByRole('radiogroup')).toHaveAttribute('aria-busy', 'true'));
        expect(screen.getByRole('button', { name: 'Apply' })).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByText('Waiting for permission…')).toBeInTheDocument();
        release(gpuStatus());
    });
});

describe('Download rows', () => {
    const failed = () => runStatus([
        progress({ id: QWEN.id, state: 'failed', error: 'x', can_retry: true }),
        progress({ id: GEMMA.id, state: 'failed', error: 'x', can_retry: true }),
    ], { state: 'ready' });
    const names = { [QWEN.id]: 'Qwen', [GEMMA.id]: 'Gemma' };

    it("marks only the tapped row's button as busy", () => {
        render(<DownloadProgress status={failed()} names={names} onRetry={vi.fn()} onSkip={vi.fn()} busy busyRow={GEMMA.id} />);
        const rows = screen.getAllByRole('listitem').filter((li) => li.classList.contains('dl-row'));
        const busyRows = rows.filter((li) => li.querySelector('button[aria-busy="true"]'));
        expect(busyRows).toHaveLength(1);
        expect(busyRows[0]).toHaveTextContent('Gemma');
        expect(within(busyRows[0]).getByRole('button', { name: 'Retry' })).toHaveAttribute('aria-busy', 'true');
    });

    it('says it is reconnecting by the footer when contact is lost', () => {
        const status = runStatus([progress({ id: QWEN.id, state: 'downloading', bytes_done: 1e8 })]);
        const slot = document.createElement('div');
        document.body.appendChild(slot);
        render(<SetupFooterSlot value={slot}><DownloadProgress status={status} names={names} onCancel={vi.fn()} busy lost /></SetupFooterSlot>);
        expect(within(slot).getByText('Reconnecting…')).toBeInTheDocument();
        expect(within(slot).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    });
});

describe('NPU fixes', () => {
    const problems = [{ code: 'memlock' as const, title: '', fix: '', params: { limit: '8 MB', fix: 'apply' } }];

    it('says to wait when a run gates it, and calls nothing', () => {
        render(<NpuNotReady problems={problems} disabled onRecheck={vi.fn()} />);
        const check = screen.getByRole('button', { name: /Check again/ });
        expect(check).not.toBeDisabled();
        fireEvent.click(check);
        expect(screen.getByText('Wait for the current step to finish.')).toBeInTheDocument();
        expect(mocked.recheckSetupNpu).not.toHaveBeenCalled();
    });

    it('shows busy on the button tapped while the check runs', async () => {
        mocked.recheckSetupNpu.mockReturnValue(new Promise(() => {}));
        render(<NpuNotReady problems={problems} disabled={false} onRecheck={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /Check again/ }));
        await waitFor(() => expect(screen.getByRole('button', { name: /Check again/ })).toHaveAttribute('aria-busy', 'true'));
    });
});

describe('Setup provider form', () => {
    function Form({ runGoing = false }: { runGoing?: boolean }) {
        const [slot, setSlot] = useState<HTMLElement | null>(null);
        return (
            <SetupFooterSlot value={slot}>
                <ProviderConnect
                    mode="cloud" providers={[]} initial="__other__" usersServer={false} inUse={null} gatewayReachable={null}
                    connected={null} onConnected={vi.fn()} onChoose={vi.fn()} onBack={vi.fn()} onContinue={vi.fn()}
                    onProvidersChanged={vi.fn()} onRecheckGateway={vi.fn()} keyReadFailed={false} runGoing={runGoing}
                />
                <div data-testid="bar" ref={setSlot} />
            </SetupFooterSlot>
        );
    }

    it('with every field empty, points at the name and then says what the others need, but not the key', async () => {
        render(<Form />);
        const go = await screen.findByRole('button', { name: /Test and connect/ });
        expect(go).not.toBeDisabled();
        fireEvent.click(go);
        const name = document.getElementById('setup-provider-name')!;
        expect(name).toHaveFocus();
        expect(name).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByText('Type a name for this provider.')).toBeInTheDocument();
        expect(document.getElementById('setup-provider-url-need')).not.toBeNull();
        // The key may be blank: Lemonade may already have one for this provider.
        expect(document.getElementById('setup-key-input-need')).toBeNull();
    });

    it('while a run is going, says when it is available and checks nothing', async () => {
        render(<Form runGoing />);
        const go = await screen.findByRole('button', { name: /Test and connect/ });
        expect(go).not.toBeDisabled();
        expect(go).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(go);
        expect(screen.getByText('Available when the current step finishes.')).toBeInTheDocument();
        expect(document.getElementById('setup-provider-name-need')).toBeNull();
    });
});

describe('Voice settings', () => {
    const settings = { language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 1000, status_updates: true, captions: true, wake_word: false, volume: 80, chime: true } as never;

    beforeEach(() => {
        vi.mocked(voiceApi.getVoiceSettings).mockResolvedValue(settings);
        vi.mocked(voiceApi.getVoiceStatus).mockResolvedValue({ models: [] } as never);
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: vi.fn().mockRejectedValue(new Error('denied')) } });
    });

    it('says why the microphone list is missing, in a muted hint', async () => {
        render(<VoiceSettings />);
        const hint = await screen.findByText("GAIA couldn't list your microphones, so it uses the system default.");
        expect(hint).toHaveClass('settings-hint');
        expect(hint).not.toHaveAttribute('role', 'alert');
    });

    it('marks only the control being saved', async () => {
        vi.mocked(voiceApi.updateVoiceSettings).mockReturnValue(new Promise(() => {}));
        render(<VoiceSettings />);
        const turns = await screen.findByLabelText('Turn-taking');
        fireEvent.change(turns, { target: { value: 'push_to_talk' } });
        await waitFor(() => expect(turns).toHaveAttribute('aria-busy', 'true'));
        expect(screen.getByLabelText('Pause before GAIA answers')).not.toHaveAttribute('aria-busy');
    });
});
