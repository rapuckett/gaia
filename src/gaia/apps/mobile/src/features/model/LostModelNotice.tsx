// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { lostModelTextJoined } from '@webui/utils/lostModel';

import type { ActiveModel } from '@/api/client.types';
import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';
import { Button, Notice, Row } from '@/ui';

export interface LostModelNoticeProps {
    active: ActiveModel & { lost: NonNullable<ActiveModel['lost']> };
    /** Opens the model sheet; without it the notice stands where models are already listed. */
    onPick?: () => void;
    /** Runs before either button acts. */
    onUse?: () => void;
    onDismiss?: () => void;
    testID?: string;
}

/** The model is gone: what happened, and the ways out the phone has. Never says where it ran. */
export function LostModelNotice({ active, onPick, onUse, onDismiss, testID }: LostModelNoticeProps) {
    const t = useT();
    const { lost } = active;
    const connect = lost.reason_code === 'provider_gone' || lost.reason_code === 'not_found';
    const reconnect = () => {
        onUse?.();
        // A provider with no tab of its own is added again.
        const tab = active.provider === 'local' ? '+add' : active.provider;
        openSettings('model', tab === '+add' ? 'add-provider' : 'cloud-key', undefined, undefined, tab);
    };
    return (
        <Notice tone="warning" role="status" message={lostModelTextJoined(t, lost)} onDismiss={onDismiss} dismissLabel={t('banner.dismiss')} testID={testID}>
            {onPick || connect ? (
                <Row gap="sm" wrap stack>
                    {onPick ? <Button variant="secondary" label={t('setup.test.chooseAnother')} onPress={() => { onUse?.(); onPick(); }} testID="lost-model-pick" /> : null}
                    {connect ? (
                        <Button
                            variant="secondary"
                            label={lost.reason_code === 'provider_gone' && lost.provider_name ? t('model.lost.reconnect', { provider: lost.provider_name }) : t('model.lost.connect')}
                            onPress={reconnect}
                            testID="lost-model-connect"
                        />
                    ) : null}
                </Row>
            ) : null}
        </Notice>
    );
}

export const isLost = (active: ActiveModel | undefined): active is LostModelNoticeProps['active'] => !!active?.lost;
