// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { ApiError } from '../../services/api';
import { isKeyRefusal, isUndoFixable, requestErrorParam, requestErrorText } from '../requestErrors';

describe('requestErrorText', () => {
    it('maps the CLI-only Local only remedy to the Agent UI Settings guidance', () => {
        const error = new ApiError(
            'Local only is on',
            409,
            "Can't switch to a cloud model: Local only is on. To allow cloud models again, run `gaia config set network_policy cloud_allowed`.",
            null,
        );

        expect(requestErrorParam(error)).toEqual({ ref: 'settings.privacy.localOnlyBlocked' });
        expect(requestErrorText(error)).toBe('Blocked by Local only. Turn it off in Settings to use cloud models.');
    });

    it('says a document was refused because Document search is off, in the UI words', () => {
        const error = new ApiError('Server sentence', 409, 'Server sentence', 'features_documents_off');

        expect(requestErrorParam(error)).toEqual({ ref: 'docs.offInFeatures' });
        expect(requestErrorText(error)).toBe('The document library is turned off under Settings › Abilities › Features.');
    });

    it('translates the backend line for a key a provider did not accept, keeping the provider name', () => {
        const detail = 'Fireworks AI did not accept that key (no models were discovered). Check the key and try again.';
        const error = new ApiError(detail, 422, detail, null);

        expect(requestErrorParam(error)).toEqual({ ref: 'request.keyRefused', params: { name: 'Fireworks AI' } });
        expect(requestErrorText(error)).toBe(detail);
    });

    it('translates the connect-path key refusal, keeping the provider name', () => {
        const detail = 'Fireworks AI rejected the key. Check it and try again.';
        const error = new ApiError(detail, 422, detail, null);
        expect(requestErrorParam(error)).toEqual({ ref: 'request.keyRejected', params: { name: 'Fireworks AI' } });
        expect(requestErrorText(error)).toBe(detail);
    });

    it('calls both key refusals fixable, and a server failure or a dropped connection not', () => {
        const added = 'Venice did not accept that key (no models were discovered). Check the key and try again.';
        const connect = 'Fireworks AI rejected the key. Check it and try again.';
        expect(isKeyRefusal(new ApiError(added, 422, added, null))).toBe(true);
        expect(isKeyRefusal(new ApiError(connect, 422, connect, null))).toBe(true);
        expect(isKeyRefusal(new ApiError('Server error', 500, 'Server error', null))).toBe(false);
        expect(isKeyRefusal(new TypeError('Failed to fetch'))).toBe(false);
    });
});

describe('undo refusals', () => {
    it.each([
        [403, 'undo_outside_folders', 'changes.undoOutsideFolders', true],
        [403, 'undo_force_on_pc', 'changes.undoForceOnPc', true],
        [409, 'undo_unsafe_record', 'changes.undoUnsafeRecord', true],
    ] as const)('maps %i %s to %s', (status, reason, key, fixable) => {
        const error = new ApiError('raw', status, 'raw', reason);
        expect(requestErrorParam(error)).toEqual(key === 'changes.undoUnsafeRecord' ? { ref: key, params: { review: { ref: 'changes.label' } } } : { ref: key });
        expect(requestErrorText(error)).not.toBe('raw');
        expect(isUndoFixable(error)).toBe(fixable);
    });

    it('leaves a conflict to its own handling', () => {
        const error = new ApiError('raw', 409, 'raw', 'conflict');
        expect(isUndoFixable(error)).toBe(false);
        expect(requestErrorParam(error)).toBe('raw');
    });
});
