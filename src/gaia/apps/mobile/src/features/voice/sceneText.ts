// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

import type { SpeechOs } from './speech';
import type { SpeechVoice } from './speechTypes';

/** The platform a dev scene shows its fixtures for. */
export const sceneOs = (): SpeechOs => (Platform.OS === 'android' ? 'android' : 'ios');

/** What each platform's recognizer says when it stops on its own. */
export const recognizerStopped = (os: SpeechOs): string =>
    os === 'android' ? 'The speech recognizer stopped (error 5, ERROR_CLIENT).' : 'The audio engine stopped (-10868).';

/** What each platform's speech engine says when read-aloud is cut off. */
export const readAloudStopped = (os: SpeechOs): string =>
    os === 'android' ? 'TextToSpeech stopped: the audio focus was lost (error -1).' : 'AVSpeechSynthesizer stopped: the audio session was interrupted (-11800).';

const IOS_VOICES: SpeechVoice[] = [
    { id: 'gallery.en-US.ava', name: 'Ava', language: 'en-US', quality: 'premium' },
    { id: 'gallery.en-US.evan', name: 'Evan', language: 'en-US', quality: 'enhanced' },
    { id: 'gallery.en-US.samantha', name: 'Samantha', language: 'en-US', quality: 'default' },
    { id: 'gallery.ar-SA.maged', name: 'Maged', language: 'ar-SA', quality: 'enhanced' },
];

/** Android names its voices by language and number, with no quality tiers. */
const ANDROID_VOICES: SpeechVoice[] = [
    { id: 'gallery.en-US.1', name: 'English (US) voice 1', language: 'en-US', quality: 'default' },
    { id: 'gallery.en-US.2', name: 'English (US) voice 2', language: 'en-US', quality: 'default' },
    { id: 'gallery.en-US.3', name: 'English (US) voice 3', language: 'en-US', quality: 'default' },
    { id: 'gallery.ar-SA.1', name: 'Arabic voice 1', language: 'ar-SA', quality: 'default' },
];

export const sceneVoices = (os: SpeechOs): SpeechVoice[] => (os === 'android' ? ANDROID_VOICES : IOS_VOICES).map((v) => ({ ...v }));
