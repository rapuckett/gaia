// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import SettingsGalleryRoute from '@/app/dev/settings';
import { useAppearance } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { SETTINGS_SCENES } from './devScenes';

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
let mockState: string | undefined;
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    useLocalSearchParams: () => ({ state: mockState }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    usePathname: () => '/dev/settings',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const mount = () =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <SettingsGalleryRoute />
        </SafeAreaProvider>,
    );

describeNative('/dev/settings', () => {
    afterEach(() => act(() => sheetStore.reset()));

    it.each(Object.keys(SETTINGS_SCENES))('renders the %s scene', async (name) => {
        mockState = name;
        await mount();
        expect(screen.queryByText(/^No settings scene/)).toBeNull();
    });

    it('adv-own-server-needs-key shows the needs-the-key notice after the confirm tap', async () => {
        mockState = 'adv-own-server-needs-key';
        await mount();
        await fireEvent.press(await screen.findByTestId('own-server-confirm'));
        expect(await screen.findByTestId('advanced-server-needs-key')).toBeTruthy();
        expect(screen.getByTestId('settings-scroll')).toBeTruthy();
    });

    it('advanced-top shows the status summary, then the model server rows', async () => {
        mockState = 'advanced-top';
        await mount();
        expect(await screen.findByTestId('advanced-status')).toBeTruthy();
        expect(await screen.findByText('Model server')).toBeTruthy();
    });

    it('nav-back-link flashes its target row on arrival', async () => {
        // The jest reanimated mock drops animated styles, so the fade-out call is what shows the flash started.
        const fade = jest.spyOn(jest.requireMock('react-native-reanimated'), 'withTiming');
        mockState = 'nav-back-link';
        await mount();
        await waitFor(() => expect(fade).toHaveBeenCalledWith(0, { duration: 1600 }), { timeout: 4000 });
        fade.mockRestore();
    });

    it.each([
        ['gpu-adjustable', 'gpu-memory'],
        ['gpu-adjustable-setup', 'setup-gpu'],
        ['gpu-read-error', 'gpu-memory'],
        ['gpu-read-error-setup', 'setup-gpu'],
    ])('shows the GPU row in %s', async (name, testID) => {
        mockState = name;
        await mount();
        expect(await screen.findByTestId(testID)).toBeTruthy();
    });

    it.each([
        ['model-key-disconnected', 'Reconnect'],
        ['model-key-failed', /rejected the key ••••: 401/],
        ['model-key-pc-only', 'Change this on the PC running GAIA.'],
        ['model-key-locked', /credential store on the PC running GAIA could not be used/],
        ['model-key-remove', 'Remove key'],
        ['model-key-replace', 'Save key'],
        ['model-key-env', /From your environment on your PC: .*FIREWORKS_API_KEY/],
        ['model-key-error', /Your PC got an error from/],
        ['model-key-store-locked', "Your PC's key store is locked, so GAIA can't read your saved key."],
        ['model-key-saved-disconnected', /has your key but is not connected yet/],
        ['model-search-empty', /found no models/],
        ['model-hf-checking', /Needs 64 GB/],
        ['model-hf-warnings', /Not tested on the NPU/],
        ['model-details-npu', /Measured:.*17\/20 tasks/],
        ['model-details-npu', /\(expected\)/],
        ['model-details-unfit', /needs 320 GB of memory/],
        ['model-hf-ready', /Add .*Demo Chat/],
        ['model-search-miss', 'No models match.'],
        ['model-details', /huggingface\.co\/me\/my-tuned-GGUF/],
        ['model-local-empty', /No models yet\./],
        ['model-available', 'Available to download'],
        ['model-fireworks', /Show all models/],
        ['model-unavailable', 'Not available on your PC'],
        ['model-downloading', /Downloading Qwen3\.6 35B A3B|42%/],
        ['model-setup-downloads', /Downloads/],
        ['model-switching', /My tuned model/],
        ['model-custom', 'Remove'],
        ['model-custom-provider-no-key', 'Connect'],
        ['model-npu-not-ready', /NPU/],
        ['spend-total', 'Cloud spending this month'],
        ['spend-near-limit', /Close to your limit/],
        ['spend-over-limit', /You.ve reached your limit/],
    ])('%s shows its key text', async (name, text) => {
        mockState = name;
        await mount();
        expect((await screen.findAllByText(text, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it('lang-switch-system-ar has Close and no Cancel', async () => {
        mockState = 'lang-switch-system-ar';
        await mount();
        expect(await screen.findByTestId('language-switch-close')).toBeTruthy();
        expect(screen.queryByTestId('language-switch-cancel')).toBeNull();
    });

    it.each([
        ['lang-switch-ar-android', true],
        ['lang-switch-en-android', true],
        ['lang-switch-ar-ios', false],
    ])('%s covers the screen, with Close only on Android', async (name, hasClose) => {
        mockState = name;
        await mount();
        expect(await screen.findByTestId('language-switch-cancel')).toBeTruthy();
        expect(!!screen.queryByTestId('language-switch-close')).toBe(hasClose);
    });

    it.each([
        ['msg-loading', 'Loading…'],
        ['msg-pc-refused', 'Change this on the PC running GAIA.'],
        ['msg-needs-token', 'Create a bot'],
        ['msg-token-invalid', /Discord no longer accepts this token/],
        ['msg-conflict', /already uses this bot/],
        ['msg-credentials', /couldn.t read the saved bot token/],
        ['msg-stopped', /isn.t answering on Discord right now/],
        ['msg-crashed', /stopped answering on Discord unexpectedly/],
        ['msg-error', 'The Discord bot stopped with an error.'],
        ['msg-taken-over', /Another PC is answering this bot/],
        ['msg-starting', /Connecting to Discord/],
        ['msg-pairing', 'DM the bot this code'],
        ['msg-pairing-waiting', 'Waiting for a code…'],
        ['msg-paired', /Answering .*Alex.* as .*GAIA Helper/],
        ['msg-paired-now', 'Paired. GAIA answers you on Discord now.'],
        ['msg-connecting', 'Connecting…'],
        ['msg-connect-failed', /did not accept the token ••••: 401/],
        ['msg-public-tip', /Anyone with the invite link can add this bot/],
        ['msg-show-code', 'Show a pairing code'],
        ['msg-disconnect-confirm', 'Disconnect Discord?'],
        ['msg-buttons-refused', 'Change this on the PC running GAIA.'],
        ['adv-server-loaded', 'Speech recognition model'],
        ['adv-server-checking', 'Checking the model server…'],
        ['adv-server-error', /The model server isn.t answering/],
        ['adv-server-pc-only', 'Change this on the PC running GAIA.'],
        ['adv-server-unreachable', /The model server isn.t answering/],
        ['adv-server-none-loaded', 'None loaded'],
        ['adv-server-backend-installable', /Vulkan downloads on first use/],
        ['adv-server-no-backends', /so there is nothing to choose/],
        ['adv-server-backend-switch', 'Reload chat model now'],
        ['adv-server-experimental-off', 'Experimental backends'],
        ['adv-server-experimental-confirm', "Offer backends GAIA hasn't tested?"],
        ['adv-server-experimental-on', /ROCm · Untested backend/],
        ['adv-server-experimental-refused', 'Change this on the PC running GAIA.'],
        ['adv-target-own', 'GAIA uses its own Lemonade Server.'],
        ['adv-target-yours', /GAIA uses your Lemonade Server at/],
        ['adv-target-env', /set by LEMONADE_BASE_URL/],
        ['adv-target-env-ignored', /GAIA ignores the address set outside the app/],
        ['adv-target-error', 'Could not read which model server GAIA uses'],
        ['mode-untested', /Llama 3\.2 3B \(ROCm\) · Untested backend/],
        ['adv-not-downloaded', 'Model not downloaded.'],
        ['adv-wrong-model', 'Wrong model loaded.'],
        ['adv-small-context', 'Context window too small.'],
        ['adv-unreachable', /Could not reach GAIA.s assistant/],
        ['skills-add', 'Add skills'],
        ['skills-skipped', /bare couldn.t be loaded: it has no description/],
        ['privacy-delete-none', 'No chats to delete yet.'],
        ['perm-default', 'New chats start in'],
        ['perm-default-auto', /^New chats run routine work/],
        ['perm-default-full', /^Chats you start on a phone are the exception/],
        ['perm-full-confirm','Turn on full access for new chats'],
        ['perm-chats', 'Chat b'],
        ['perm-workspace', 'Turn off Workspace'],
        ['voice-settings', 'Pause before GAIA answers'],
        ['voice', 'Pause before GAIA answers'],
        ['voice', 'Speech recognition'],
        ['voice-phone-languages', 'Not set up on this phone'],
        ['voice-auto-send', 'Send when I stop talking'],
        ['voice-phone-not-downloaded', Platform.OS === 'android' ? 'Add it in your phone\'s language settings so it works on this phone.' : 'Add it in Settings › General › Keyboard › Dictation Languages.'],
        ['voice-phone-no-voice', /^This phone has no voice for/],
        ['model-local-only-blocked', /Blocked by Local only/],
        ['model-providers-offline', 'Check again'],
        ['ctx-reload-unconfirmed', /Gemma 4 E4B hasn.t reported back at .*32K.* yet/],
        ['nav-back-link', 'Back to Privacy'],
        ['nav-crash', 'Try again'],
    ])('%s shows its key text', async (name, text) => {
        mockState = name;
        await mount();
        expect((await screen.findAllByText(text, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it.each([
        ['adv-custom-empty', 'advanced-custom-toggle', 'Leave empty to use the model chosen under Model.'],
        ['adv-custom-saved', 'advanced-custom-toggle', /Qwen3-4B-Instruct-2507-GGUF/],
        ['adv-custom-unlisted', 'advanced-custom-toggle', /the model server doesn.t list/],
        ['adv-custom-unchecked', 'advanced-custom-toggle', /couldn.t check this ID/],
        ['adv-custom-pc-only', 'advanced-custom-toggle', 'Change this on the PC running GAIA.'],
    ])('%s shows its key text once opened', async (name, toggle, text) => {
        mockState = name;
        await mount();
        if (toggle) await fireEvent.press(await screen.findByTestId(toggle, { includeHiddenElements: true }));
        expect((await screen.findAllByText(text, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it.each([
        ['dev-dynamic-on', /Start each chat with GAIA.s most-used tools/],
        ['dev-dynamic-locked', /Controlled by GAIA_DYNAMIC_TOOLS/],
        ['dev-mcp-failed', 'Failed'],
        ['dev-mcp-ok', /12.* tools/],
        ['dev-off', 'Developer mode'],
        ['mem-fast-agent', /Fast and light/],
        ['dev-running', /On. New chats can work on GAIA.s code/],
        ['dev-blocked-model', 'Choose a chat model'],
        ['dev-blocked-harness', 'Choose an agent'],
        ['dev-locked', /Controlled by GAIA_DEVELOPER_MODE/],
        ['dev-claude-gone', /Claude Code is chosen but isn.t installed/],
    ])('%s shows its key text', async (name, text) => {
        mockState = name;
        await mount();
        expect((await screen.findAllByText(text, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it('Developer has no tier row', async () => {
        mockState = 'dev-off';
        await mount();
        expect((await screen.findAllByText('Developer mode', { includeHiddenElements: true })).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('developer-tier', { includeHiddenElements: true })).toBeNull();
    });

    it.each([
        { scene: 'dev-dynamic-locked', control: 'developer-dynamic-switch', reason: /Controlled by GAIA_DYNAMIC_TOOLS/ },
        { scene: 'dev-locked', control: 'developer-mode-switch', reason: /Controlled by GAIA_DEVELOPER_MODE/ },
    ])('$scene: a tap on the locked switch shows its reason under it', async ({ scene, control, reason }) => {
        mockState = scene;
        await mount();
        // The row is also disabled while its settings load, so wait for the lock itself.
        await waitFor(() => expect(screen.getByTestId(control).props.accessibilityHint).toMatch(reason));
        const row = screen.getByTestId(control);
        expect(row).toBeDisabled();
        await fireEvent.press(row);
        expect(await screen.findByTestId(`${control}-reason`)).toHaveTextContent(reason);
    });

    it.each([
        ['adv-details', 'Capabilities', /chat, vision, tool calling/],
        ['adv-details-warn', 'Device', /CPU/],
    ])('%s lists the detail rows once More details is opened', async (name, label, value) => {
        mockState = name;
        await mount();
        await fireEvent.press(await screen.findByLabelText('More details', { includeHiddenElements: true }));
        expect((await screen.findAllByText(label, { includeHiddenElements: true })).length).toBeGreaterThan(0);
        expect((await screen.findAllByText(value, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it.each([
        ['automations-list', /Inbox digest/],
        ['automations-list', 'Paused'],
        ['automations-remove', /Deleted .*Inbox digest/],
        ['automations-empty', /No automations yet/],
        ['automations-load-failed', 'Could not load your automations.'],
        ['automations-pc-refused', 'Change this on the PC running GAIA.'],
    ])('%s shows %s', async (name, text) => {
        mockState = name;
        await mount();
        expect((await screen.findAllByText(text, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it('automations-loading shows the loading line and no cards', async () => {
        mockState = 'automations-loading';
        await mount();
        expect((await screen.findAllByText('Loading…', { includeHiddenElements: true })).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('automation-a1b2c3d4', { includeHiddenElements: true })).toBeNull();
    });

    it('automations-busy disables Remove while Pause is in flight', async () => {
        mockState = 'automations-busy';
        await mount();
        await fireEvent.press(await screen.findByTestId('automation-toggle-a1b2c3d4', { includeHiddenElements: true }));
        await waitFor(() => expect(screen.getByTestId('automation-remove-a1b2c3d4', { includeHiddenElements: true })).toBeDisabled());
    });

    const spinnerCount = (id: string) => (JSON.stringify(screen.getByTestId(id, { includeHiddenElements: true }).toJSON?.() ?? null).match(/ActivityIndicator/g) ?? []).length;

    it('features-applying shows one spinner for a mode change, on its row', async () => {
        mockState = 'features-applying';
        await mount();
        await fireEvent.press(await screen.findByTestId('features-modes-option-balanced', { includeHiddenElements: true }));
        await waitFor(() => expect(screen.getByTestId('features-modes-option-balanced', { includeHiddenElements: true })).toBeBusy());
        expect(spinnerCount('features-modes-option-balanced')).toBe(1);
        expect(spinnerCount('features-status')).toBe(0);
    });

    it('features-applying shows the section spinner for a part switch', async () => {
        mockState = 'features-applying';
        await mount();
        await fireEvent.press(await screen.findByTestId('features-customize-toggle', { includeHiddenElements: true }));
        await fireEvent(await screen.findByTestId('features-part-web', { includeHiddenElements: true }), 'valueChange', false);
        await waitFor(() => expect(spinnerCount('features-status')).toBe(1));
        expect(spinnerCount('features-modes')).toBe(0);
    });

    it('automations-action-error shows the failure sentence and the PC text', async () => {
        mockState = 'automations-action-error';
        await mount();
        await fireEvent.press(await screen.findByTestId('automation-toggle-a1b2c3d4', { includeHiddenElements: true }));
        expect(await screen.findByTestId('automations-action-failed', { includeHiddenElements: true })).toBeTruthy();
        expect((await screen.findAllByText(/scheduler.json is locked/, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it('general-custom-colors keeps Colors folded until opened, then shows the custom accent, tint and Reset', async () => {
        mockState = 'general-custom-colors';
        await mount();
        await screen.findByText('Colors');
        expect(screen.queryByText('Accent')).toBeNull();
        await fireEvent.press(screen.getByLabelText('Colors'));
        for (const label of ['Accent', 'Background tint', 'Reset']) expect((await screen.findAllByText(label, { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });

    it('seeding a custom appearance does not update the theme during render', async () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            mockState = 'general-custom-colors';
            await mount();
            await screen.findByText('Colors');
            expect(useAppearance.getState().palette).toBe('custom');
            const messages = spy.mock.calls.map((c) => String(c[0]));
            expect(messages.filter((m) => m.includes('Cannot update a component'))).toEqual([]);
        } finally {
            spy.mockRestore();
        }
    });

    it('privacy-delete asks with the chat count before deleting', async () => {
        mockState = 'privacy-delete';
        await mount();
        await screen.findByText(/^Deletes every chat/, undefined, { timeout: 5000 });
        await fireEvent.press(await screen.findByTestId('privacy-delete-all'));
        expect(await screen.findByText('Delete all 3 chats?')).toBeTruthy();
    });

    it('perm-chats offers Revoke all on a chat holding two grants', async () => {
        mockState = 'perm-chats';
        await mount();
        expect((await screen.findAllByText('Chat b', { includeHiddenElements: true })).length).toBeGreaterThan(0);
        expect((await screen.findAllByLabelText(/More actions/, { includeHiddenElements: true })).length).toBe(2);
    });

    it('msg-load-failed says the status could not be read once the retries are spent', async () => {
        mockState = 'msg-load-failed';
        await mount();
        expect(await screen.findByText(/Couldn.t read the Discord status/, undefined, { timeout: 15000 })).toBeTruthy();
    }, 20000);

    it('model-many shows the search field, and a model-details scene shows the row id', async () => {
        mockState = 'model-many';
        await mount();
        expect(await screen.findByTestId('model-search', { includeHiddenElements: true })).toBeTruthy();
    });

    it('model-local-remove shows Remove on the downloaded non-default model and asks before deleting', async () => {
        mockState = 'model-local-remove';
        await mount();
        fireEvent.press(await screen.findByTestId('local-models-toggle'));
        expect(screen.queryByTestId('local-remove-Gemma-4-E4B-it-GGUF')).toBeNull();
        fireEvent.press(await screen.findByTestId('local-remove-Qwen3.6-35B-A3B-GGUF'));
        expect(await screen.findByTestId('confirm-ok')).toBeTruthy();
    });

    it.each([
        ['model-apply-switched', 'local-notice-ok', /Saved\./],
        ['model-apply-not-switched', 'local-notice-not-switched', /couldn.t switch to it now: .*Not enough free memory/],
    ])('%s ends on the right notice after picking Qwen and Apply', async (name, id, text) => {
        mockState = name;
        await mount();
        fireEvent.press(await screen.findByTestId('local-models-toggle'));
        fireEvent.press(await screen.findByTestId('default-chat-model'));
        fireEvent.press(await screen.findByTestId('default-chat-model-option-Qwen3.6-35B-A3B-GGUF', { includeHiddenElements: true }));
        fireEvent.press(await screen.findByTestId('local-apply'));
        expect(await screen.findByTestId(id, undefined, { timeout: 4000 })).toHaveTextContent(text);
    });

    it('adv-query-failed gives the server reason', async () => {
        mockState = 'adv-query-failed';
        await mount();
        expect(await screen.findByText(/Could not query it: .*ECONNREFUSED/)).toBeTruthy();
    });

    it('model-tight-use-confirm opens with the tight question up', async () => {
        mockState = 'model-tight-use-confirm';
        await mount();
        expect(await screen.findByText('Use it anyway')).toBeTruthy();
        expect(screen.getByTestId('confirm-cancel')).toHaveTextContent('Cancel');
    });

    it('model-low-disk asks before a download that nearly fills the drive', async () => {
        mockState = 'model-low-disk';
        await mount();
        await fireEvent.press(await screen.findByTestId('model-group-header-available'));
        await fireEvent.press(await screen.findByTestId('model-download-Qwen3.6-35B-A3B-GGUF'));
        expect(await screen.findByText('Download anyway')).toBeTruthy();
        expect(screen.getByText('This download leaves only 4.7 GB free on D:\\models. Free 5.3 GB to keep 10 GB spare.')).toBeTruthy();
        expect(screen.getByTestId('confirm-cancel')).toHaveTextContent('Cancel');
    });

    it('model-custom hides Remove for the model in use', async () => {
        mockState = 'model-custom';
        await mount();
        expect(await screen.findByTestId('model-remove-user.my-tuned-GGUF', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.queryByTestId('model-remove-user.in-use-GGUF', { includeHiddenElements: true })).toBeNull();
    });

    it('model-hf-check-running holds the Check button busy with the link typed', async () => {
        mockState = 'model-hf-check-running';
        await mount();
        expect(await screen.findByDisplayValue(/Demo-Chat-GGUF/, undefined, { timeout: 3000 })).toBeTruthy();
        expect(screen.getByTestId('custom-model-check', { includeHiddenElements: true })).toBeDisabled();
    });

    it('model-hf-added opens on the success notice with no typing', async () => {
        mockState = 'model-hf-added';
        await mount();
        expect(await screen.findByText(/Added .*Demo Chat.*Choose Download/, undefined, { timeout: 3000 })).toBeTruthy();
    });

    it('skills-long shows Show more once a description measures past two lines', async () => {
        mockState = 'skills-long';
        await mount();
        const copies = await screen.findAllByText(/^Work with GitHub from the terminal/, { includeHiddenElements: true });
        const measure = copies.find((el) => el.props.onTextLayout)!;
        await fireEvent(measure, 'textLayout', { nativeEvent: { lines: [{}, {}, {}] } });
        expect((await screen.findAllByText('Show more', { includeHiddenElements: true })).length).toBeGreaterThan(0);
    });
});
