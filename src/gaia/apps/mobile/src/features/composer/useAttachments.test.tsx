// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { createRoot } from 'test-renderer';

import { GaiaApiError, GaiaNetworkError } from '@/api/errors';

import { pickedFromPaste } from './pickFiles';
import { useAttachments, type Attachments } from './useAttachments';

const mockUpload = jest.fn((..._args: unknown[]) => new Promise(() => {}));
jest.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/data', () => ({
    useGaiaClient: () => ({}),
    requireClient: () => ({ uploadFile: (...args: unknown[]) => mockUpload(...args) }),
}));
jest.mock('@/i18n/useT', () => ({
    useT: () => (key: string) => key,
    describeError: () => 'failed',
}));

describe('useAttachments', () => {
    const probe = async () => {
        let attachments!: Attachments;
        function Probe() {
            attachments = useAttachments();
            return null;
        }
        const r = createRoot();
        await act(async () => r.render(<Probe />));
        return () => attachments;
    };
    const pick = (uri: string) => ({ uri, name: 'a.pdf', size: 10, modified: 5 });

    describe('a file that looks like one already attached', () => {
        const twice = async () => {
            mockUpload.mockClear();
            const get = await probe();
            await act(async () => get().add([pick('file:///cache/1/a.pdf')]));
            await act(async () => get().add([pick('file:///cache/2/a.pdf')]));
            return get;
        };

        it('waits for a choice instead of uploading', async () => {
            const get = await twice();
            expect(get().items).toHaveLength(1);
            expect(get().similar.map((f) => f.uri)).toEqual(['file:///cache/2/a.pdf']);
            expect(mockUpload).toHaveBeenCalledTimes(1);
        });

        it('lists it once however often it is picked', async () => {
            const get = await twice();
            await act(async () => get().add([pick('file:///cache/3/a.pdf')]));
            expect(get().similar).toHaveLength(1);
        });

        it('is attached and uploaded when included', async () => {
            const get = await twice();
            await act(async () => get().resolveSimilar(true));
            expect(get().items).toHaveLength(2);
            expect(get().similar).toEqual([]);
            expect(mockUpload).toHaveBeenCalledTimes(2);
        });

        it('is left out when skipped', async () => {
            const get = await twice();
            await act(async () => get().resolveSimilar(false));
            expect(get().items).toHaveLength(1);
            expect(get().similar).toEqual([]);
        });

        it('goes with the rest when the box is cleared', async () => {
            const get = await twice();
            await act(async () => get().clear());
            expect(get().similar).toEqual([]);
        });

        it('is not asked about when both are picked at once', async () => {
            const get = await probe();
            await act(async () => get().add([pick('file:///one/a.pdf'), pick('file:///two/a.pdf')]));
            expect(get().items).toHaveLength(2);
            expect(get().similar).toEqual([]);
        });
    });

    describe('failed uploads', () => {
        it('retries only the ones a retry can help, keeping their places', async () => {
            mockUpload.mockClear();
            mockUpload
                .mockRejectedValueOnce(new GaiaNetworkError('https://pc', new Error('lost')))
                .mockRejectedValueOnce(new GaiaApiError(400, 'no', undefined, undefined, { status: 'empty_file' }))
                .mockRejectedValueOnce(new GaiaApiError(503, 'busy'));
            const get = await probe();
            const named = (name: string) => ({ uri: `file:///${name}`, name, size: 1 });
            await act(async () => get().add([named('a.txt'), named('b.txt'), named('c.txt')]));
            expect(get().items.map((a) => !!a.retryable)).toEqual([true, false, true]);
            await act(async () => get().retryFailed());
            expect(get().items.map((a) => [a.name, a.status])).toEqual([['a.txt', 'uploading'], ['b.txt', 'failed'], ['c.txt', 'uploading']]);
            expect(mockUpload).toHaveBeenCalledTimes(5);
        });

        it('replaces a refused file that is picked again, without asking', async () => {
            mockUpload.mockRejectedValueOnce(new GaiaApiError(400, 'no', undefined, undefined, { status: 'empty_file' }));
            const get = await probe();
            await act(async () => get().add([pick('file:///cache/1/a.pdf')]));
            await act(async () => get().add([pick('file:///cache/2/a.pdf')]));
            expect(get().items).toHaveLength(1);
            expect(get().items[0].status).toBe('uploading');
            expect(get().similar).toEqual([]);
        });
    });

    describe('a pasted file', () => {
        beforeAll(() => {
            URL.createObjectURL = jest.fn(() => 'blob:pasted');
        });

        it('uploads the pasted bytes and names an unnamed image like a screenshot', async () => {
            mockUpload.mockClear();
            const get = await probe();
            const image = new Blob(['png'], { type: 'image/png' });
            await act(async () => get().add(pickedFromPaste([image])));
            expect(get().items[0]).toMatchObject({ isImage: true, name: expect.stringMatching(/^screenshot-.*\.png$/) });
            expect(mockUpload.mock.calls[0][0]).toBe(image);
        });

        it('shows the same refusal as a picked file when the PC refuses the type', async () => {
            mockUpload.mockRejectedValueOnce(new GaiaApiError(400, 'no', undefined, undefined, { status: 'unsupported_type', extension: '.exe' }));
            const get = await probe();
            await act(async () => get().add(pickedFromPaste([new Blob(['x'], { type: 'application/octet-stream' })])));
            expect(get().items[0]).toMatchObject({ status: 'failed', error: 'composer.upload.unsupported' });
        });
    });
});
