// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { UIProvider } from '@/ui';

import { Composer } from './Composer';
import type { ComposerOptions } from './composerOptions';
import { PermissionChip } from './PermissionChip';
import type { Attachments } from './useAttachments';

jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const opts = { includeHiddenElements: true };
const noop = () => undefined;
const ATTACHMENTS: Attachments = { items: [], add: noop, addFailed: noop, remove: noop, restore: noop, similar: [], resolveSimilar: noop, retryFailed: noop, clear: noop, uploading: false, hasUploaded: false, compose: (text) => text };

const ENV = { folders: [], removed: [], internet: true, internet_enforced: true, enforced: true };

async function mount(props: { options?: ComposerOptions; attachments?: Attachments; disabledReason?: string }) {
    const client = createFakeClient({ environments: { chat1: ENV as never } });
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <UIProvider>
                        <Composer onSend={noop} leftControls={<PermissionChip mode="ask" onChange={noop} />} {...props} />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
}

const RUNS_ON = { place: 'your PC · Local', onOpen: () => openSettings('mode') };

describeNative('the composer menu', () => {
    beforeEach(() => jest.mocked(openSettings).mockClear());

    it('an idle box holds the + button, the permission chip and Send, and nothing else', async () => {
        const options: ComposerOptions = { research: { on: false, onChange: noop }, internet: { kind: 'switch', on: true, onChange: noop }, runsOn: RUNS_ON };
        await mount({ options, attachments: ATTACHMENTS });
        expect(screen.getByTestId('composer-attach', opts).props.accessibilityLabel).toBe('Message options');
        expect(screen.getByTestId('permission-chip', opts)).toBeTruthy();
        expect(screen.getByTestId('composer-send', opts)).toBeTruthy();
        for (const id of ['research-chip', 'internet-chip', 'run-mode-chip', 'composer-option-chips']) expect(screen.queryByTestId(id, opts)).toBeNull();
    });

    it('lists Attach, the chat switches with their state, and Runs on', async () => {
        const options: ComposerOptions = { research: { on: true, onChange: noop }, internet: { kind: 'switch', on: false, onChange: noop }, runsOn: RUNS_ON };
        await mount({ options, attachments: ATTACHMENTS });
        await fireEvent.press(screen.getByTestId('composer-attach', opts));
        expect(screen.getByText('Attach', opts)).toBeTruthy();
        expect(screen.getByText('For this chat', opts)).toBeTruthy();
        expect(await screen.findByRole('switch', { name: /^Research\. One deep, sourced answer/, checked: true, ...opts })).toBeTruthy();
        expect(await screen.findByRole('switch', { name: /^Internet\. Lets GAIA search/, checked: false, ...opts })).toBeTruthy();
        expect(screen.getByLabelText('Runs on: your PC · Local', opts)).toBeTruthy();
    });

    it('names only the model when the PC cannot say where it runs', async () => {
        await mount({ options: { runsOn: { place: null, model: 'Gemma 4 E4B', onOpen: noop } }, attachments: ATTACHMENTS });
        await fireEvent.press(screen.getByTestId('composer-attach', opts));
        expect(screen.getByLabelText(/^Model: .*Gemma 4 E4B/, opts)).toBeTruthy();
        expect(screen.queryByText(/Runs on|Unknown|Not known/, opts)).toBeNull();
    });

    it('Runs on opens Settings › Run mode', async () => {
        await mount({ options: { runsOn: RUNS_ON }, attachments: ATTACHMENTS });
        await fireEvent.press(screen.getByTestId('composer-attach', opts));
        await fireEvent.press(screen.getByTestId('composer-menu-runs-on', opts));
        expect(openSettings).toHaveBeenCalledWith('mode');
    });

    it('with no PC, the Attach rows are disabled and say why, and the + button still opens the menu', async () => {
        await mount({ options: { research: { on: false, onChange: noop } } });
        await fireEvent.press(screen.getByTestId('composer-attach', opts));
        expect(screen.getByTestId('composer-menu-photo', opts)).toBeDisabled();
        await fireEvent.press(screen.getByTestId('composer-menu-photo', opts));
        expect(screen.getByTestId('composer-menu-photo-reason', opts)).toHaveTextContent('This needs your PC');
    });

    it('a blocked box keeps the chat options working while Attach says why it is off', async () => {
        const onChange = jest.fn();
        await mount({ options: { research: { on: false, onChange } }, attachments: ATTACHMENTS, disabledReason: 'Read-only chat' });
        await fireEvent.press(screen.getByTestId('composer-attach', opts));
        await fireEvent.press(screen.getByTestId('composer-menu-photo', opts));
        expect(screen.getByTestId('composer-menu-photo-reason', opts)).toHaveTextContent('Read-only chat');
        await fireEvent.press(screen.getByTestId('composer-menu-research', opts));
        expect(onChange).toHaveBeenCalledWith(true);
    });

    it('an open chat reads its Internet state as text and points at the chat details', async () => {
        const onDetails = jest.fn();
        await mount({ options: { internet: { kind: 'chat', sessionId: 'chat1', onDetails } }, attachments: ATTACHMENTS });
        await fireEvent.press(screen.getByTestId('composer-attach', opts));
        expect(await screen.findByText('Internet: On', opts)).toBeTruthy();
        expect(screen.queryByTestId('internet-chip', opts)).toBeNull();
        await fireEvent.press(screen.getByTestId('composer-menu-internet-details', opts));
        expect(onDetails).toHaveBeenCalled();
    });

    it('the Research chip names itself and turns Research off in one tap', async () => {
        const onChange = jest.fn();
        await mount({ options: { research: { on: true, onChange } }, attachments: ATTACHMENTS });
        const chip = screen.getByTestId('research-chip', opts);
        expect(chip.props.accessibilityLabel).toBe('Research is on. Turn it off');
        await fireEvent.press(chip);
        await waitFor(() => expect(onChange).toHaveBeenCalledWith(false));
    });
});
