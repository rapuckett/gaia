// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { GaiaClient, StreamEvent } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { allowCloud, resetCloudConsentForTest } from '@/state/cloudConsent';
import { answerConsent, cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { CloudConsentHost } from './CloudConsentHost';
import { withCloudConsent } from './guard';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const LINES = {
    message: 'GAIA asks again with each message.',
    chat: 'GAIA asks again in other chats and after the app restarts.',
    job: 'GAIA asks again each time you start or change a schedule or goal.',
    files: 'GAIA asks again each time you add files.',
    always: "GAIA won't ask again for",
};
const ON_PC = { inference_remote: false, inference_provider: 'lemonade', inference_provider_name: 'Lemonade', effective_model: 'Qwen4' };
const ON_CLAUDE = { inference_remote: true, inference_provider: 'claude', inference_provider_name: 'Anthropic Claude', effective_model: 'claude-x' };
const ON_FIREWORKS = { inference_remote: true, inference_provider: 'fireworks', inference_provider_name: 'Fireworks AI', effective_model: 'fireworks.glm' };
const ON_UNNAMED = { inference_remote: true, inference_provider: null, inference_provider_name: null, effective_model: null };
const reader = (images: object) => ({ provider: 'local', model: 'Qwen4', remote: false, inference_remote: false, ...images });
const NAMED = reader({ images_remote: true, images_provider: 'fireworks', images_provider_name: 'Fireworks AI' });
const UNNAMED = reader({ images_remote: true, images_provider: null, images_provider_name: null });
const NAME_ONLY = reader({ images_remote: true, images_provider: null, images_provider_name: 'Some cloud' });
const READS_ITSELF = reader({ images_remote: false });
const CANT_TELL = reader({ images_remote: null });

const settle = () =>
    act(async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
const shown = () =>
    screen
        .queryAllByText(/./, { includeHiddenElements: true })
        .map((n) => [n.props.children].flat(9).join('').replace(/[\u2066-\u2069]/g, ''))
        .join('\n');
const linesShown = () => Object.entries(LINES).filter(([, line]) => shown().includes(line)).map(([name]) => name);

function guarded(session: object, active: object) {
    return withCloudConsent(
        {
            ...createFakeClient(),
            getSession: async () => session,
            getActiveModel: async () => active,
            async *sendMessage(): AsyncGenerator<StreamEvent> {
                yield { type: 'done' } as StreamEvent;
            },
            createGoal: async () => undefined,
            uploadDocument: async () => undefined,
        } as unknown as GaiaClient,
        'pc-1',
    );
}
const message = (client: GaiaClient, chat: string) => async () => {
    const turn = client.sendMessage(chat, 'see ![a](/api/files/uploads/a.png)')[Symbol.asyncIterator]();
    while (!(await turn.next()).done);
};
const file = (client: GaiaClient, batch: { files: number }) => () => client.uploadDocument({} as never, { batch });
const goal = (client: GaiaClient) => () => client.createGoal({} as never);

/** Whether the guard asks before this goes out, what the sheet then says about how long a yes lasts, and says yes. */
async function sayYes(go: () => Promise<unknown>) {
    const done = go();
    await settle();
    const ask = useCloudConsentPrompt.getState().asks[0];
    const lines = ask ? linesShown() : [];
    if (ask) await act(async () => answerConsent(ask.key, true));
    await settle();
    await done;
    return { asked: !!ask, forImages: !!ask?.forImages, lines };
}

describeNative('how long the sheet says a yes lasts', () => {
    beforeEach(async () => {
        sheetStore.reset();
        cancelConsentAsks();
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        await allowCloud('pc-1', 'claude', 'Anthropic Claude');
        await render(
            <ThemeProvider>
                <SheetHost>
                    <CloudConsentHost />
                </SheetHost>
            </ThemeProvider>,
        );
    });
    afterEach(() => act(async () => cancelConsentAsks()));

    const READERS = [['named', NAMED], ['unnamed', UNNAMED], ['known only by name', NAME_ONLY]] as const;

    it.each([
        ...READERS.flatMap(([who, active]) => [[`${who} provider reads images, the PC answers`, active, ON_PC, true], [`${who} provider reads images, an allowed cloud answers`, active, ON_CLAUDE, true]] as const),
        ['named provider answers', READS_ITSELF, ON_FIREWORKS, false],
        ['unnamed provider answers', READS_ITSELF, ON_UNNAMED, false],
    ] as const)(
        'is what the guard then does in a chat: %s',
        async (_what, active, session, forImages) => {
            const client = guarded(session, active);
            const first = await sayYes(message(client, 'a'));
            expect(first).toMatchObject({ asked: true, forImages });
            const sameChat = await sayYes(message(client, 'a'));
            const otherChat = await sayYes(message(client, 'b'));
            // As at the next launch: only what was saved is left.
            resetCloudConsentForTest();
            const restarted = await sayYes(message(client, 'a'));
            const lasts = sameChat.asked ? 'message' : otherChat.asked && restarted.asked ? 'chat' : 'always';
            expect(first.lines).toEqual([lasts]);
        },
    );

    it.each([
        ...READERS.map(([who, active]) => [`${who} provider reads images`, active, true] as const),
        ['named provider runs it', { ...READS_ITSELF, ...ON_FIREWORKS, provider: 'fireworks', model: 'fireworks.glm', remote: true }, false],
        ['unnamed provider runs it', { ...READS_ITSELF, ...ON_UNNAMED, model: null, remote: true }, false],
    ] as const)('is what the guard then does for a goal: %s', async (_what, active, forImages) => {
        const client = guarded(ON_PC, active);
        const first = await sayYes(goal(client));
        expect(first).toMatchObject({ asked: true, forImages });
        const next = await sayYes(goal(client));
        expect(first.lines).toEqual([next.asked ? 'job' : 'always']);
    });

    it.each(READERS)('is what the guard then does for added files: %s provider', async (_who, active) => {
        const client = guarded(ON_PC, active);
        const together = { files: 2 };
        const first = await sayYes(file(client, together));
        expect(first.asked).toBe(true);
        expect((await sayYes(file(client, together))).asked).toBe(false);
        const next = await sayYes(file(client, { files: 1 }));
        expect(first.lines).toEqual([next.asked ? 'files' : 'always']);
    });

    it("promises nothing when the PC can't tell", async () => {
        const client = guarded(ON_PC, CANT_TELL);
        expect(await sayYes(message(client, 'a'))).toEqual({ asked: true, forImages: true, lines: [] });
        expect(await sayYes(file(client, { files: 1 }))).toEqual({ asked: true, forImages: false, lines: [] });
        expect(await sayYes(message(guarded({ ...ON_UNNAMED, inference_remote: null }, READS_ITSELF), 'b'))).toEqual({ asked: true, forImages: false, lines: [] });
    });
});
