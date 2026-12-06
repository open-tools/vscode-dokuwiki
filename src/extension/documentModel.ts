import type * as vscode from 'vscode';
import { extractOutline, normalizeLineEnds, parse, type Call, type Outline, type WikiConfig } from '../parser';

/** A parsed document with its outline and an offset-to-line index. */
export interface ParsedDocument {
    /** The parser calls. */
    calls: Call[];
    /** Headings, links and foldable blocks. */
    outline: Outline;
    /** Offsets at which the lines of the normalised text start. */
    lineStarts: number[];
}

/** Parse results by document, reused while version and configuration are unchanged. */
const cache = new WeakMap<vscode.TextDocument, { version: number; config: WikiConfig; parsed: ParsedDocument }>();

/**
 * Parses a document, reusing the previous result if the document and the
 * wiki configuration have not changed.
 *
 * @param document The document.
 * @param config The wiki configuration.
 * @returns The parse result.
 */
export function parseDocument(document: vscode.TextDocument, config: WikiConfig): ParsedDocument {
    const cached = cache.get(document);
    if (cached && cached.version === document.version && cached.config === config) {
        return cached.parsed;
    }
    const text = normalizeLineEnds(document.getText());
    const calls = parse(text, config);
    const parsed: ParsedDocument = { calls, outline: extractOutline(calls, text), lineStarts: lineStarts(text) };
    cache.set(document, { version: document.version, config, parsed });
    return parsed;
}

/**
 * Finds the start offsets of all lines.
 *
 * @param text The normalised text.
 * @returns The offsets, starting with 0.
 */
export function lineStarts(text: string): number[] {
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
        starts.push(i + 1);
    }
    return starts;
}

/**
 * Returns the zero-based line of an offset in the normalised text. Because
 * normalisation only changes line ends, it is also the line in the document.
 *
 * @param starts The line start offsets.
 * @param offset The offset.
 * @returns The line number.
 */
export function lineOf(starts: number[], offset: number): number {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (starts[mid] <= offset) {
            low = mid;
        } else {
            high = mid - 1;
        }
    }
    return low;
}
