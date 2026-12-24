// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { GaiaClient } from '@/api/client.types';
import { GaiaConsentDeclinedError } from '@/api/errors';
import { createHttpClient } from '@/api/http';
import { resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { createRecordingFetch, jsonResponse, streamResponse } from '@/test-support/fakeFetch';

import { withCloudConsent } from './guard';

const SECRET = 'the quarterly numbers';
/** As the PC sends them: every place field null when it can't tell. */
const place = (kind: string, remote: boolean | null, provider: string | null) => ({
    [`${kind}_remote`]: remote,
    [`${kind}_provider`]: provider,
    [`${kind}_provider_name`]: provider && 'Fireworks AI',
    [`${kind}_provider_network`]: null,
});
const PLACES = { cloud: [true, 'fireworks'], hybrid: [true, null], unknown: [null, null] } as const;

function phone(where: keyof typeof PLACES) {
    const [remote, provider] = PLACES[where];
    const fields = place('inference', remote, provider);
    const { fetch, calls } = createRecordingFetch((call) => {
        if (call.method === 'GET' && call.url.endsWith('/api/sessions/c')) return jsonResponse({ id: 'c', title: 'Costs', effective_model: 'm', ...fields });
        if (call.method === 'GET' && call.url.includes('/active')) return jsonResponse({ provider: 'local', model: 'm', remote: remote === true, ...fields, ...place('images', remote, provider) });
        if (call.url.endsWith('/api/chat/send')) return streamResponse(['data: {"type":"done"}\n\n']);
        return jsonResponse({ id: 'd', status: 'ok' });
    });
    return { client: withCloudConsent(createHttpClient({ baseUrl: 'https://pc', fetch }), 'pc-1'), left: () => calls.filter((c) => c.method !== 'GET') };
}

const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const turn = (replyStyle?: 'voice') => async (c: GaiaClient) => {
    for await (const event of c.sendMessage('c', SECRET, { replyStyle })) void event;
};
const SENDS: [string, (c: GaiaClient) => Promise<unknown>][] = [
    ['a typed or queued message', turn()],
    ['a spoken message', turn('voice')],
    ['a message for the running reply', (c) => c.sendFollowUp('c', SECRET)],
    ['a file', (c) => c.uploadDocument({ name: `${SECRET}.pdf`, uri: 'file:///a.pdf', size: 1, mimeType: 'application/pdf', file: new Blob([SECRET]) } as never)],
    ['a file on the PC', (c) => c.uploadDocumentByPath(`/home/me/${SECRET}.pdf`, 'c', { batch: { files: 1 } })],
    ['a goal', (c) => c.createGoal({ title: SECRET } as never)],
];
const CASES = SENDS.flatMap(([name, send]) => (Object.keys(PLACES) as (keyof typeof PLACES)[]).map((where) => [name, where, send] as const));

describe('what leaves the phone before a yes', () => {
    beforeEach(async () => {
        cancelConsentAsks();
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
    });

    it.each(CASES)('nothing of %s, with the model on: %s', async (_name, where, send) => {
        const { client, left } = phone(where);
        const canceled = expect(send(client)).rejects.toBeInstanceOf(GaiaConsentDeclinedError);
        await settle();
        const { asks } = useCloudConsentPrompt.getState();
        expect(asks).toHaveLength(1);
        expect(left()).toEqual([]);
        answerConsent(asks[0]!.key, false);
        await canceled;
        await settle();
        expect(left()).toEqual([]);
    });

    it.each(CASES.filter(([name]) => name !== 'a file'))('a yes sends %s once, with the model on: %s', async (_name, where, send) => {
        const { client, left } = phone(where);
        const done = send(client);
        await settle();
        answerConsent(useCloudConsentPrompt.getState().asks[0]!.key, true);
        await done;
        expect(left()).toHaveLength(1);
        expect(String(left()[0]!.body)).toContain(SECRET);
    });
});
