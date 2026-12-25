// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment } from 'react';
import { useT } from '../i18n/useT';
import { calendarFacts, calendarWhen } from '../utils/calendarApproval.core';
import { IsolatedRuns, LtrValue } from './IsolatedRuns';

export {
    CALENDAR_WRITE_TOOLS,
    markStrayDirection,
    noticeText,
    unseen,
    unseenCode,
    unseenCommand,
    unseenStrict,
    unseenWith,
    visibleCode,
    visibleCommand,
    visibleName,
    visibleStrict,
    visibleText,
    visibleWith,
} from '../utils/calendarApproval.core';

function Name({ value }: { value: string }) {
    return <bdi dir="auto"><IsolatedRuns text={value} style="prose" /></bdi>;
}

/** Says that the event holds characters that don't show. */
export function CalendarUnseen({ tool, args }: { tool: string; args: Record<string, unknown> }) {
    const t = useT();
    const { unseenNote } = calendarFacts(tool, args, t);
    return unseenNote ? <p className="perm-card-risk" role="note" data-testid="perm-calendar-unseen">{unseenNote}</p> : null;
}

/** The title, time, account and people a calendar approval turns on, with no click needed. */
export function CalendarApproval({ tool, args, warned = true }: { tool: string; args: Record<string, unknown>; warned?: boolean }) {
    const t = useT();
    const { rows, peopleLabel, people } = calendarFacts(tool, args, t);
    return (
        <>
        <dl className="perm-card-facts" data-testid="perm-calendar">
            {rows.map(({ label, value }) => (
                <Fragment key={label}>
                    <dt>{label}</dt>
                    <dd>
                        {value.kind === 'text' ? (value.dir ? <LtrValue text={value.text} /> : <Name value={value.text} />) : <When when={value.when} />}
                    </dd>
                </Fragment>
            ))}
            <dt>{peopleLabel}</dt>
            <dd>
                {people.length > 0 && (
                    <div className="perm-card-people">
                        {people.map((person) => <Name key={person} value={person} />)}
                    </div>
                )}
            </dd>
        </dl>
        {warned && <CalendarUnseen tool={tool} args={args} />}
        </>
    );
}

function When({ when }: { when: ReturnType<typeof calendarWhen> }) {
    const t = useT();
    if (when.raw !== undefined) return <LtrValue text={when.raw} />;
    return <><bdi dir="auto">{when.text}</bdi>{when.allDay ? ` (${t('permission.calendar.allDay')})` : null}</>;
}
