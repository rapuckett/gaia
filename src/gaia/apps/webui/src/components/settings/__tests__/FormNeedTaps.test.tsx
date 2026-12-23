// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A required field left empty answers the tap with a line under it, instead of a button that does nothing. */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NeedLine, needProps, useFormNeeds } from '../../FormNeed';
import { AddCloudProvider } from '../AddCloudProvider';
import { AddCustomModel } from '../AddCustomModel';
import { AddSkillsFromLink } from '../AddSkillsFromLink';
import { LemonadeServerSection } from '../LemonadeServerSection';
import { SpendingLimit } from '../SpendingLimit';
import * as api from '../../../services/api';
import * as providersApi from '../../../services/providersApi';
import { useChatStore } from '../../../stores/chatStore';
import type { LemonadeTarget, SpendingReport } from '../../../types';

vi.mock('../../../services/api');
vi.mock('../../../services/providersApi');
const mockedApi = vi.mocked(api);

function Harness({ onOk }: { onOk: () => void }) {
    const needs = useFormNeeds();
    const [a, setA] = useStateText();
    const [b, setB] = useStateText();
    const lineA = needs.line('fa', !a.trim());
    const lineB = needs.line('fb', !b.trim());
    return (
        <form onSubmit={(e) => {
            e.preventDefault();
            if (needs.check([{ id: 'fa', missing: !a.trim(), message: 'Need A' }, { id: 'fb', missing: !b.trim(), message: 'Need B' }])) onOk();
        }}>
            <input id="fa" aria-label="a" value={a} onChange={(e) => setA(e.target.value)} {...needProps('fa', lineA)} />
            <NeedLine id="fa" message={lineA} />
            <input id="fb" aria-label="b" value={b} onChange={(e) => setB(e.target.value)} {...needProps('fb', lineB)} />
            <NeedLine id="fb" message={lineB} />
            <button type="submit">Go</button>
        </form>
    );
}

import { useState } from 'react';
function useStateText() { return useState(''); }

beforeEach(() => { vi.clearAllMocks(); });

describe('useFormNeeds and NeedLine', () => {
    it('marks every empty field, focuses the first, and clears a line when its field gets text', async () => {
        const onOk = vi.fn();
        render(<Harness onOk={onOk} />);
        const go = screen.getByRole('button', { name: 'Go' });
        expect(go).toBeEnabled();

        fireEvent.click(go);
        expect(onOk).not.toHaveBeenCalled();
        expect(screen.getAllByRole('alert').map((n) => n.textContent)).toEqual(['Need A', 'Need B']);
        expect(screen.getByLabelText('a')).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByLabelText('b')).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByLabelText('a')).toHaveFocus();

        fireEvent.change(screen.getByLabelText('a'), { target: { value: 'x' } });
        await waitFor(() => expect(screen.queryByText('Need A')).not.toBeInTheDocument());
        expect(screen.getByLabelText('a')).not.toHaveAttribute('aria-invalid');
        expect(screen.getByText('Need B')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('b'), { target: { value: 'y' } });
        fireEvent.click(go);
        expect(onOk).toHaveBeenCalledTimes(1);
    });
});

describe('Settings forms with an empty field', () => {
    it('Add cloud provider names each empty field and focuses the name', async () => {
        render(<AddCloudProvider taken={['venice']} onAdded={vi.fn()} />);
        const connect = screen.getByRole('button', { name: /Add and connect/ });
        expect(connect).toBeEnabled();
        fireEvent.click(connect);

        expect(screen.getByText('Type a name for this provider.')).toBeInTheDocument();
        expect(screen.getByText(/Type the provider's API address, like/)).toBeInTheDocument();
        expect(screen.getByText('Paste the provider\'s API key.')).toBeInTheDocument();
        expect(vi.mocked(providersApi).addProvider).not.toHaveBeenCalled();
        expect(document.getElementById('add-provider-name')).toHaveFocus();
        expect(document.getElementById('add-provider-name')).toHaveAttribute('aria-invalid', 'true');

        fireEvent.change(document.getElementById('add-provider-name')!, { target: { value: 'Acme' } });
        await waitFor(() => expect(screen.queryByText('Type a name for this provider.')).not.toBeInTheDocument());
    });

    it('Check on a custom model says to paste a link and clears once one is typed', async () => {
        render(<AddCustomModel onAdded={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Check' }));

        expect(screen.getByRole('alert')).toHaveTextContent('Paste a Hugging Face link to a GGUF model.');
        expect(screen.getByRole('textbox')).toHaveFocus();
        expect(mockedApi.checkCustomModel).not.toHaveBeenCalled();

        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://huggingface.co/a/b' } });
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });

    it('Read link says to paste a link, and focuses the field', async () => {
        mockedApi.listFeaturedSkillLibraries.mockResolvedValue({ libraries: [] });
        render(<AddSkillsFromLink onAdded={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Read' }));

        expect(await screen.findByText('Paste a link to a skill or a skills repository.')).toBeInTheDocument();
        expect(document.getElementById('skill-link-url')).toHaveFocus();
        expect(mockedApi.previewSkillLink).not.toHaveBeenCalled();
    });

    it('Use on the model server says what address to type, and keeps the example left to right', async () => {
        useChatStore.setState({ runSetupAgain: vi.fn(), closeSettings: vi.fn() });
        const own: LemonadeTarget = {
            mode: 'gaia', saved_mode: 'gaia', source: 'gaia', base_url: null, saved_base_url: null,
            api_key_stored: false, gaia_installed: true, offer: false, what_gaia_does: 'x',
        };
        mockedApi.getLemonadeTarget.mockResolvedValue(own);
        render(<LemonadeServerSection />);
        const use = await screen.findByRole('button', { name: 'Use this server' });
        fireEvent.click(use);

        expect(screen.getByRole('alert').textContent).toContain('Type the model server\'s address, like');
        expect(screen.getByRole('alert').textContent?.replace(/\u2060/g, '')).toContain('http://192.168.1.20:13305');
        expect(screen.getByLabelText('Lemonade Server address')).toHaveFocus();
        expect(mockedApi.setLemonadeTarget).not.toHaveBeenCalled();
    });
});

describe('Spending limit', () => {
    const REPORT: SpendingReport = {
        month: '2026-10', total_usd: 1, turns: 1, unpriced_turns: 0, unreported_turns: 0, limit_usd: 10, state: 'ok',
        by_model: [], price_source: 'x', may_raise: true,
    };

    it('says to type an amount when the field holds something unreadable', async () => {
        mockedApi.getSpending.mockResolvedValue(REPORT);
        render(<SpendingLimit />);
        const input = await screen.findByLabelText('Monthly limit in US dollars');
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();

        fireEvent.change(input, { target: { value: '-3' } });
        expect(save).toBeEnabled();
        fireEvent.click(save);
        expect(screen.getByText('Type an amount in dollars, like 20.')).toBeInTheDocument();
        expect(input).toHaveFocus();
        expect(mockedApi.setSpendingLimit).not.toHaveBeenCalled();

        fireEvent.change(input, { target: { value: '5' } });
        await waitFor(() => expect(screen.queryByText('Type an amount in dollars, like 20.')).not.toBeInTheDocument());
    });

    it('says to raise the limit on the PC when over mobile access', async () => {
        mockedApi.getSpending.mockResolvedValue({ ...REPORT, may_raise: false });
        render(<SpendingLimit />);
        const input = await screen.findByLabelText('Monthly limit in US dollars');
        fireEvent.change(input, { target: { value: '50' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect(screen.getByText('You can lower the limit here. To raise it, use GAIA on your PC.')).toBeInTheDocument();
        expect(mockedApi.setSpendingLimit).not.toHaveBeenCalled();
    });
});
