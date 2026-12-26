// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';

import type { ExpoConfig } from 'expo/config';

export type AppEnv = 'development' | 'production';

// Also the URL scheme, which stays fixed because pairing links use it.
const APP_IDS: Record<AppEnv, string> = {
    development: 'ai.amd.gaia.mobile.dev',
    production: 'ai.amd.gaia.mobile',
};

// Android's dev build allows plain HTTP only to this computer: the emulator's alias for it, and loopback.
const DEV_HTTP_HOSTS = ['10.0.2.2', '127.0.0.1', 'localhost'];

// webui's LOCALES codes; Expo's config loader can't import its TypeScript, so src/appConfig.test.ts checks the copy.
const LOCALE_CODES = ['en', 'ar', 'pt-BR', 'es-419', 'de'];

// One text per permission, passed to every plugin that writes it, so plugin order can't change it.
const CAMERA_USE = 'GAIA uses the camera to scan the pairing code on your PC and to take photos and videos you attach to a chat.';
const MICROPHONE_USE = 'GAIA uses the microphone so you can talk to it, and to record the sound of videos you attach. What you say to GAIA is turned into text on this phone. A video you attach goes to your PC with its sound.';
const PHOTOS_USE = 'GAIA opens your photo library so you can attach photos and videos to a chat.';
const PHOTOS_ADD_USE = 'GAIA saves the images you choose to your photo library.';
const SPEECH_RECOGNITION_USE = 'GAIA turns what you say to it into text with speech recognition that runs on this phone.';
// bgPrimary light and dark in src/ui/tokens/generated.ts; Expo's config loader can't import it, so src/appConfig.test.ts checks the copies.
const BACKGROUND_LIGHT = '#F2F1EE';
const BACKGROUND_DARK = '#20201E';

// libtfqwen4.a's minimum iOS; only the offline-engine build raises the app's to it.
const OFFLINE_ENGINE_IOS = '17.0';

const LOCAL_NETWORK_USE = 'GAIA uses this to talk to your PC directly over your home Wi\u2011Fi.';

export function readAppEnv(value: string | undefined): AppEnv {
    if (value === 'development' || value === 'production') return value;
    throw new Error(
        `APP_ENV must be "development" or "production", but it is ${value === undefined ? 'not set' : `"${value}"`}. ` +
            'Set it on every Expo command, for example `APP_ENV=development npx expo start`; see src/gaia/apps/mobile/README.md.',
    );
}

const BUNDLE_ID_PATTERN = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** The iOS bundle id, from GAIA_IOS_BUNDLE_ID (production) or GAIA_IOS_BUNDLE_ID_DEV (development); unset or empty keeps the default. */
export function readIosBundleId(env: AppEnv, source: Record<string, string | undefined> = process.env): string {
    const name = env === 'development' ? 'GAIA_IOS_BUNDLE_ID_DEV' : 'GAIA_IOS_BUNDLE_ID';
    const value = source[name];
    if (value === undefined || value === '') return APP_IDS[env];
    if (BUNDLE_ID_PATTERN.test(value)) return value;
    throw new Error(
        `${name} must be a reverse-DNS bundle id such as "com.example.gaia", but it is "${value}". ` +
            'Unset it to keep the default; see src/gaia/apps/mobile/README.md.',
    );
}

/** The Android application id, from GAIA_ANDROID_APP_ID (production) or GAIA_ANDROID_APP_ID_DEV (development); unset or empty keeps the default. */
export function readAndroidAppId(env: AppEnv, source: Record<string, string | undefined> = process.env): string {
    const name = env === 'development' ? 'GAIA_ANDROID_APP_ID_DEV' : 'GAIA_ANDROID_APP_ID';
    const value = source[name];
    if (value === undefined || value === '') return APP_IDS[env];
    if (/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(value)) return value;
    throw new Error(
        `${name} must be an Android application id such as "com.example.gaia", but it is "${value}". ` +
            'Unset it to keep the default; see src/gaia/apps/mobile/README.md.',
    );
}

/** GAIA_OFFLINE_ENGINE=1 links the on-phone engine (iOS only); unset, empty or 0 leaves every build as it was. */
export function readOfflineEngine(value: string | undefined): boolean {
    if (value === undefined || value === '' || value === '0') return false;
    if (value === '1') return true;
    throw new Error(
        `GAIA_OFFLINE_ENGINE must be "1" or unset, but it is "${value}". ` +
            'Set it only for the offline-engine spike build; see src/gaia/apps/mobile/optional-modules/gaia-offline-engine/README.md.',
    );
}

/** GAIA_IOS_TABLET=0 makes an iPhone-only build; unset, empty or 1 supports the iPad too. */
export function readIosTablet(value: string | undefined): boolean {
    if (value === undefined || value === '' || value === '1') return true;
    if (value === '0') return false;
    throw new Error(
        `GAIA_IOS_TABLET must be "0", "1" or unset, but it is "${value}". ` +
            'Set "0" for an iPhone-only build; see src/gaia/apps/mobile/README.md.',
    );
}

type GitRunner = (args: string[]) => string;

// Inherited GIT_* variables (a hook's GIT_DIR) would point git at another repo.
const gitInThisCheckout: GitRunner = (args) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    return execFileSync('git', args, { cwd: __dirname, env: env as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
};

/**
 * The commit an offline-engine build is made from, which the phone's eval export names (build.commit): GAIA_BUILD_COMMIT
 * when set, else this checkout's HEAD, with "-dirty" when tracked files differ from it. Fails rather than guess.
 */
export function readBuildCommit(source: Record<string, string | undefined> = process.env, git: GitRunner = gitInThisCheckout): string {
    const given = source.GAIA_BUILD_COMMIT;
    if (given !== undefined && given !== '') {
        if (/^[0-9a-f]{40}(-dirty)?$/.test(given)) return given;
        throw new Error(`GAIA_BUILD_COMMIT must be a full 40-character commit sha (optionally ending in -dirty), but it is "${given}".`);
    }
    let sha: string;
    let changed: string;
    try {
        sha = git(['rev-parse', 'HEAD']);
        changed = git(['status', '--porcelain', '--untracked-files=no']);
    } catch (error) {
        throw new Error(
            `An offline-engine build records its commit for the eval export, but git failed in ${__dirname}: ${error instanceof Error ? error.message : String(error)}. ` +
                'Build from a git checkout, or set GAIA_BUILD_COMMIT to the commit being built.',
        );
    }
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`git rev-parse HEAD gave "${sha}", not a commit sha; set GAIA_BUILD_COMMIT to the commit being built.`);
    return changed === '' ? sha : `${sha}-dirty`;
}

export type ApsEnvironment = 'development' | 'production' | 'none';

/** The push entitlement, from GAIA_APS_ENVIRONMENT: unset follows APP_ENV, and `none` leaves iOS push out (a sideload profile without push). */
export function readApsEnvironment(value: string | undefined, env: AppEnv): ApsEnvironment {
    if (value === undefined || value === '') return env;
    if (value === 'development' || value === 'production' || value === 'none') return value;
    throw new Error(
        `GAIA_APS_ENVIRONMENT must be "development", "production" or "none", but it is "${value}". ` +
            'Leave it unset to follow APP_ENV; see src/gaia/apps/mobile/README.md.',
    );
}

/** What the app registers with the push relay; the JavaScript reads it from `extra.push`. Secrets never go here. */
export interface PushConfig {
    relayUrl: string;
    /** Null when iOS push is off (GAIA_APS_ENVIRONMENT=none). */
    ios: { appId: string; environment: 'sandbox' | 'production' } | null;
    /** Null when the build has no Firebase project (GAIA_FCM_SENDER_ID and GAIA_GOOGLE_SERVICES_FILE unset). */
    android: { appId: string; googleServicesFile: string } | null;
}

/**
 * Push, from GAIA_PUSH_RELAY_URL and the platform settings; null (push off on both) when the relay URL is unset.
 * Android needs a Firebase project: GAIA_FCM_SENDER_ID and GAIA_GOOGLE_SERVICES_FILE together, the sender id matching the file's.
 */
export function readPushConfig(
    env: AppEnv,
    ids: { ios: string; android: string },
    source: Record<string, string | undefined> = process.env,
    readFile: (file: string) => string = (file) => readFileSync(file, 'utf8'),
): PushConfig | null {
    const raw = source.GAIA_PUSH_RELAY_URL;
    if (raw === undefined || raw === '') return null;
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        url = new URL('invalid:');
    }
    if (url.protocol !== 'https:' || !url.hostname || url.search || url.hash || url.username || url.password) {
        throw new Error(
            `GAIA_PUSH_RELAY_URL must be an https URL such as "https://push.example.net", with no query or credentials, but it is "${raw}". ` +
                'Unset it for a build without push; see src/gaia/apps/mobile/README.md.',
        );
    }
    const aps = readApsEnvironment(source.GAIA_APS_ENVIRONMENT, env);
    const ios = aps === 'none' ? null : { appId: ids.ios, environment: aps === 'development' ? ('sandbox' as const) : ('production' as const) };

    const sender = source.GAIA_FCM_SENDER_ID || undefined;
    const file = source.GAIA_GOOGLE_SERVICES_FILE || undefined;
    let android: PushConfig['android'] = null;
    if (sender || file) {
        if (!sender || !file) {
            throw new Error(
                `Android push needs both GAIA_FCM_SENDER_ID and GAIA_GOOGLE_SERVICES_FILE, but only ${sender ? 'GAIA_FCM_SENDER_ID' : 'GAIA_GOOGLE_SERVICES_FILE'} is set. ` +
                    'Set both from the Firebase project, or neither for a build without Android push.',
            );
        }
        if (!/^[0-9]+$/.test(sender)) throw new Error(`GAIA_FCM_SENDER_ID must be the Firebase project number (digits only), but it is "${sender}".`);
        let projectNumber: unknown;
        try {
            projectNumber = (JSON.parse(readFile(file)) as { project_info?: { project_number?: unknown } }).project_info?.project_number;
        } catch (error) {
            throw new Error(`GAIA_GOOGLE_SERVICES_FILE could not be read as a google-services.json at ${file}: ${String(error)}`);
        }
        if (projectNumber !== sender) {
            throw new Error(`GAIA_FCM_SENDER_ID is ${sender}, but ${file} belongs to Firebase project ${String(projectNumber)}. Use the file for that sender.`);
        }
        android = { appId: ids.android, googleServicesFile: file };
    }
    return { relayUrl: url.href.replace(/\/+$/, ''), ios, android };
}

export default function appConfig(): ExpoConfig {
    const env = readAppEnv(process.env.APP_ENV);
    const dev = env === 'development';
    const id = APP_IDS[env];
    const iosId = readIosBundleId(env);
    const androidId = readAndroidAppId(env);
    const push = readPushConfig(env, { ios: iosId, android: androidId });
    const relayDomain = process.env.EXPO_PUBLIC_GAIA_RELAY_DOMAIN;
    const offlineEngine = readOfflineEngine(process.env.GAIA_OFFLINE_ENGINE);
    return {
        name: 'GAIA',
        slug: 'gaia-mobile',
        version: '1.0',
        scheme: id,
        userInterfaceStyle: 'automatic',
        icon: './assets/icon.png',
        // iOS permission prompts and the app name in Arabic; Expo writes ar.lproj/InfoPlist.strings from it.
        locales: { ar: './locales/ios/ar.json' },
        ios: {
            icon: './assets/icon.png',
            bundleIdentifier: iosId,
            supportsTablet: readIosTablet(process.env.GAIA_IOS_TABLET),
            infoPlist: {
                // Only the dev client needs plain HTTP (Metro on the home network); the paired PC is pinned https in every build.
                NSAppTransportSecurity: dev
                    ? { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true }
                    : { NSAllowsArbitraryLoads: false },
                NSLocalNetworkUsageDescription: LOCAL_NETWORK_USE,
                NSPhotoLibraryAddUsageDescription: PHOTOS_ADD_USE,
                NSSpeechRecognitionUsageDescription: SPEECH_RECOGNITION_USE,
                // The native transport's copy of the relay domain, so it checks relay origins without trusting JavaScript.
                ...(relayDomain ? { GAIARelayDomain: relayDomain } : {}),
                // Finder's file sharing, so the offline model can be copied in over USB instead of downloaded.
                ...(offlineEngine ? { UIFileSharingEnabled: true, LSSupportsOpeningDocumentsInPlace: true } : {}),
            },
            // The engine's ~4.3 GiB peak needs iOS's larger memory limit; the App ID must grant it too.
            ...(offlineEngine ? { entitlements: { 'com.apple.developer.kernel.increased-memory-limit': true } } : {}),
        },
        android: {
            package: androidId,
            ...(push?.android ? { googleServicesFile: push.android.googleServicesFile } : {}),
            adaptiveIcon: { foregroundImage: './assets/adaptive-icon-foreground.png', backgroundColor: BACKGROUND_DARK },
            // No cloud backup. plugins/withBackupExclusions also keeps every app file out of device-to-device
            // transfer, so a paired PC's records never reach another phone, where its Keystore key can't follow.
            allowBackup: false,
            // Android 14+ previews where back leads; React Native's BackHandler runs through OnBackPressedDispatcher.
            predictiveBackGestureEnabled: true,
        },
        plugins: [
            'expo-router',
            // Expo applies this plugin to every build, listed or not, so production has to turn its exp+gaia-mobile link off here.
            dev ? 'expo-dev-client' : ['expo-dev-client', { addGeneratedScheme: false }],
            ['expo-localization', { supportsRTL: true, supportedLocales: LOCALE_CODES }],
            [
                'expo-camera',
                { cameraPermission: CAMERA_USE, microphonePermission: MICROPHONE_USE, barcodeScannerEnabled: true },
            ],
            [
                'expo-image-picker',
                { photosPermission: PHOTOS_USE, cameraPermission: CAMERA_USE, microphonePermission: MICROPHONE_USE },
            ],
            [
                'expo-audio',
                // RECORD_AUDIO for voice and dictation, asked at runtime; never in the background.
                {
                    microphonePermission: MICROPHONE_USE,
                    recordAudioAndroid: true,
                    enableBackgroundPlayback: true,
                    enableBackgroundRecording: false,
                },
            ],
            // Listed even without push, so Expo's default doesn't add the push entitlement; plugins/withPush strips what's left.
            [
                'expo-notifications',
                push?.ios
                    ? { mode: push.ios.environment === 'sandbox' ? 'development' : 'production', enableBackgroundRemoteNotifications: true }
                    : { enableRemoteNotifications: false },
            ],
            [
                'expo-splash-screen',
                {
                    image: './assets/splash-logo.png',
                    imageWidth: 200,
                    resizeMode: 'contain',
                    backgroundColor: BACKGROUND_LIGHT,
                    dark: { backgroundColor: BACKGROUND_DARK },
                },
            ],
            // Without the system's contrast scrim, the transparent button bar takes the style GAIA's theme sets.
            ['expo-navigation-bar', { enforceContrast: false }],
            ['./plugins/withCleartextHosts', { hosts: dev ? DEV_HTTP_HOSTS : [] }],
            './plugins/withBackupExclusions',
            ['./plugins/withRelayDomain', { domain: relayDomain || null }],
            './plugins/withNinjaJobs',
            './plugins/withPrivacyManifests',
            './plugins/withWorkManagerKeep',
            ['./plugins/withPush', { ios: push?.ios ? { bundleId: iosId } : null, android: push?.android ? { scheme: id } : null }],
            ...(offlineEngine ? [['./plugins/withOfflineEngine', { iosDeploymentTarget: OFFLINE_ENGINE_IOS }] as [string, unknown]] : []),
        ],
        // Expo's config turns a null in `extra` into {}, so a platform without push is left out instead.
        extra: {
            ...(push
                ? { push: { relayUrl: push.relayUrl, ...(push.ios ? { ios: push.ios } : {}), ...(push.android ? { android: { appId: push.android.appId } } : {}) } }
                : {}),
            // The offline eval's export names the commit it ran on; only builds with the engine carry it.
            ...(offlineEngine ? { offlineEval: { commit: readBuildCommit() } } : {}),
        },
    };
}
