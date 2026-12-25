// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Setup's empty-field taps answer: the field is focused and a line says what is missing. */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../services/api';
import { useChatStore } from '../../../stores/chatStore';
import { ExistingLemonadeOffer, OtherServerForm } from '../LemonadeOffer';

vi.mock('../../../services/api', async (importOriginal) => {
    const real = await importOriginal<typeof api>();
    return { ...real, setLemonadeTarget: vi.fn(), detectLemonade: vi.fn(), getLemonadeTarget: vi.fn() };
});

const mockedApi = vi.mocked(api);

beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ locale: 'en' });
});

describe('Connect to another server with no address', () => {
    it('focuses the address and says what to type, and sends nothing', () => {
        render(<OtherServerForm onChosen={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /Use a model server on another PC/ }));
        const connect = screen.getByRole('button', { name: /Connect/ });
        expect(connect).not.toBeDisabled();
        fireEvent.click(connect);
        const address = screen.getByRole('textbox');
        expect(address).toHaveFocus();
        expect(address).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByRole('alert')).toHaveTextContent(/Type the model server's address/);
        expect(mockedApi.setLemonadeTarget).not.toHaveBeenCalled();
    });
});

describe('Continue on your own server when it wants a key', () => {
    it('focuses the key field and says to enter it', async () => {
        mockedApi.getLemonadeTarget.mockResolvedValue({ mode: 'gaia', offer: true } as never);
        mockedApi.detectLemonade.mockResolvedValue({ found: { status: 'needs_key', url: 'http://localhost:13305', version: '10.8.0' }, unchecked: [] } as never);
        render(<ExistingLemonadeOffer onChosen={vi.fn()} />);
        fireEvent.click(await screen.findByRole('radio', { name: /Use the one I have/ }));
        const key = await screen.findByLabelText('Model server API key');
        const go = screen.getByRole('button', { name: /Continue/ });
        expect(go).not.toBeDisabled();
        fireEvent.click(go);
        await waitFor(() => expect(key).toHaveFocus());
        expect(screen.getByRole('alert')).toHaveTextContent('Enter the API key first.');
        expect(mockedApi.setLemonadeTarget).not.toHaveBeenCalled();
    });
});
