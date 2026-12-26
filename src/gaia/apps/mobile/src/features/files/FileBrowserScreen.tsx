// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { isolate, translateDraw } from '@webui/i18n/registry';
import { formatTimestamp } from '@webui/utils/documentLibrary.core';
import { formatSize } from '@webui/utils/format';
import { isExtensionSupported } from '@webui/utils/uploadErrors.core';
import { heldImagesOf, heldImagesText } from '@webui/utils/heldImages';

import type { FileEntry, QuickLink } from '@/api/client.types';
import { GaiaApiError, GaiaConsentDeclinedError } from '@/api/errors';
import { useAddPcFiles, useBrowseFiles, useLoadGate, useSearchFiles, useSetupPreflight } from '@/data';
import { NeedsPc } from '@/features/pairing/NeedsPc';
import { describeHttpFailure, useDirection, useT, timeWords } from '@/i18n/useT';
import {
    ActionSheet,
    Badge,
    Button,
    Chip,
    Collapse,
    EmptyState,
    Icon,
    IconButton,
    List,
    TitleBar,
    ListRow,
    ListSkeleton,
    Notice,
    Pressable,
    Row,
    Screen,
    ScrollFade,
    SearchField,
    Stack,
    Text,
    useTheme,
} from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import { ArrowUp, Brain, Check, ChevronDown, ChevronRight, Code, Eye, File, FileText, Folder, House, Monitor, Download, Table, X } from '@/ui/icons';
import type { LucideIcon } from '@/ui/icons';
import { joinLines } from '@/ui/text/catalogForms';

import { partlyAdded } from '../cloud-consent/partlyAdded';
import { FieldLine } from '../states/FieldLine';
import { askPrompt, breadcrumbs, canAct, emptyKey, FILE_TYPE_FILTERS, folderName, QUICK_LINK_LABELS, searchScopeText, visibleEntries } from './fileBrowserModel';

const QUICK_LINK_ICONS: Record<string, LucideIcon> = { home: House, desktop: Monitor, documents: FileText, download: Download };

function fileIcon(entry: { type: string; extension?: string | null }): LucideIcon {
    if (entry.type === 'folder') return Folder;
    const ext = (entry.extension || '').toLowerCase();
    if (['.csv', '.xlsx', '.xls', '.tsv'].includes(ext)) return Table;
    if (['.py', '.js', '.ts', '.java', '.c', '.cpp', '.go', '.rs'].includes(ext)) return Code;
    if (['.pdf', '.doc', '.docx', '.txt', '.md'].includes(ext)) return FileText;
    return File;
}

function extensionOf(entry: { name: string; extension?: string | null }): string {
    return entry.extension || (entry.name.includes('.') ? `.${entry.name.split('.').pop()?.toLowerCase()}` : '');
}

interface Item {
    name: string;
    path: string;
    type: 'file' | 'folder';
    size: number;
    extension: string;
    modified: string;
}

function CheckBox({ checked, disabled }: { checked: boolean; disabled: boolean }) {
    const { colors } = useTheme();
    return (
        <View
            style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                borderWidth: 1.5,
                alignItems: 'center',
                justifyContent: 'center',
                borderColor: checked ? colors.accentSolid : colors.border,
                backgroundColor: checked ? colors.accentSolid : 'transparent',
                opacity: disabled ? 0.4 : 1,
            }}
        >
            {checked ? <Icon icon={Check} size="sm" tone="onAccent" /> : null}
        </View>
    );
}

export interface FileBrowserScreenProps {
    // The chat the files are added to; away from the PC it also names the folders the PC shows.
    chatId: string;
    onClose: () => void;
    // Opens a file's preview screen.
    onPreview?: (path: string) => void;
    // Sends the question into the chat the files were added to; false when that chat isn't open.
    onAsk?: (prompt: string) => boolean;
    // Where the browser opens, for the dev gallery's scenes.
    initial?: { path?: string; search?: string; selected?: string[]; ask?: boolean };
}

export function FileBrowserScreen({ chatId, onClose, onPreview, onAsk, initial }: FileBrowserScreenProps) {
    const t = useT();
    const uiRtl = useDirection() === 'rtl';
    const narrow = useWindowDimensions().width < 360;
    const preflight = useSetupPreflight();
    const pcIsMac = /^(mac|darwin)/i.test(preflight.data?.os ?? '');

    const [path, setPath] = useState<string | undefined>(initial?.path);
    const [text, setText] = useState(initial?.search ?? '');
    const [emptySearch, setEmptySearch] = useState(false);
    const [submitted, setSubmitted] = useState<string | null>(initial?.search ?? null);
    const [typeFilter, setTypeFilter] = useState('');
    const [filterOpen, setFilterOpen] = useState(false);
    const [showHidden, setShowHidden] = useState(false);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(initial?.selected));
    const [quickLinks, setQuickLinks] = useState<QuickLink[]>([]);
    const [result, setResult] = useState<{ tone: 'success' | 'danger' | 'warning' | 'info'; message: string; detail?: string } | null>(null);

    const browse = useBrowseFiles(chatId, path);
    const search = useSearchFiles(chatId, submitted, typeFilter);
    const add = useAddPcFiles();
    const searching = submitted !== null;
    const gate = useLoadGate([searching ? search : browse]);

    // The links stay while a folder loads or a search runs, so they are kept from the last listing that had some.
    const listedLinks = browse.data?.quick_links;
    if (listedLinks && listedLinks.length > 0 && listedLinks !== quickLinks) setQuickLinks(listedLinks);

    const denied = path && browse.error instanceof GaiaApiError && browse.error.body?.status === 'os_denied' ? folderName(path) : null;
    const failure = gate.phase === 'failed' && !denied ? describeHttpFailure(gate.error, t) : null;
    const currentPath = browse.data?.current_path ?? path ?? '';
    const parentPath = browse.data?.parent_path ?? null;

    const entries: FileEntry[] = browse.data?.entries ?? [];
    const shown = visibleEntries(entries, showHidden);
    const items: Item[] = searching
        ? (search.data?.results ?? []).map((r): Item => ({ name: r.name, path: r.path, type: 'file' as const, size: r.size, extension: r.extension || '', modified: r.modified || '' }))
        : shown.map((e): Item => ({ name: e.name, path: e.path, type: e.type === 'folder' ? 'folder' : 'file', size: e.size ?? 0, extension: e.extension ?? '', modified: e.modified ?? '' }));
    const chosen = items.filter((i) => i.type === 'file' && selected.has(i.path)).map((i) => i.path);
    const loading = gate.phase === 'loading';
    const failed = failure;

    const open = (next: string) => {
        setPath(next);
        setSubmitted(null);
        setText('');
        setSelected(new Set());
        setResult(null);
    };
    const runSearch = () => {
        if (text.trim()) setSubmitted(text.trim());
        else setEmptySearch(true);
    };
    const leaveSearch = () => {
        setSubmitted(null);
        setText('');
    };
    const toggle = (p: string) =>
        setSelected((prev) => {
            const next = new Set(prev);
            if (!next.delete(p)) next.add(p);
            return next;
        });

    const addSelected = (ask: boolean) => {
        setResult(null);
        add.mutate(
            { paths: chosen, chatId },
            {
                onSuccess: ({ added, unreadable, failures }) => {
                    const bad = unreadable.length + failures.length;
                    const canceled = failures.filter((f) => f.error instanceof GaiaConsentDeclinedError);
                    if (canceled.length > 0) {
                        // The model can change partway: a Cancel then stops only the files that hadn't gone yet, and asks nothing.
                        const all = canceled.length === bad && added.length === 0;
                        const inLibrary = [...added, ...failures.flatMap((f) => f.document ?? [])].map((d) => d.filename);
                        const left = [...unreadable.map((d) => d.filename), ...failures.filter((f) => !f.document).map((f) => folderName(f.path))];
                        setResult({ tone: 'info', message: all ? t('mobileApp.cloudConsent.fileStopped') : partlyAdded(t, inLibrary, left) });
                        setSelected(new Set(canceled.map((f) => f.path)));
                        return;
                    }
                    const held = bad === 1 ? heldImagesOf(unreadable[0]) : null;
                    if (held && added.length === 0) {
                        setResult({ tone: 'info', message: heldImagesText(held, t) });
                        return;
                    }
                    if (ask) {
                        if (added.length === 0) {
                            setResult({ tone: 'danger', message: t('fileBrowser.addedWithFailures', { added: 0, failed: bad }) });
                            return;
                        }
                        const names = added.map((d) => d.filename);
                        if (bad > 0) setResult({ tone: 'danger', message: t.plural('fileBrowser.someFailed', bad) });
                        if (onAsk?.(askPrompt(names, t))) setSelected(new Set());
                        else setResult({ tone: 'danger', message: t('mobileApp.files.askNoChat') });
                    } else if (bad > 0) {
                        setResult({ tone: 'danger', message: t('fileBrowser.addedWithFailures', { added: added.length, failed: bad }) });
                    } else {
                        setResult({ tone: 'success', message: t.plural('fileBrowser.added', added.length) });
                        setSelected(new Set());
                    }
                },
                onError: (e) => {
                    const f = describeHttpFailure(e, t);
                    setResult({ tone: 'danger', message: f.text, detail: f.detail });
                },
            },
        );
    };

    const autoAsked = useRef(false);
    useEffect(() => {
        if (!initial?.ask || autoAsked.current || chosen.length === 0) return;
        autoAsked.current = true;
        addSelected(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chosen.length]);

    const largeText = useLargeText();
    const crumbs = breadcrumbs(currentPath);
    // A long path keeps its last two folders; the head folds into one "…" that opens the folder just above them, dropped on a narrow screen to leave the two names room.
    const shownCrumbs: { label: string; path: string; collapsed?: boolean }[] =
        crumbs.length > 3 ? [{ label: crumbs[crumbs.length - 3]!.label, path: crumbs[crumbs.length - 3]!.path, collapsed: true }, ...crumbs.slice(-2)].slice(narrow ? 1 : 0) : crumbs;
    const filterLabel = t(FILE_TYPE_FILTERS.find((f) => f.value === typeFilter)?.label ?? 'fileBrowser.filter.all');
    const scope = search.data?.searched_locations ?? [];
    const scopeText = searchScopeText(scope, t);

    const notice = result ? <Notice tone={result.tone} role="note" message={result.message} detail={result.detail} onDismiss={() => setResult(null)} /> : null;
    const hint = (
        <Text role="caption" tone="secondary">
            {add.isPending ? t.plural('fileBrowser.adding', chosen.length) : chosen.length > 0 ? t.plural('fileBrowser.selected', chosen.length) : t('fileBrowser.selectHint')}
        </Text>
    );
    const actions = (
        <>
            <Button label={t('fileBrowser.askGaia')} icon={Brain} variant="primary" full disabled={!canAct(chosen.length, add.isPending)} onPress={() => addSelected(true)} />
            <Button label={t('fileBrowser.addToLibrary')} variant="secondary" full disabled={!canAct(chosen.length, add.isPending)} onPress={() => addSelected(false)} />
        </>
    );
    const controls = (
        <Stack gap="sm" paddingX="lg" paddingY="sm">
            {quickLinks.length > 0 ? (
                <ScrollFade showsHorizontalScrollIndicator={false} testID="file-quick-links">
                    <Row gap="sm">
                        {quickLinks.map((link) => (
                            <Chip
                                key={link.path}
                                label={QUICK_LINK_LABELS[link.icon ?? ''] ? t(QUICK_LINK_LABELS[link.icon ?? '']) : link.name}
                                icon={QUICK_LINK_ICONS[link.icon ?? ''] ?? Folder}
                                onPress={() => open(link.path)}
                            />
                        ))}
                    </Row>
                </ScrollFade>
            ) : null}
            <SearchField
                value={text}
                onChangeText={(v) => {
                    setText(v);
                    if (!v) setSubmitted(null);
                }}
                placeholder={t.bare('fileBrowser.searchPlaceholder')}
                accessibilityLabel={t('fileBrowser.searchAria')}
                onSubmitEditing={runSearch}
            />
            <FieldLine message={emptySearch && !text.trim() ? t('mobileApp.files.typeName') : undefined} />
            <Row gap="sm">
                <Button label={filterLabel} iconEnd={ChevronDown} testID="file-type-filter" accessibilityLabel={`${t('fileBrowser.typeFilter')}: ${filterLabel}`} onPress={() => setFilterOpen(true)} />
            </Row>
            {searching ? (
                <Stack gap="xs">
                    {search.data ? <Text role="label" weight="medium">{t.plural('fileBrowser.found', search.data.results.length, { query: submitted ?? '' })}</Text> : null}
                    {scopeText ? (
                        <Text role="caption" tone="secondary">
                            {scopeText}
                        </Text>
                    ) : null}
                    {search.data?.truncated ? <Text role="caption" tone="warning">{t('fileBrowser.searchStopped')}</Text> : null}
                    <Row>
                        <Button label={t('fileBrowser.backToBrowsing')} variant="ghost" onPress={leaveSearch} />
                    </Row>
                </Stack>
            ) : (
                <Stack gap="xs">
                    <Row gap="xs" wrap={largeText}>
                        {/* At large text the path gets its own line, so the buttons don't squeeze a folder name apart. */}
                        <View style={largeText ? { width: '100%' } : { flex: 1 }}>
                            <View style={{ minWidth: 0, overflow: 'hidden', flexDirection: 'row', justifyContent: uiRtl ? 'flex-end' : 'flex-start' }} testID="file-breadcrumbs">
                                {/* At large text a crumb that doesn't fit takes the next line instead of being squeezed. */}
                                <View style={{ flexDirection: 'row', flexWrap: largeText ? 'wrap' : 'nowrap', alignItems: 'center', gap: 4, direction: 'ltr', flexShrink: 1, minWidth: 0 }}>
                                    {shownCrumbs.map((crumb, i) => (
                                        <View key={crumb.path} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, direction: 'ltr', flexShrink: crumb.collapsed ? 0 : 1, maxWidth: '100%', minWidth: 0, overflow: 'hidden' }}>
                                            {i > 0 ? (
                                                <View style={{ flexShrink: 0 }}>
                                                    <Icon icon={ChevronRight} size="sm" tone="muted" fixed />
                                                </View>
                                            ) : null}
                                            <View style={{ flexShrink: 1, minWidth: 0 }}>
                                            <Pressable inline accessibilityLabel={crumb.label} onPress={() => open(crumb.path)}>
                                                <Text role="label" dir="ltr" numberOfLines={1} tone={i === shownCrumbs.length - 1 ? 'primary' : 'secondary'}>
                                                    {crumb.collapsed ? '…' : crumb.label}
                                                </Text>
                                            </Pressable>
                                            </View>
                                        </View>
                                    ))}
                                </View>
                            </View>
                        </View>
                        {parentPath ? (
                            <View style={{ flexShrink: 0 }}>
                                <IconButton icon={ArrowUp} variant="outlined" label={t('fileBrowser.goUp')} onPress={() => open(parentPath)} />
                            </View>
                        ) : null}
                        <View style={{ flexShrink: 0 }}>
                            <Chip label={t('fileBrowser.showHidden')} icon={Eye} iconOnly={narrow} role="checkbox" selected={showHidden} onPress={() => setShowHidden(!showHidden)} testID="file-show-hidden" />
                        </View>
                    </Row>
                </Stack>
            )}
            {denied ? <Notice tone="danger" message={t(pcIsMac ? 'fileBrowser.deniedMac' : 'fileBrowser.denied', { name: denied })} /> : null}
            {failed ? <Notice tone="danger" message={failed.text} detail={failed.detail} action={{ label: t('docs.loadRetry'), onPress: gate.retry }} /> : null}
        </Stack>
    );
    const states = (
        <>
            {loading && items.length === 0 ? <ListSkeleton rows={4} label={t('fileBrowser.loading')} /> : null}
            {gate.phase === 'noPc' ? <NeedsPc /> : null}
            {gate.phase !== 'noPc' && !loading && !failed && !denied && items.length === 0 ? <EmptyState title={t(emptyKey(searching, entries.length - shown.length))} /> : null}
        </>
    );
    const listProps = {
        data: items,
        keyExtractor: (i: Item) => i.path,
        accessibilityLabel: t('fileBrowser.title'),
        renderItem: ({ item }: { item: Item }) => {
            const isFolder = item.type === 'folder';
            const ext = extensionOf(item);
            const unsupported = !isFolder && ext !== '' && !isExtensionSupported(ext);
            const picked = selected.has(item.path);
            const when = item.modified ? formatTimestamp(item.modified, timeWords(t)) : '';
            const reason = narrow ? joinLines([t.bare('fileBrowser.notIndexable'), t('fileBrowser.notIndexableTitle')], ' · ') : t('fileBrowser.notIndexableTitle');
            const subtitle = [isFolder ? '' : isolate(formatSize(item.size), 'ltr'), when].filter(Boolean).join(' · ');
            return (
                <ListRow
                    title={item.name}
                    titleEllipsize="middle"
                    titleLines={largeText ? 2 : 1}
                    titleFolder={isFolder}
                    // At large text the name takes the row's whole width, with the marks and the button under it.
                    wideTitle
                    subtitle={unsupported ? reason : subtitle}
                    subtitleLines={unsupported ? 3 : 1}
                    subtitleTone={unsupported && narrow ? 'warning' : undefined}
                    selected={picked}
                    accessibilityLabel={isFolder ? item.name : unsupported ? [t('fileBrowser.selectAria', { name: item.name }), reason].join(', ') : t('fileBrowser.selectAria', { name: item.name })}
                    onPress={isFolder ? () => open(item.path) : unsupported ? () => setResult({ tone: 'warning', message: t('mobileApp.files.cantAdd', { name: isolate(item.name, 'ltr') }) }) : () => toggle(item.path)}
                    leading={
                        isFolder ? (
                            <Icon icon={fileIcon(item)} size="md" tone="accent" />
                        ) : (
                            <Row gap="sm">
                                <CheckBox checked={picked} disabled={unsupported} />
                                <Icon icon={fileIcon(item)} size="md" tone="secondary" />
                            </Row>
                        )
                    }
                    trailing={
                        isFolder ? (
                            <Icon icon={ChevronRight} size="sm" tone="muted" />
                        ) : (
                            <Row gap="xs">
                                {unsupported && !narrow ? <Badge label={t.bare('fileBrowser.notIndexable')} accessibilityLabel={t('fileBrowser.notIndexable')} tone="warning" /> : null}
                                {onPreview ? <IconButton icon={Eye} label={t('fileBrowser.previewAria', { name: item.name })} onPress={() => onPreview(item.path)} /> : null}
                            </Row>
                        )
                    }
                />
            );
        },
    };

    return (
        <Screen
            header={
                <Stack paddingX="lg" paddingY="sm">
                    <TitleBar end={<IconButton icon={X} label={t('fileBrowser.close')} onPress={onClose} />}>
                        <Text role="title" weight="semibold" numberOfLines={1}>
                            {translateDraw(t.locale, 'fileBrowser.title')}
                        </Text>
                    </TitleBar>
                </Stack>
            }
            footer={
                // At large text the hint scrolls with the list, and the buttons are pinned only while they have something to act on.
                largeText ? (
                    <>
                        {notice ? <Stack paddingX="lg" paddingY="sm">{notice}</Stack> : null}
                        <Collapse show={chosen.length > 0}>
                            <Stack gap="sm" paddingX="lg" paddingY="sm" testID="files-pinned-actions">
                                {actions}
                            </Stack>
                        </Collapse>
                    </>
                ) : (
                    <Stack gap="sm">
                        {notice}
                        {hint}
                        {actions}
                    </Stack>
                )
            }
            footerBleed={largeText}
        >
            {largeText ? (
                // One list in every state, so the search field keeps its focus as results come and go.
                <List
                    {...listProps}
                    keyboardShouldPersistTaps="handled"
                    ListHeaderComponent={
                        <>
                            <Stack paddingX="lg" paddingY="sm">{hint}</Stack>
                            {controls}
                            {states}
                        </>
                    }
                    // The two sets close and open together, so the list keeps its place.
                    ListFooterComponent={
                        <Collapse show={chosen.length === 0}>
                            <Stack gap="sm" paddingX="lg" paddingY="sm">
                                {actions}
                            </Stack>
                        </Collapse>
                    }
                />
            ) : (
                <>
                    {controls}
                    {states}
                    {items.length > 0 ? <List {...listProps} /> : null}
                </>
            )}
            <ActionSheet
                open={filterOpen}
                onClose={() => setFilterOpen(false)}
                title={t('fileBrowser.typeFilter')}
                actions={FILE_TYPE_FILTERS.map((f) => ({ label: t(f.label), icon: f.value === typeFilter ? Check : undefined, onPress: () => setTypeFilter(f.value) }))}
            />
        </Screen>
    );
}
