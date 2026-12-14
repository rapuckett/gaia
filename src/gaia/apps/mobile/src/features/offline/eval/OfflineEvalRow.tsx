// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';

import { useT } from '@/i18n/useT';
import { Card, Icon, ListRow } from '@/ui';
import { ChevronRight } from '@/ui/icons';

/** Settings › Developer, under the offline engine's card: opens the eval runner, which has its own screen because a run takes hours. */
export function OfflineEvalRow() {
    const t = useT();
    const router = useRouter();
    return (
        <Card padding="none">
            <ListRow
                title={t('mobileApp.dev.offlineEval.row')}
                trailing={<Icon icon={ChevronRight} size="sm" tone="muted" />}
                onPress={() => router.push('/offline-eval')}
                testID="developer-offline-eval"
            />
        </Card>
    );
}
