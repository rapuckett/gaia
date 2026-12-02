// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';

import { ar } from '../locales/ar';
import { enMessages } from '../locales/en';

describe('Arabic local-network strings', () => {
  it('write Wi-Fi with a non-breaking hyphen so it never splits across lines', () => {
    const entries = Object.entries(ar.messages).filter(([key]) => key.startsWith('mobileApp.localNetwork.'));
    const withWifi = entries.filter(([, value]) => /Wi.Fi/.test(String(value)));
    expect(withWifi.length).toBeGreaterThan(0);
    for (const [key, value] of withWifi) {
      expect({ key, ok: String(value).includes('Wi‑Fi') && !String(value).includes('Wi-Fi') }).toEqual({ key, ok: true });
    }
  });

  it('does the same in the pairing, devices and resources strings', () => {
    const keys = ['mobileApp.pairing.unreachable.body', 'settings.devices.waitingForHomeHint', 'resources.wifi'];
    for (const key of keys) {
      const value = String((ar.messages as Record<string, string>)[key]);
      expect({ key, ok: value.includes('Wi\u2011Fi') && !value.includes('Wi-Fi') }).toEqual({ key, ok: true });
    }
  });

  it('does the same for every English phone string', () => {
    const keys = ['mobileApp.pairing.unreachable.body', 'mobileApp.pairing.again.otherDevice.check', 'mobileApp.localNetwork.body', 'mobileApp.localNetwork.privacy'];
    for (const key of keys) {
      const value = String((enMessages as Record<string, string>)[key]);
      expect({ key, ok: value.includes('Wi\u2011Fi') && !value.includes('Wi-Fi') }).toEqual({ key, ok: true });
    }
  });
});
