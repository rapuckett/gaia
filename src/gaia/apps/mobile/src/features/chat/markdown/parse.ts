// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { PhrasingContent, Root, RootContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { cleanToolCallContent } from '@webui/utils/toolCallContent';
import { normalizeMathDelimiters } from '@webui/utils/mathDelimiters';
import remarkDunderNames from '@webui/utils/remarkDunderNames';
import { remarkShowHidden, untangle } from '@webui/utils/tangledMarkdown';
import remarkWindowsPaths from '@webui/utils/remarkWindowsPaths';
import { remarkDocumentBreaks, remarkSoftBreaks } from '@webui/utils/remarkSoftBreaks';

// The same plugins, in the same order, as the web UI's answer renderer. Single dollars are money ("$5 and $10"); normalizeMathDelimiters turns real maths into `$$`.
const answerProcessor = unified().use(remarkParse).use(remarkGfm).use(remarkMath, { singleDollarTextMath: false }).use(remarkDunderNames).use(remarkWindowsPaths).use(remarkSoftBreaks);
// A file's own wrap width decides which newlines are line breaks, as in the web document pane.
const fileProcessor = unified().use(remarkParse).use(remarkGfm).use(remarkMath, { singleDollarTextMath: false }).use(remarkDunderNames).use(remarkWindowsPaths).use(remarkDocumentBreaks);
const formattingProcessor = unified().use(remarkParse).use(remarkGfm).use(remarkDunderNames).use(remarkWindowsPaths).use(remarkSoftBreaks);

/** The answer's Markdown tree, after the tool-call JSON and think tags are cleaned out; with `math`, formulas are `math` and `inlineMath` nodes. */
export function parseAnswer(text: string, streaming: boolean, math = true, file = false): Root {
    const cleaned = cleanToolCallContent(text, streaming);
    const processor = file && math ? fileProcessor : math ? answerProcessor : formattingProcessor;
    const written = math ? normalizeMathDelimiters(cleaned) : cleaned;
    // Text the parser would take seconds on, or overflow on, has its marks hidden while it is parsed.
    const source = untangle(written);
    const tree = processor.runSync(processor.parse(source), { value: source }) as Root;
    if (source !== written) remarkShowHidden()(tree as Parameters<ReturnType<typeof remarkShowHidden>>[0]);
    return tree;
}

/** A link or footnote definition changes text far above it, and a bare CR ends a line the cut below doesn't see. */
const NEEDS_WHOLE = /\]:|\r/;

/** Where the last blocks that later text could still change begin: how many blocks come before, and their length in *source*. */
function closedBlocks(source: string, blocks: readonly RootContent[]): { count: number; end: number } | null {
    for (let count = blocks.length - 1; count > 0; count--) {
        const before = blocks[count - 1]!;
        const from = blocks[count]!.position?.start.offset;
        const beforeEnd = before.position?.end.offset;
        if (from === undefined || beforeEnd === undefined) return null;
        const end = source.lastIndexOf('\n', from - 1) + 1;
        // A first line still being written can turn into more of the block above it: "#" into "#tag", "2" into "2.".
        const firstLine = source.indexOf('\n', end);
        // A table is one only once its second row is whole: "|---|" may still get a column too many.
        const lineWritten = firstLine >= 0 && (blocks[count]!.type !== 'table' || source.includes('\n', firstLine + 1));
        const apart = before.type !== 'list' && /\n[ \t]*\n/.test(source.slice(beforeEnd, end));
        if (lineWritten || apart) return { count, end };
    }
    return null;
}

/** `parseAnswer` for one answer as it streams in: blocks that later text can't change are parsed once and stay the same objects. */
export function createStreamParser(): (text: string) => Root {
    let last = '';
    let closed = '';
    let blocks: RootContent[] = [];
    return (text) => {
        const written = normalizeMathDelimiters(cleanToolCallContent(text, true));
        const source = untangle(written);
        if (source !== written || NEEDS_WHOLE.test(source)) return parseAnswer(text, true);
        // Cleaning can rewrite lines after the cut, and what they were decided where it is.
        if (!source.startsWith(last.slice(0, last.lastIndexOf('\n') + 1))) {
            closed = '';
            blocks = [];
        }
        last = source;
        const rest = source.slice(closed.length);
        const tree = answerProcessor.runSync(answerProcessor.parse(rest), { value: rest }) as Root;
        const children = [...blocks, ...tree.children];
        const cut = closedBlocks(rest, tree.children);
        if (cut) {
            closed += rest.slice(0, cut.end);
            blocks = children.slice(0, blocks.length + cut.count);
        }
        return { ...tree, children };
    };
}

function formattingInline(nodes: PhrasingContent[]): PhrasingContent[] {
    return nodes.flatMap((node): PhrasingContent[] => {
        switch (node.type) {
            case 'link':
            case 'linkReference':
            case 'delete':
                return formattingInline(node.children);
            case 'image':
            case 'imageReference':
            case 'footnoteReference':
                return [];
            case 'html':
                return [{ type: 'text', value: node.value }];
            case 'strong':
            case 'emphasis':
                return [{ ...node, children: formattingInline(node.children) }];
            case 'text':
            case 'inlineCode':
            case 'break':
                return [node];
            default:
                // Only allowed types pass, so a new mdast type can't slip a link through.
                return [];
        }
    });
}

function formattingBlocks(nodes: RootContent[]): RootContent[] {
    return nodes.flatMap((node): RootContent[] => {
        switch (node.type) {
            case 'paragraph':
                return [{ ...node, children: formattingInline(node.children) }];
            case 'heading':
                return [{ type: 'paragraph', children: formattingInline(node.children) }];
            case 'html':
                return [{ type: 'paragraph', children: [{ type: 'text', value: node.value }] }];
            case 'blockquote':
                return formattingBlocks(node.children);
            case 'table':
                return node.children.map((row) => ({
                    type: 'paragraph' as const,
                    children: formattingInline(row.children.flatMap((cell, i) => [...(i > 0 ? [{ type: 'text' as const, value: ' | ' }] : []), ...cell.children])),
                }));
            case 'list':
                return [
                    {
                        ...node,
                        children: node.children.map((item) => ({ ...item, checked: null, children: formattingBlocks(item.children) as typeof item.children })),
                    },
                ];
            case 'code':
                return [node];
            default:
                return [];
        }
    });
}

/** The formatting-only tree: paragraphs, emphasis, strong, inline code, lists and code blocks. Links, images and headings are unwrapped here, and HTML becomes literal text. */
export function parseFormatting(text: string): Root {
    const tree = parseAnswer(text, false, false);
    return { ...tree, children: formattingBlocks(tree.children) };
}
