// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { PhrasingContent, Root, RootContent } from 'mdast';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { buildCitationIndex, type LibraryDoc } from '@webui/utils/citations';
import { isolate } from '@webui/i18n/registry';
import { useDirection, useT } from '@/i18n/useT';
import { openPcFile } from '@/features/files/openPcFile';
import { useFileScope } from '@/features/files/scopeContext';
import { contentDir, Divider, Icon, Notice, NumberMarker, Row, ScrollFade, Stack, Surface, Text, useTheme } from '@/ui';
import { Check, Square } from '@/ui/icons';
import { dirProp } from '@/platform/dirProp';
import { ForcedDirection } from '@/ui/text/ForcedDirection';
import { lineHeightOf } from '@/ui/text/Text';

import { CodeBlock } from './CodeBlock';
import { Caret, plainText, renderInline, spokenParts, type InlineContext, type SpokenLink } from './inline';
import { BlockFormula, lineHeightForFormulas, MATH_SCALE, splitOwnLineFormulas, type MathContext } from './math/MathFormula';
import { hasMath, mathRenderer } from './math/mathRenderer';
import { createStreamParser, parseAnswer, parseFormatting } from './parse';
import { useThrottledText } from './useStreamingText';

const STREAM_PARSE_MS = 80;
const NO_DOCS: readonly LibraryDoc[] = [];

export interface MarkdownProps {
    text: string;
    /** 'formatting' is for agent-supplied text: no links, images, headings, citations or path links. */
    variant?: 'answer' | 'formatting';
    streaming?: boolean;
    /** The text is a document's file: lines it wrapped at its margin join, as in the web document pane. */
    file?: boolean;
    documents?: LibraryDoc[];
    /** Library notices the server sent with the answer, shown under it. */
    notes?: string[];
    /** Replaces opening the cited file in the app's preview. */
    onOpenCitation?: (doc: LibraryDoc, page?: number) => void;
}

interface RenderContext extends InlineContext {
    uiDir: 'ltr' | 'rtl';
    streaming: boolean;
    /** The person's text size, as a multiple of the default. */
    fontScale: number;
    /** The card surface a table sits on, for its edge fades. */
    cardColor: string;
}

type Dir = 'ltr' | 'rtl';

function inline(node: { children: PhrasingContent[] }, ctx: RenderContext, key: string, caret = false): ReactNode[] {
    const out = renderInline(node.children, ctx, `${key}.`);
    if (caret) out.push(<Caret key={`${key}.caret`} />);
    return out;
}

function renderTable(node: Extract<RootContent, { type: 'table' }>, ctx: RenderContext, key: string): ReactNode {
    const dir: Dir = contentDir(plainText(node.children[0] ?? { children: [] }), ctx.uiDir);
    const columns = Math.max(0, ...node.children.map((row) => row.children.length));
    // Column by column, so each column is as wide as its widest cell and cells never wrap.
    return (
        <Surface tone="card" radius="md" border key={key}>
            <View style={{ direction: dir }} {...dirProp(dir)}>
                <ScrollFade
                    background={ctx.cardColor}
                    showsHorizontalScrollIndicator={false}
                    nestedScrollEnabled
                    style={{ direction: dir }}
                    contentContainerStyle={{ direction: dir }}
                    testID={`${key}-table`}
                >
                    <ForcedDirection.Provider value={dir === 'ltr' ? 'ltr' : null}>
                        <Row dir={dir} align="stretch">
                            {Array.from({ length: columns }, (_, c) => (
                                <Stack key={c}>
                                    {node.children.map((row, r) => {
                                        const cell = row.children[c];
                                        return (
                                            <Stack key={r}>
                                                {r > 0 && <Divider />}
                                                <Stack paddingX="md" paddingY="sm">
                                                    <Text role="ui" weight={r === 0 ? 'semibold' : undefined} dir={dir} align={dir}>
                                                        {cell ? inline(cell, ctx, `${key}.${r}.${c}`) : ' '}
                                                    </Text>
                                                </Stack>
                                            </Stack>
                                        );
                                    })}
                                </Stack>
                            ))}
                        </Row>
                    </ForcedDirection.Provider>
                </ScrollFade>
            </View>
        </Surface>
    );
}

function renderList(node: Extract<RootContent, { type: 'list' }>, ctx: RenderContext, key: string): ReactNode {
    const dir: Dir = contentDir(plainText(node), ctx.uiDir);
    const first = node.start ?? 1;
    return (
        <Stack key={key} gap="xs" dir={dir}>
            {node.children.map((item, i) => {
                const checked = item.checked;
                const marker =
                    checked === null || checked === undefined ? (
                        node.ordered ? <NumberMarker role="prose" suffix>{isolate(`${first + i}.`, 'ltr')}</NumberMarker> : <Text role="prose">•</Text>
                    ) : (
                        <Icon icon={checked ? Check : Square} size="sm" tone={checked ? 'accent' : 'muted'} />
                    );
                const itemDir: Dir = contentDir(plainText(item), ctx.uiDir);
                return (
                    <ForcedDirection.Provider key={i} value={itemDir === ctx.uiDir ? null : itemDir}>
                        <Row gap="sm" align="start" dir={itemDir}>
                            {marker}
                            <Stack flex={1} gap="xs">
                                {renderBlocks(item.children, ctx, `${key}.${i}`)}
                            </Stack>
                        </Row>
                    </ForcedDirection.Provider>
                );
            })}
        </Stack>
    );
}

/**
 * A paragraph with formulas and links, as one element: iOS can neither read a formula inside text nor reach it, so
 * the paragraph reads with each formula's TeX in place, and each link is an action on it.
 */
function spokenWithLinks(text: ReactNode, label: string, links: SpokenLink[], ctx: RenderContext, key: string): ReactNode {
    const actions = links.map((link, i) => ({ name: `link${i}`, label: ctx.t('citation.openLink', { text: link.text }) }));
    return (
        <View
            key={key}
            accessible
            accessibilityRole="text"
            accessibilityLabel={label}
            accessibilityActions={actions}
            onAccessibilityAction={(e) => links[actions.findIndex((a) => a.name === e.nativeEvent.actionName)]?.open()}
        >
            {text}
        </View>
    );
}

/** A heading's spoken label when it holds a formula and no link. */
function headingLabel(content: ReactNode): string | undefined {
    const spoken = spokenParts(content);
    return spoken && spoken.links.length === 0 ? spoken.label : undefined;
}

function renderBlock(node: RootContent, ctx: RenderContext, key: string, caret = false): ReactNode {
    switch (node.type) {
        case 'paragraph': {
            const dir = contentDir(plainText(node), ctx.uiDir);
            const runs = splitOwnLineFormulas(node.children, ctx.math);
            const prose = (children: PhrasingContent[], runKey: string, withCaret: boolean) => {
                const room = lineHeightForFormulas(children, ctx.math);
                const runCtx = room === null ? ctx : { ...ctx, math: { ...ctx.math, line: { ...ctx.math.line, height: room } } };
                const content = inline({ children }, runCtx, runKey, withCaret);
                const spoken = spokenParts(content);
                const text = (
                    <Text
                        key={runKey}
                        role="prose"
                        selectable
                        dir={dir}
                        align={dir}
                        minLineHeight={room === null ? undefined : room / ctx.fontScale}
                        overflowVisible={hasMath({ type: 'paragraph', children })}
                        accessibilityLabel={spoken && spoken.links.length === 0 ? spoken.label : undefined}
                    >
                        {content}
                    </Text>
                );
                return spoken && spoken.links.length > 0 ? spokenWithLinks(text, spoken.label, spoken.links, ctx, runKey) : text;
            };
            if (runs.length === 1 && runs[0].kind === 'text') return prose(runs[0].nodes, key, caret);
            return (
                <Stack key={key} gap="xs">
                    {runs.map((run, i) =>
                        run.kind === 'formula' ? (
                            <BlockFormula key={`${key}.${i}`} tex={run.tex} math={ctx.math} display={false} />
                        ) : (
                            prose(run.nodes, `${key}.${i}`, caret && i === runs.length - 1)
                        ),
                    )}
                </Stack>
            );
        }
        case 'math':
            return <BlockFormula key={key} tex={node.value} math={ctx.math} display streaming={ctx.streaming} />;
        case 'heading': {
            const dir = contentDir(plainText(node), ctx.uiDir);
            const role = node.depth === 1 ? 'title' : node.depth === 2 ? 'body' : 'ui';
            const content = inline(node, ctx, key, caret);
            return (
                <Text key={key} role={role} weight="semibold" selectable dir={dir} align={dir} accessibilityRole="header" accessibilityLabel={headingLabel(content)}>
                    {content}
                </Text>
            );
        }
        case 'list':
            return renderList(node, ctx, key);
        case 'blockquote':
            return (
                <Row key={key} gap="md" align="stretch" dir={contentDir(plainText(node), ctx.uiDir)}>
                    <Divider vertical />
                    <Stack flex={1} gap="sm">
                        {renderBlocks(node.children, ctx, key)}
                    </Stack>
                </Row>
            );
        case 'thematicBreak':
            return <Divider key={key} />;
        case 'code':
            return <CodeBlock key={key} lang={node.lang ?? ''} code={node.value} streaming={ctx.streaming} />;
        case 'table':
            return renderTable(node, ctx, key);
        default:
            // Raw HTML, definitions and footnotes: nothing a phone should run or show.
            return null;
    }
}

interface BlockProps {
    node: RootContent;
    ctx: RenderContext;
    id: string;
    caret: boolean;
}

/** A node's content; its position only says where its part of the text was cut. */
const contentOf = (node: RootContent) => JSON.stringify(node, (key, value: unknown) => (key === 'position' ? undefined : value));

/** Each parse makes new nodes, so a block is compared by content: a growing answer redraws only the blocks that changed. */
const Block = memo(
    function Block({ node, ctx, id, caret }: BlockProps) {
        return renderBlock(node, ctx, id, caret);
    },
    (a, b) => a.ctx === b.ctx && a.id === b.id && a.caret === b.caret && (a.node === b.node || contentOf(a.node) === contentOf(b.node)),
);

function renderBlocks(nodes: RootContent[], ctx: RenderContext, keyBase: string, caretOnLast = false): ReactNode[] {
    return nodes.map((node, i) => {
        const id = `${keyBase}b${i}`;
        return <Block key={id} node={node} ctx={ctx} id={id} caret={caretOnLast && i === nodes.length - 1 && (node.type === 'paragraph' || node.type === 'heading')} />;
    });
}

function endsInline(tree: Root): boolean {
    const last = tree.children[tree.children.length - 1];
    return last?.type === 'paragraph' || last?.type === 'heading';
}

/** Opens a cited library file in the app's preview, at its page; none where no chat is in scope. */
function useOpenCitation(sessionId: string | null): (doc: LibraryDoc, page?: number) => void {
    return useCallback(
        (doc: LibraryDoc, page?: number) => {
            openPcFile({ docId: doc.id, name: doc.filename, ...(page ? { page } : {}) }, sessionId);
        },
        [sessionId],
    );
}

/** An assistant answer as native Markdown: the same parser and rules as the web UI's answer. */
export function Markdown({ text, ...rest }: MarkdownProps) {
    // The formatting variant ignores streaming, documents, notes and onOpenCitation.
    const streaming = !!rest.streaming && rest.variant !== 'formatting';
    return <MarkdownText {...rest} streaming={streaming} shown={useThrottledText(text, streaming, STREAM_PARSE_MS)} />;
}

/** Skips its render while `shown` stands still, however often new text arrives. */
const MarkdownText = memo(function MarkdownText({ shown, variant = 'answer', streaming = false, file = false, documents = NO_DOCS as LibraryDoc[], notes, onOpenCitation }: Omit<MarkdownProps, 'text'> & { shown: string }) {
    const formatting = variant === 'formatting';
    const t = useT();
    const sessionId = useFileScope();
    const openCitation = useOpenCitation(sessionId);
    const uiDir = useDirection();
    const [parseStream] = useState(createStreamParser);
    const tree = useMemo(() => {
        if (formatting) return parseFormatting(shown);
        // The ended answer is parsed whole.
        return streaming && !file ? parseStream(shown) : parseAnswer(shown, streaming, true, file);
    }, [shown, streaming, formatting, file, parseStream]);
    const index = useMemo(() => buildCitationIndex(formatting ? NO_DOCS : documents), [documents, formatting]);
    const needsMath = useMemo(() => hasMath(tree), [tree]);
    const renderer = mathRenderer(needsMath);
    const { colors, type } = useTheme();
    const { fontScale } = useWindowDimensions();
    const [columnWidth, setColumnWidth] = useState(0);
    const open = formatting ? undefined : (onOpenCitation ?? (sessionId ? openCitation : undefined));
    const scope = formatting ? null : sessionId;
    const ctx = useMemo((): RenderContext => {
        const line = { fontSize: type.prose * fontScale, height: lineHeightOf(type.prose, 'prose', uiDir === 'rtl') * fontScale };
        const math: MathContext = { renderer, size: type.prose * fontScale * MATH_SCALE, color: colors.textPrimary, columnWidth, line };
        return { index, t, onOpenCitation: open, sessionId: scope, uiDir, streaming, math, fontScale, cardColor: colors.bgCard };
    }, [index, t, open, scope, uiDir, streaming, renderer, type.prose, colors.textPrimary, colors.bgCard, columnWidth, fontScale]);
    const caretInline = streaming && endsInline(tree);

    const answer = (
        <Stack gap="md">
            {renderBlocks(tree.children, ctx, 'm', caretInline)}
            {streaming && !caretInline && (
                <Text role="prose">
                    <Caret />
                </Text>
            )}
            {!formatting && notes && notes.length > 0 && (
                <Stack gap="sm">
                    {notes.map((note, i) => (
                        <Notice key={`${i}-${note}`} tone="info" role="note" message={note} />
                    ))}
                </Stack>
            )}
        </Stack>
    );
    // Only an answer with formulas measures its column, to know which ones are too wide for a line.
    if (!needsMath) return answer;
    return <View onLayout={(e) => setColumnWidth(e.nativeEvent.layout.width)}>{answer}</View>;
});
