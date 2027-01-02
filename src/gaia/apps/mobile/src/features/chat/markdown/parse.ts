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
