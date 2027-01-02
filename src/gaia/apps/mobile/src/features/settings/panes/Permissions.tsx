// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { isMessageKey, isolate, type MessageKey } from '@webui/i18n/registry';
import { visibleStrict } from '@webui/utils/calendarApproval.core';
import { ENDPOINTS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { useDeviceRefused } from '@/api/routeAccess';
import type { DefaultPermissionMode, PermissionMode, SavedGrant, SessionPermissions } from '@/api/client.types';
import { useAllPermissions, useLoadGate, usePermissionActions, useSessions } from '@/data';
import { STARTS_IN_FULL_ACCESS } from '@/features/new-chat/useStartMode';
import { UndoBar, useUndo } from '@/features/undo';
import { LoadGateView } from '@/features/states/LoadGateView';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { ActionSheet, AnimatedRow, AnimatedRows, Badge, Button, Card, Disclosure, Divider, IconButton, ListSkeleton, Ltr, Notice, PRESSABLE_MIN_SIZE, Presence, Pressable, Row, SegmentedControl, Sheet, SmallButton, Spinner, Stack, Text, useTheme, LockGroup, LockBox, LockReason, useLockable, type Locked } from '@/ui';
import { Ellipsis } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Dev scenes only: opens the full-access confirm sheet on arrival. */
export const SeedConfirmFullAccess = createContext(false);

/** The mode new chats start in, each with what it means for them. Never Workspace: it covers one chat's own folders, as on the PC. */
/** The held item for Remove all; no saved grant's key looks like this. */
const ALL_SAVED = '\u0000all-saved';

const DEFAULT_MODES: { mode: DefaultPermissionMode; label: MessageKey; hint: MessageKey }[] = [
    { mode: 'ask', label: 'env.ask', hint: 'settings.permissions.off' },
    { mode: 'auto', label: 'env.auto', hint: 'settings.permissions.autoOn' },
    { mode: 'full_access', label: 'perm.full', hint: 'settings.permissions.on' },
];

const MODE_LABEL: Record<PermissionMode, MessageKey> = { ask: 'perm.ask', auto: 'perm.auto', workspace: 'perm.workspace', full_access: 'perm.full' };
const TURN_OFF_ID: Record<PermissionMode, string> = { ask: 'perm-chat-turn-off-full', auto: 'perm-chat-turn-off-auto', workspace: 'perm-chat-turn-off-workspace', full_access: 'perm-chat-turn-off-full' };
const TURN_OFF: Record<PermissionMode, MessageKey> = { ask: 'settings.permissions.turnOff', auto: 'settings.permissions.turnOffAuto', workspace: 'settings.permissions.turnOffWorkspace', full_access: 'settings.permissions.turnOff' };

/** A grant's key starts with its tool (`run_shell_command:ls`, `run_python`); no key for that tool means no kind line. */
function grantKindKey(key: string) {
    const kind = `mobileApp.permissions.kind.${key.split(':', 1)[0]}`;
    return isMessageKey(kind) ? kind : null;
}

/** "Allowed in every chat": each saved answer with its Remove, and Remove all past one, as on the PC. */
function SavedGrants({ saved, refused, onRemove, onRemoveOne, undoBar }: { undoBar: ReactNode; saved: SavedGrant[]; refused: boolean; onRemove(): void; onRemoveOne(grant: SavedGrant): void }) {
    const pc = useNeedsPc();
    const t = useT();
    const { space } = useTheme();
    return (
        <Card padding="lg" testID="saved-grants">
            <Stack gap="sm">
                <Text role="ui" weight="medium" accessibilityRole="header">{t('settings.permissions.saved')}</Text>
                <Text role="caption" tone="muted">{t(saved.length ? 'settings.permissions.savedLede' : 'settings.permissions.savedNone')}</Text>
                {undoBar}
                <AnimatedRows style={{ gap: space.sm }}>
                    {saved.map((g, i) => (
                        <AnimatedRow key={g.key}>
                            <Stack gap="xs">
                                <Divider />
                                <Row gap="sm" align="start">
                                    {/* A long path wraps anywhere inside this column; Remove keeps its width beside it. */}
                                    <View style={{ flex: 1, minWidth: 0 }} testID={`saved-grant-label-${i}`}>
                                        <Text role="caption" mono><Ltr>{visibleStrict(g.label)}</Ltr></Text>
                                    </View>
                                    {refused ? null : (
                                        <View style={{ flexShrink: 0 }} testID={`saved-grant-remove-slot-${i}`}>
                                            <SmallButton locked={pc}
                                                label={t.bare('settings.permissions.remove')}
                                                accessibilityLabel={t('settings.permissions.removeAria', { name: visibleStrict(g.label) })}
                                                onPress={() => onRemoveOne(g)}
                                                testID={`saved-grant-remove-${i}`}
                                            />
                                        </View>
                                    )}
                                </Row>
                            </Stack>
                        </AnimatedRow>
                    ))}
                </AnimatedRows>
                {refused ? (
                    saved.length ? <PcOnlyNotice testID="saved-grants-pc-only" /> : null
                ) : saved.length > 1 ? (
                    <SmallButton locked={pc} label={t.bare('settings.permissions.removeAll')} accessibilityLabel={t('settings.permissions.removeAll')} onPress={() => onRemove()} testID="saved-grants-remove-all" />
                ) : null}
            </Stack>
        </Card>
    );
}

/** What the chosen start mode means, and where a phone chat differs from it. */
function StartHint({ mode }: { mode: DefaultPermissionMode }) {
    const t = useT();
    return (
        <View>
            <Text role="caption" tone="muted">{t(DEFAULT_MODES.find((m) => m.mode === mode)!.hint)}</Text>
            <Presence show={mode === 'full_access' && !STARTS_IN_FULL_ACCESS} kind="height">
                <Stack paddingY="xs">
                    <Text role="caption" tone="muted" testID="permissions-phone-start">{t('mobileApp.settings.permissionsPhoneStart')}</Text>
                </Stack>
            </Presence>
        </View>
    );
}

/** Settings > Permissions: the default mode for new chats, the answers allowed in every chat, and every chat holding full access or "always allow" grants. */
export default function Permissions() {
    const pc = useNeedsPc();
    const t = useT();
    const all = useAllPermissions();
    const gate = useLoadGate([all]);
    const sessions = useSessions();
    const { setDefault, setChatMode, revoke, removeSaved } = usePermissionActions();
    const defaultRefused = useDeviceRefused('PUT', ENDPOINTS.chatPermissionsDefault);
    const savedRouteRefused = useDeviceRefused('DELETE', ENDPOINTS.chatPermissionsSaved);
    const [savedPcOnly, setSavedPcOnly] = useState(false);
    const [confirming, setConfirming] = useState(useContext(SeedConfirmFullAccess));
    const [error, setError] = useState<{ text: string; detail?: string; info?: boolean } | null>(null);
    const [howOpen, setHowOpen] = useState(false);
    const [chatsOpen, setChatsOpen] = useState(true);
    const [menuFor, setMenuFor] = useState<SessionPermissions | null>(null);
    const [revokedAll, setRevokedAll] = useState(false);

    useEffect(() => {
        if (!revokedAll) return undefined;
        // iOS ignores live regions, so the confirmation is spoken explicitly there.
        if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(t('settings.permissions.revokedAll'));
        const timer = setTimeout(() => setRevokedAll(false), 4000);
        return () => clearTimeout(timer);
    }, [revokedAll, t]);

    const fail = (err: unknown) => setError(err instanceof GaiaApiError && err.status === 403 ? { text: t('mobileApp.settings.pcOnly'), info: true } : describeHttpFailure(err, t));
    const run = (pending: Promise<unknown>, onDone?: () => void) => {
        setError(null);
        setRevokedAll(false);
        pending.then(() => onDone?.(), fail);
    };

    // Full access turns on only from the confirm sheet; Auto and Ask save at once, as on the PC.
    const choose = (mode: DefaultPermissionMode) => {
        if (mode === defaultMode || setDefault.isPending) return;
        if (mode === 'full_access') setConfirming(true);
        else run(setDefault.mutateAsync(mode));
    };

    const titleOf = (id: string) => sessions.data?.sessions.find((s) => s.id === id)?.title ?? id;
    const defaultMode = all.data?.default_mode ?? null;
    const rows = all.data?.sessions ?? [];
    const saved = all.data?.saved ?? [];
    // The PC takes a removal only from itself or a device it allowed; refused, the list stays and says so.
    // A removal is sent only when its hold ends; Undo just cancels, so what comes back is exactly what was there.
    const mutateSaved = removeSaved.mutateAsync;
    const dropSaved = useCallback(
        (key: string) =>
            mutateSaved({ key: key === ALL_SAVED ? undefined : key }).then(undefined, (err: unknown) => {
                if (!isPcRefusal(err)) throw err;
                setSavedPcOnly(true);
            }),
        [mutateSaved],
    );
    const savedRemoval = useUndo<string>({ commit: dropSaved });
    const visibleSaved = savedRemoval.hidden.includes(ALL_SAVED) ? [] : saved.filter((g) => !savedRemoval.hidden.includes(g.key));
    const removeSavedGrant = () => {
        setError(null);
        setRevokedAll(false);
        savedRemoval.defer(ALL_SAVED, t.plural('mobileApp.undo.grantsRemoved', visibleSaved.length, { n: String(visibleSaved.length) }));
    };
    const removeOne = (g: SavedGrant) => {
        setError(null);
        setRevokedAll(false);
        savedRemoval.defer(g.key, t('mobileApp.undo.grantRemoved', { grant: isolate(visibleStrict(g.label), 'ltr') }));
    };

    return (
        <SettingsAnchor name="pane">
            <Stack gap="lg" paddingX="lg" paddingY="md">
                <Text role="ui" tone="secondary">{t('settings.permissions.lede')}</Text>
                <Disclosure title={t('settings.model.howItWorks')} open={howOpen} onToggle={() => setHowOpen((v) => !v)}>
                    <Text role="caption" tone="muted">{t('settings.permissions.perChat')}</Text>
                </Disclosure>

                <Card padding="lg">
                    <Stack gap="sm">
                        <Row gap="sm">
                            <Text role="ui" weight="medium">{t('settings.permissions.startIn')}</Text>
                            {setDefault.isPending ? <Spinner size="sm" /> : null}
                        </Row>
                        {defaultRefused ? (
                            <>
                                {defaultMode === null ? null : <StartHint mode={defaultMode} />}
                                <PcOnlyNotice testID="permissions-default-pc-only" />
                            </>
                        ) : (
                            defaultMode === null ? null : (
                                <>
                                    <SegmentedControl locked={pc}
                                        options={DEFAULT_MODES.map((m) => ({ value: m.mode, label: t.bare(m.label), accessibilityLabel: t(m.label), disabled: setDefault.isPending && setDefault.variables !== m.mode }))}
                                        value={defaultMode}
                                        onChange={(v) => choose(v as DefaultPermissionMode)}
                                        accessibilityLabel={t('settings.permissions.startIn')}
                                        testID="permissions-default-mode"
                                    />
                                    <StartHint mode={defaultMode} />
                                </>
                            )
                        )}
                    </Stack>
                </Card>

                {all.data ? <SavedGrants saved={visibleSaved} refused={savedRouteRefused || savedPcOnly} onRemove={removeSavedGrant} onRemoveOne={removeOne} undoBar={<UndoBar undo={savedRemoval} failureKey="mobileApp.undo.removeFailed" testID="saved-undo-bar" />} /> : null}

                {error ? <Presence show kind="height"><Notice tone={error.info ? 'info' : 'danger'} message={error.text} detail={error.detail} testID="permissions-error" /></Presence> : null}
                {revokedAll ? <Presence show kind="height"><Notice tone="success" message={t('settings.permissions.revokedAll')} testID="permissions-revoked-all" /></Presence> : null}

                {all.isError && isPcRefusal(all.error) ? (
                    <PcOnlyNotice testID="permissions-pc-only" />
                ) : gate.phase !== 'ready' ? (
                    <LoadGateView gate={gate} skeleton={<ListSkeleton rows={2} />} />
                ) : rows.length === 0 ? (
                    // Said only when it is true: new chats start in Ask, and no answer is kept for every chat.
                    <Presence show={defaultMode === 'ask' && saved.length === 0}>
                        <Text role="caption" tone="muted">{t('settings.permissions.none')}</Text>
                    </Presence>
                ) : (
                    <Disclosure
                        title={t('settings.permissions.chats')}
                        open={chatsOpen}
                        onToggle={() => setChatsOpen((v) => !v)}
                        trailing={<Badge shape="pill" label={String(rows.length)} />}
                    >
                        <Stack gap="md">
                            {rows.map((r) => (
                                <Card key={r.session_id} padding="md">
                                    <LockGroup locked={pc}>
                                        <Stack gap="sm">
                                            <Row gap="sm">
                                                <Stack flex={1} gap="xs">
                                                    <Text role="label" weight="medium" dir="auto" numberOfLines={2}>{titleOf(r.session_id)}</Text>
                                                    <Row gap="sm" wrap>
                                                        <Badge label={t.bare(MODE_LABEL[r.mode])} accessibilityLabel={t(MODE_LABEL[r.mode])} tone={r.mode === 'full_access' ? 'warning' : 'neutral'} />
                                                        {r.mode !== 'ask' ? (
                                                            <SmallButton locked={pc}
                                                                label={t.bare(TURN_OFF[r.mode])}
                                                                accessibilityLabel={t(TURN_OFF[r.mode])}
                                                                testID={`perm-chat-turn-off-${r.session_id}`}
                                                                onPress={() => run(setChatMode.mutateAsync({ sessionId: r.session_id, mode: 'ask' }))}
                                                            />
                                                        ) : null}
                                                    </Row>
                                                </Stack>
                                                {r.mode !== 'ask' || r.grants.length > 1 ? (
                                                    <IconButton locked={pc}
                                                        icon={Ellipsis}
                                                        variant="ghost"
                                                        label={t('row.moreActions', { title: titleOf(r.session_id) })}
                                                        testID={`perm-chat-menu-${r.session_id}`}
                                                        onPress={() => setMenuFor(r)}
                                                    />
                                                ) : (
                                                    <View style={{ width: PRESSABLE_MIN_SIZE }} testID="permissions-row-menu-slot" />
                                                )}
                                            </Row>
                                            {r.grants.map((g, gi) => (
                                                <Stack key={g.key} gap="xs">
                                                    <Divider />
                                                    <Row gap="sm">
                                                        <Stack flex={1} gap="xs">
                                                            {grantKindKey(g.key) ? <Text role="caption" tone="muted">{t(grantKindKey(g.key)!)}</Text> : null}
                                                            <Text role="caption" mono numberOfLines={2}><Ltr>{g.label}</Ltr></Text>
                                                        </Stack>
                                                    <RevokeLink
                                                        locked={pc}
                                                        label={t.bare('settings.permissions.revoke')}
                                                        accessibilityLabel={t('settings.permissions.revokeAria', { name: g.label })}
                                                        onPress={() => run(revoke.mutateAsync({ sessionId: r.session_id, key: g.key }))}
                                                        testID={`perm-grant-revoke-${r.session_id}-${gi}`}
                                                    />
                                                    </Row>
                                                </Stack>
                                            ))}
                                        </Stack>
                                    </LockGroup>
                                </Card>
                            ))}
                        </Stack>
                    </Disclosure>
                )}
            </Stack>

            <Sheet
                open={confirming}
                onClose={() => setConfirming(false)}
                title={t('settings.permissions.fullAccess')}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc}
                            label={t('settings.permissions.turnOn')}
                            testID="perm-confirm"
                            variant="danger"
                            full
                            onPress={() => {
                                setConfirming(false);
                                run(setDefault.mutateAsync('full_access'));
                            }}
                        />
                        <Button label={t('settings.key.cancel')} variant="secondary" full onPress={() => setConfirming(false)} />
                    </Stack>
                }
            >
                <Text role="body">{t('mobileApp.settings.permissionsWarning')}</Text>
            </Sheet>

            <ActionSheet
                open={menuFor !== null}
                onClose={() => setMenuFor(null)}
                title={menuFor ? titleOf(menuFor.session_id) : undefined}
                actions={[
                    ...(menuFor && menuFor.mode !== 'ask'
                        ? [{ label: t(TURN_OFF[menuFor.mode]), testID: TURN_OFF_ID[menuFor.mode], locked: pc, onPress: () => run(setChatMode.mutateAsync({ sessionId: menuFor.session_id, mode: 'ask' })) }]
                        : []),
                    ...(menuFor && menuFor.grants.length > 1
                        ? [{ label: t('settings.permissions.revokeAll'), testID: 'perm-chat-revoke-all', destructive: true, locked: pc, onPress: () => run(revoke.mutateAsync({ sessionId: menuFor.session_id }), () => setRevokedAll(true)) }]
                        : []),
                ]}
            />
        </SettingsAnchor>
    );
}

function RevokeLink({ locked, label, accessibilityLabel, onPress, testID }: { locked: Locked; label: string; accessibilityLabel: string; onPress: () => void; testID: string }) {
    const lock = useLockable(locked);
    return (
        <LockBox locked={locked}>
            <Pressable
                onPress={() => (lock.held ? lock.press() : onPress())}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                accessibilityHint={lock.held ? locked.reason : undefined}
                locked={lock.held}
                dimmed={false}
                minSize={44}
                inline
                testID={testID}
            >
                <Text role="caption" weight="medium" tone="accent">{label}</Text>
            </Pressable>
            <LockReason reason={lock.shown?.reason ?? null} />
        </LockBox>
    );
}
