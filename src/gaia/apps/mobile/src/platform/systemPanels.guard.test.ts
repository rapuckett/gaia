// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { ROOT, sources } from '@/test-support/appSources';

/** Everything that puts one of the phone's own panels, alerts or questions over the app, under any name it is called by. */
const OPENERS = new RegExp(
    [
        String.raw`\bShare\.share\b`,
        String.raw`\b(?:shareAsync|openBrowserAsync|openAuthSessionAsync|getDocumentAsync|launchImageLibraryAsync|launchCameraAsync|openCropperAsync|pickFileAsync|pickDirectoryAsync)\b`,
        String.raw`\b(?:printAsync|composeAsync|sendSMSAsync|authenticateAsync|requestReview|startActivityAsync|scanFromURLAsync|launchScanner|launchContactPickerAsync|presentPermissionsPickerAsync|presentCodeRedemptionSheetAsync)\b`,
        String.raw`\bActionSheetIOS\.\w+`,
        String.raw`\bClipboard\.get(?:Image|String|Url)Async\b`,
        String.raw`\bAlert\.(?:alert|prompt)\b`,
        String.raw`\brequest\w*PermissionsAsync\b`,
        String.raw`\bPermissionsAndroid\.request\w*`,
        String.raw`(?<!async )\brequestPermissions?\(`,
        String.raw`\.requestMicPermission\b`,
    ].join('|'),
    'g',
);
const WRAPPED = /\bwhileSystem(?:Panel|Question)\(\(\) => (?:\w+\.)?$/;

/** The places that open one, each through `whileSystemPanel`, `whileSystemQuestion` or `systemAlert`. */
const PLACES: Record<string, string[]> = {
    'features/chat/cards/ImagePreview.tsx': ['shareAsync'],
    'features/chat/cards/guideActions.ts': ['Share.share'],
    'features/chat/session-panel/AnswerSection.tsx': ['openBrowserAsync'],
    'features/composer/pickFiles.ts': ['Clipboard.getImageAsync', 'launchImageLibraryAsync', 'requestCameraPermissionsAsync', 'launchCameraAsync', 'getDocumentAsync'],
    'features/connectors/browserSignInDeps.ts': ['openAuthSessionAsync'],
    'features/logs/LogView.tsx': ['Share.share'],
    'features/offline/downloadNotify.ts': ['requestPermissionsAsync'],
    'features/pairing/PairingScanner.tsx': ['requestPermission('],
    'features/push/pushService.ts': ['requestPermissionsAsync'],
    'features/share/shareFile.ts': ['shareAsync'],
    'features/skills/AddSkillsSheet.tsx': ['Share.share'],
    'features/voice/VoiceMode.tsx': ['requestPermissions('],
    'features/voice/dictation.ts': ['requestPermissions('],
    'features/voice/micPermission.ts': ['requestRecordingPermissionsAsync'],
    'platform/openLink.ts': ['openBrowserAsync'],
    'platform/pickers.ts': ['launchImageLibraryAsync', 'getDocumentAsync'],
};

/** Without its comments and imports, which open nothing. */
const body = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1').replace(/^import [\s\S]*?;$/gm, '');
const opens = (code: string) => [...body(code).matchAll(OPENERS)].map((m) => ({ name: m[0], wrapped: WRAPPED.test(body(code).slice(0, m.index)) }));
const app = () => sources().filter(({ file }) => file !== 'platform/systemPanels.ts');

/** The native code of the app's own modules. */
const native = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return ['build', '.cxx', 'node_modules', 'Pods', 'test', 'Tests'].includes(name) ? [] : native(path);
        return /\.(?:swift|mm?|kt|java)$/.test(name) ? [path] : [];
    });

describe("the phone's own panels", () => {
    it('are all opened in the places listed here', () => {
        const found = Object.fromEntries(app().map(({ file, code }) => [file, opens(code).map(({ name }) => name)]).filter(([, names]) => names!.length));
        expect(found).toEqual(PLACES);
    });

    it('all cover the approval card while they are up', () => {
        const around = app().flatMap(({ file, code }) => opens(code).filter(({ wrapped }) => !wrapped).map(({ name }) => `${file}: ${name}`));
        expect(around).toEqual([]);
    });

    it('sees one that goes around', () => {
        const seen = (code: string) => opens(code).map(({ wrapped }) => wrapped);
        expect(seen('await Sharing.shareAsync(uri);')).toEqual([false]);
        expect(seen('const open = WebBrowser.openBrowserAsync;')).toEqual([false]);
        expect(seen('Alert.alert(title);')).toEqual([false]);
        expect(seen('Print.printAsync({}); MailComposer.composeAsync({});')).toEqual([false, false]);
        expect(seen('await whileSystemPanel(() => Sharing.shareAsync(uri));')).toEqual([true]);
        expect(seen('// Share.share would do')).toEqual([]);
    });

    it('are never opened by the native modules', () => {
        const opening = native(join(ROOT, '../modules')).filter((path) => /\bpresent\(|\bpresentViewController\b|\bstartActivity(?:ForResult)?\(|\bAlertDialog\b/.test(readFileSync(path, 'utf8')));
        expect(opening).toEqual([]);
    });
});
