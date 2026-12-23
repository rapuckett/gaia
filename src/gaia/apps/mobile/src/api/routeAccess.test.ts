// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GaiaApiError } from './errors';
import { isDeviceRefused, isRouteMissingError, isRouteMissingOnOldPc, routeAccess } from './routeAccess';

describe('isDeviceRefused', () => {
    it('matches plain paths and the method in any case', () => {
        expect(isDeviceRefused('GET', '/api/providers')).toBe(true);
        expect(isDeviceRefused('get', '/api/providers')).toBe(true);
        expect(isDeviceRefused('POST', '/api/devices/pairing')).toBe(true);
        expect(isDeviceRefused('POST', '/api/messaging/discord/connect')).toBe(false);
        expect(isDeviceRefused('POST', '/api/messaging/discord/start')).toBe(false);
        expect(isDeviceRefused('POST', '/api/providers/key-store/retry')).toBe(false);
        expect(isDeviceRefused('GET', '/api/settings')).toBe(false);
        expect(isDeviceRefused('PUT', '/api/providers')).toBe(false);
        expect(isDeviceRefused('POST', '/api/providers')).toBe(false);
        expect(isDeviceRefused('POST', '/api/tunnel/start')).toBe(true);
    });

    it('matches {param} segments, one segment each', () => {
        expect(isDeviceRefused('POST', '/api/devices/abc123/allow')).toBe(true);
        expect(isDeviceRefused('POST', '/api/devices/a/b/allow')).toBe(false);
        expect(isDeviceRefused('DELETE', '/api/devices/abc123')).toBe(false);
        expect(isDeviceRefused('DELETE', '/api/providers/fireworks/key')).toBe(false);
        expect(isDeviceRefused('DELETE', '/api/providers/venice')).toBe(false);
        expect(isDeviceRefused('DELETE', '/api/devices/routes/chat')).toBe(true);
        expect(isDeviceRefused('POST', '/api/providers/fireworks/connect')).toBe(false);
    });

    it('matches {param:path} across slashes', () => {
        expect(routeAccess('PUT', '/api/connectors/github/grants/my/agent')).toBe('pc_or_device');
        expect(routeAccess('DELETE', '/api/connectors/github/grants/my/agent')).toBe('remote');
        expect(isDeviceRefused('PUT', '/api/connectors/github/grants/my/agent')).toBe(false);
    });

    it('ignores the query string', () => {
        expect(isDeviceRefused('GET', '/api/connectors/eval-mailbox?limit=5')).toBe(true);
        expect(isDeviceRefused('GET', '/api/memory/stream-discovery?include_browser=true')).toBe(false);
        expect(isDeviceRefused('GET', '/api/memory/activity?days=30')).toBe(false);
    });

    it('prefers a literal segment over a parameter, as the backend does', () => {
        expect(routeAccess('GET', '/api/connectors/_debug')).toBe('pc');
        expect(routeAccess('GET', '/api/connectors/github')).toBe('remote');
        expect(routeAccess('DELETE', '/api/devices/me')).toBe('device_self');
        expect(routeAccess('DELETE', '/api/devices/abc123')).toBe('pc_or_device');
    });

    it('knows nothing of a path with no route', () => {
        expect(routeAccess('GET', '/api/nowhere')).toBeNull();
        expect(isDeviceRefused('GET', '/api/nowhere')).toBe(false);
    });
});

describe('isRouteMissingOnOldPc', () => {
    it('reads a 404 as an old PC', () => {
        expect(isRouteMissingOnOldPc('GET', '/api/speech/settings', 404)).toBe(true);
    });

    it('reads a 403 pc_only on a route the phone may call as an old PC', () => {
        expect(isRouteMissingOnOldPc('GET', '/api/speech/settings', 403, 'pc_only')).toBe(true);
        expect(isRouteMissingError(new GaiaApiError(403, 'no', undefined, undefined, null, null, 'pc_only'), 'GET', '/api/speech/settings')).toBe(true);
    });

    it('keeps a 403 pc_only on a PC-only route as a refusal', () => {
        expect(isRouteMissingOnOldPc('GET', '/api/providers', 403, 'pc_only')).toBe(false);
        expect(isRouteMissingError(new GaiaApiError(403, 'no', undefined, undefined, null, null, 'pc_only'), 'GET', '/api/providers')).toBe(false);
    });

    it('ignores other 403s and other errors', () => {
        expect(isRouteMissingOnOldPc('GET', '/api/speech/settings', 403, 'device_pending')).toBe(false);
        expect(isRouteMissingOnOldPc('GET', '/api/speech/settings', 403)).toBe(false);
        expect(isRouteMissingError(new Error('x'), 'GET', '/api/speech/settings')).toBe(false);
    });
});
