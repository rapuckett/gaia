// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { askAgainUnanswered } from '@/data/askAgain';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Notice, Presence } from '@/ui';

/** A read the PC answered with a failure, and Try again, which shows it is asking. */
export function ReadFailed({ error, testID }: { error: unknown; testID?: string }) {
    const t = useT();
    const queryClient = useQueryClient();
    const [asking, setAsking] = useState(false);
    const failure = describeHttpFailure(error, t);
    return (
        <Presence show kind="height">
            <Notice
                tone="danger"
                message={failure.text}
                detail={failure.detail}
                action={{
                    label: t('msg.tryAgain'),
                    busy: asking,
                    onPress: () => {
                        setAsking(true);
                        void askAgainUnanswered(queryClient).finally(() => setAsking(false));
                    },
                }}
                testID={testID}
            />
        </Presence>
    );
}
