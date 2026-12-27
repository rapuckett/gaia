// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '../i18n/useT';
import { useChatStore } from '../stores/chatStore';
import { openVisionSettingText } from '../utils/heldImages';
import { IdRuns } from './IdRuns';

/** The images a run GAIA did on its own left out, and the way to what decides: the setting, or the file in Documents. `note` has its file names marked by `markLtr`. */
export function UnreadImagesNotice({ note, setting, documents }: { note: string; setting: boolean; documents: boolean }) {
    const t = useT();
    if (!note) return null;
    const open = () => {
        const { setShowSchedules, setShowMemoryDashboard, jumpToSetting } = useChatStore.getState();
        // Either window would cover Settings.
        setShowSchedules(false);
        setShowMemoryDashboard(false);
        jumpToSetting({ section: 'images', target: '#vision-model' });
    };
    return (
        <div className="app-notice is-warning unread-images-notice" role="note">
            <span><IdRuns text={note} /></span>
            {documents && (
                <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); useChatStore.getState().setShowDocLibrary(true); }}>
                    {t('unreadImages.openDocuments')}
                </button>
            )}
            {setting && (
                <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); open(); }}>
                    {openVisionSettingText(t)}
                </button>
            )}
        </div>
    );
}
