// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Paired phones and tablets, as the PC sees them: shared by Settings, the sidebar and the event stream. */

import { create } from 'zustand';
import { ApiError } from '../services/api';
import { getDeviceFeature, getDeviceStatus, listDevices, type DeviceAccessStatus, type PairedDevice } from '../services/devicesApi';
import { log } from '../utils/logger';
import { getT } from '../i18n/useT';
import { useNotificationStore } from './notificationStore';

/** An OS prompt a device caused on this PC that someone at the PC has yet to answer. */
export interface DevicePrompt {
    deviceId: string;
    kind: 'keyStore' | 'admin';
    action: string;
}

const promptKey = (p: DevicePrompt) => `${p.deviceId}\u0000${p.kind}\u0000${p.action}`;

interface DeviceState {
    /** null until the first read; false when this isn't the PC, which hides every trace of it. The PC always has the page. */
    available: boolean | null;
    /** Whether phones and tablets are turned on (`device_pairing`); null until the PC has read it. */
    enabled: boolean | null;
    status: DeviceAccessStatus | null;
    devices: PairedDevice[];
    loadError: string | null;
    /** Prompts still waiting, newest first. */
    prompts: DevicePrompt[];
    refresh: () => Promise<void>;
    /** Read again only if the first read never got an answer (backend not up yet); a 403 answer stands. */
    refreshIfUnknown: () => Promise<void>;
    setStatus: (status: DeviceAccessStatus) => void;
}

const OFF = { status: null, devices: [], loadError: null };

export const useDeviceStore = create<DeviceState>((set, get) => ({
    available: null,
    enabled: null,
    status: null,
    devices: [],
    loadError: null,
    prompts: [],
    refresh: async () => {
        let enabled: boolean | null = null;
        try {
            // Only the PC gets an answer here, on or off; anyone else gets a 403.
            enabled = (await getDeviceFeature()).enabled;
            if (!enabled) {
                set({ available: true, enabled: false, ...OFF });
                return;
            }
            const [status, devices] = await Promise.all([getDeviceStatus(), listDevices()]);
            set({ available: true, enabled: true, status, devices, loadError: null });
        } catch (err) {
            if (err instanceof ApiError && err.httpStatus === 403) {
                // After the PC's answer, a 403 means it was turned off in between.
                set(enabled === null ? { available: false, enabled: null, ...OFF } : { available: true, enabled: false, ...OFF });
                return;
            }
            log.api.error('Reading paired devices failed', err);
            set({ loadError: err instanceof ApiError ? err.detail || err.message : String(err) });
        }
    },
    refreshIfUnknown: async () => {
        if (get().available === null) await get().refresh();
    },
    setStatus: (status) => set({ status }),
}));

/** What `/api/sessions/events` sends the PC about devices. */
export type DeviceEvent =
    | { type: 'device_paired'; device: PairedDevice | null; actions?: string[] }
    | { type: 'security_alert'; kind: string; address: string; at: string }
    | { type: 'device_prompt'; device_id: string; kind: 'keyStore' | 'admin'; action: string; state: 'waiting' | 'approved' | 'cancelled' | 'denied' | 'timeout' | 'failed' };

/** A device event from the PC's event stream: a Security notice, and fresh state. False for any other event. */
export function handleDeviceEvent(data: { type?: string }): boolean {
    if (data.type !== 'device_paired' && data.type !== 'security_alert' && data.type !== 'device_prompt') return false;
    const event = data as DeviceEvent;
    const store = useDeviceStore.getState();
    if (event.type === 'device_prompt') {
        const prompt: DevicePrompt = { deviceId: event.device_id, kind: event.kind, action: event.action };
        const rest = store.prompts.filter((p) => promptKey(p) !== promptKey(prompt));
        useDeviceStore.setState({ prompts: event.state === 'waiting' ? [prompt, ...rest] : rest });
        // A device the list hasn't read yet (it paired a moment ago) still needs a name on the banner.
        if (event.state === 'waiting' && !store.devices.some((d) => d.id === event.device_id)) void store.refresh();
        return true;
    }
    const notify = useNotificationStore.getState().addNotification;
    const t = getT();
    const base = { type: 'security_alert' as const, agentId: 'devices', agentName: 'GAIA', timestamp: Date.now(), read: false, dismissed: false, priority: 'high' as const };
    if (event.type === 'device_paired') {
        void store.refresh();
        const device = event.device;
        if (!device) {
            log.api.error('A device_paired event carried no device');
            return true;
        }
        const platform = t(`settings.devices.platform.${device.platform}`);
        notify({
            ...base,
            id: `device-paired-${device.id}`,
            title: t('notifications.devices.pairedTitle'),
            message: t('notifications.devices.pairedBody', { name: device.name, platform }),
            deviceId: device.id,
            actions: event.actions ?? ['review', 'deny'],
        });
        return true;
    }
    void store.refresh().then(() => {
        const failures = useDeviceStore.getState().status?.failed_redemptions ?? [];
        const n = Math.max(1, failures.filter((f) => f.address === event.address).length);
        notify({
            ...base,
            id: `security-alert-${event.kind}-${event.address}-${event.at}`,
            title: t('notifications.devices.failedTitle'),
            message: t.plural('notifications.devices.failedBody', n),
        });
    });
    return true;
}
