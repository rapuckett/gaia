// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ActiveModel } from '@/api/client.types';
import { createHttpClient } from '@/api/http';
import { allowCloud, allowImagesInChat, forgetCloudProvider, imageYeses, resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { createRecordingFetch, jsonResponse, streamResponse } from '@/test-support/fakeFetch';

import cases from '../../../../../../../tests/fixtures/image_consent_cases.json';

import { placeOfImages, rememberedAs, withCloudConsent } from './guard';

const LOCAL = { provider: 'local', model: 'm', remote: false, inference_remote: false };
/** As a PC with this change sends it. */
const TAKES = { takes_images_allowed: true };
const imagesAt = (remote: boolean | null, provider: string | null, network: string | null = null) => ({
    images_remote: remote,
    images_provider: provider,
    images_provider_name: provider && 'Fireworks AI',
    images_provider_network: network,
});

function phone(active: object, chat: object = { inference_remote: false }) {
    const { fetch, calls } = createRecordingFetch(({ method, url }) => {
        if (method === 'GET' && /\/api\/sessions\/\w+$/.test(url)) return jsonResponse({ id: 'c', title: 'Costs', effective_model: 'm', ...chat });
        if (method === 'GET' && url.includes('/active')) return active instanceof Error ? jsonResponse({ detail: 'busy' }, 500) : jsonResponse({ ...LOCAL, ...active });
        if (url.endsWith('/api/chat/followup')) return jsonResponse({ delivered: true });
        return streamResponse(['data: {"type":"done"}\n\n']);
    });
    const client = withCloudConsent(createHttpClient({ baseUrl: 'https://pc', fetch }), 'pc-1');
    return {
        send: async (text = 'hi') => {
            for await (const event of client.sendMessage('c', text)) void event;
        },
        join: (text = 'hi') => client.sendFollowUp('c', text),
        joined: () => calls.filter((c) => c.url.endsWith('/api/chat/followup')).map((c) => JSON.parse(c.body as string) as Record<string, unknown>),
        bodies: () => calls.filter((c) => c.url.endsWith('/api/chat/send')).map((c) => JSON.parse(c.body as string) as Record<string, unknown>),
    };
}
const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(async () => {
    cancelConsentAsks();
    await AsyncStorage.clear();
    resetCloudConsentForTest();
    useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
});

describe('the key of a yes', () => {
    it.each(cases.keys.map((c) => [c.name, c] as const))('is the one the PC looks for: %s', (_name, { remote, provider, network, key }) => {
        expect(rememberedAs(placeOfImages({ ...LOCAL, ...imagesAt(remote, provider, network) } as ActiveModel))).toBe(key);
    });
});

describe('the yeses a message carries', () => {
    it("this chat's, and those for whole chats, for this PC only", async () => {
        allowImagesInChat('pc-1', 'c', 'venice@local_network');
        allowImagesInChat('pc-1', 'other', 'claude');
        allowImagesInChat('pc-2', 'c', 'openai');
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        await allowCloud('pc-2', 'amd', 'AMD LLM Gateway');
        const { send, bodies } = phone(TAKES);
        await send();
        expect(bodies()).toEqual([expect.objectContaining({ images_allowed: ['venice@local_network', 'fireworks'] })]);
    });

    it('one given for this very message', async () => {
        const { send, bodies } = phone({ ...TAKES, ...imagesAt(true, 'fireworks') });
        const sent = send();
        await settle();
        answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, true);
        await sent;
        expect(bodies()[0]!.images_allowed).toEqual(['fireworks']);
    });

    it.each([
        ["can't tell", imagesAt(null, null)],
        ['an unnamed provider', imagesAt(true, null)],
    ])('not one to: %s', async (_name, images) => {
        const { send, bodies } = phone({ ...TAKES, ...images });
        const sent = send('![a](/api/files/uploads/a1.png)');
        await settle();
        answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, true);
        await sent;
        expect(bodies()).toHaveLength(1);
        expect(bodies()[0]).not.toHaveProperty('images_allowed');
    });

    it('not one that was taken back', async () => {
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        allowImagesInChat('pc-1', 'c', 'fireworks');
        await forgetCloudProvider('pc-1', 'fireworks');
        const { send, bodies } = phone(TAKES);
        await send();
        expect(bodies()[0]).not.toHaveProperty('images_allowed');
    });

    it.each([
        ['an older PC, which says nothing about them', {}],
        ["a PC that doesn't take them", { takes_images_allowed: false }],
        ["a PC that couldn't be asked", new Error()],
    ])('none to %s, and the message still goes', async (_name, active) => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        const { send, bodies } = phone(active);
        await send();
        expect(bodies()).toHaveLength(1);
        expect(bodies()[0]).not.toHaveProperty('images_allowed');
    });

    it('a message added to a running reply carries them too', async () => {
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        const { join, joined } = phone(TAKES);
        await join('and this');
        expect(joined()).toEqual([{ session_id: 'c', text: 'and this', images_allowed: ['fireworks'] }]);
    });

    it('and none to a PC that takes none with it', async () => {
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        const { join, joined } = phone({});
        await join('and this');
        expect(joined()).toEqual([{ session_id: 'c', text: 'and this' }]);
    });

    it('no more than the PC accepts, this chat first', async () => {
        for (let i = 0; i < 70; i++) await allowCloud('pc-1', `p${i}`, 'P');
        await allowCloud('pc-1', 'x'.repeat(129), 'P');
        allowImagesInChat('pc-1', 'c', 'fireworks');
        const yeses = imageYeses('pc-1', 'c');
        expect(yeses).toHaveLength(64);
        expect(yeses[0]).toBe('fireworks');
        expect(yeses.every((key) => key.length <= 128)).toBe(true);
    });
});
