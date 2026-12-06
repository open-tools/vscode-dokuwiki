import type { TokenHandler } from './lexer';
import type { Call, LexerStateValue } from './types';

/**
 * Port of DokuWiki's `Handler` and its call writers / rewriters
 * (`inc/Parsing/Handler*`). Modes report calls through {@link Handler.addCall};
 * container modes temporarily install a rewriter that buffers their calls and
 * restructures them (lists, tables, footnotes, preformatted text) when the
 * container ends. {@link Block} finally inserts paragraphs.
 */

/** Something calls can be written to. */
export interface CallWriter {
    /**
     * Appends one call.
     *
     * @param call The call to append.
     */
    writeCall(call: Call): void;
    /**
     * Appends several calls.
     *
     * @param calls The calls to append, in order.
     */
    writeCalls(calls: Call[]): void;
    /** Flushes buffered calls at the end of the document. */
    finalise(): void;
}

/** Status flags shared between modes during one parse. */
export interface HandlerStatus {
    section: boolean;
    doublequote: number;
    footnote: boolean;
}

/** Handles the tokens of one mode. */
export interface ModeHandler {
    /**
     * Handles one token.
     *
     * @param match The token text.
     * @param state The token state.
     * @param pos Offset of the token.
     * @param handler The handler collecting the calls.
     * @returns `false` to abort lexing.
     */
    handle(match: string, state: LexerStateValue, pos: number, handler: Handler): boolean;
}

/** Writes calls straight into the handler's call list. */
class BaseCallWriter implements CallWriter {
    /**
     * @param handler The handler owning the call list.
     */
    public constructor(private readonly handler: Handler) {}

    /** @inheritdoc */
    public writeCall(call: Call): void {
        this.handler.calls.push(call);
    }

    /** @inheritdoc */
    public writeCalls(calls: Call[]): void {
        this.handler.calls.push(...calls);
    }

    /** @inheritdoc */
    public finalise(): void {
        // nothing buffered
    }
}

/** Collects the calls of the current parse; port of DokuWiki's `Handler`. */
export class Handler implements TokenHandler {
    public calls: Call[] = [];
    public status: HandlerStatus = { section: false, doublequote: 0, footnote: false };
    private callWriter: CallWriter = new BaseCallWriter(this);
    private readonly modes = new Map<string, ModeHandler>();
    private currentModeName = '';

    /**
     * Registers the handler of a mode.
     *
     * @param name The mode name.
     * @param mode The object handling the mode's tokens.
     */
    public registerMode(name: string, mode: ModeHandler): void {
        this.modes.set(name, mode);
    }

    /** Clears all state for a new parse. */
    public reset(): void {
        this.calls = [];
        this.status = { section: false, doublequote: 0, footnote: false };
        this.callWriter = new BaseCallWriter(this);
        this.currentModeName = '';
    }

    /** @returns The name of the mode whose token is being handled (before handler mapping). */
    public getModeName(): string {
        return this.currentModeName;
    }

    /** @inheritdoc */
    public handleToken(
        modeName: string,
        match: string,
        state: LexerStateValue,
        pos: number,
        originalModeName: string,
    ): boolean {
        this.currentModeName = originalModeName || modeName;
        const mode = this.modes.get(modeName);
        return mode ? mode.handle(match, state, pos, this) : false;
    }

    /**
     * Adds a call through the current call writer.
     *
     * @param name The call name.
     * @param args The call arguments.
     * @param pos Source offset of the call.
     */
    public addCall(name: string, args: unknown[], pos: number): void {
        this.callWriter.writeCall([name, args, pos]);
    }

    /** @returns The current call writer. */
    public getCallWriter(): CallWriter {
        return this.callWriter;
    }

    /**
     * Replaces the current call writer.
     *
     * @param writer The new call writer.
     */
    public setCallWriter(writer: CallWriter): void {
        this.callWriter = writer;
    }

    /**
     * Finishes the parse: flushes open rewriters, closes the last section and
     * inserts paragraphs.
     *
     * @returns The final call list.
     */
    public finalize(): Call[] {
        this.callWriter.finalise();
        if (this.status.section) {
            const last = this.calls[this.calls.length - 1];
            this.calls.push(['section_close', [], last ? last[2] : 0]);
        }
        this.calls = new Block().process(this.calls);
        return this.calls;
    }
}

/** Base class of the rewriters; port of DokuWiki's `AbstractRewriter`. */
abstract class AbstractRewriter implements CallWriter {
    public calls: Call[] = [];

    /**
     * @param callWriter The writer that receives the processed calls.
     */
    public constructor(protected readonly callWriter: CallWriter) {}

    /** @inheritdoc */
    public writeCall(call: Call): void {
        this.calls.push(call);
    }

    /** @inheritdoc */
    public writeCalls(calls: Call[]): void {
        this.calls.push(...calls);
    }

    /** @returns Name of the call that closes the container at the end of the document. */
    protected abstract getClosingCall(): string;

    /**
     * Processes the buffered calls and writes the result to the parent writer.
     *
     * @returns The parent writer, to be restored as current writer.
     */
    public abstract process(): CallWriter;

    /** @inheritdoc */
    public finalise(): void {
        const last = this.calls[this.calls.length - 1];
        this.writeCall([this.getClosingCall(), [], last ? last[2] : 0]);
        this.process();
        this.callWriter.finalise();
    }
}

/**
 * Wraps the buffered calls in one `nest` call, so paragraph processing does
 * not touch them (footnotes, quote content).
 */
export class Nest extends AbstractRewriter {
    /**
     * @param callWriter The writer that receives the `nest` call.
     * @param closingInstruction Call that closes the container at the end of the document.
     */
    public constructor(
        callWriter: CallWriter,
        private readonly closingInstruction = 'nest_close',
    ) {
        super(callWriter);
    }

    /** @inheritdoc */
    protected getClosingCall(): string {
        return this.closingInstruction;
    }

    /** @inheritdoc */
    public process(): CallWriter {
        const merged: Call[] = [];
        for (const call of this.calls) {
            const last = merged[merged.length - 1];
            if (last && call[0] === 'cdata' && last[0] === 'cdata') {
                last[1][0] = (last[1][0] as string) + (call[1][0] as string);
            } else if (call[0] !== 'eol') {
                merged.push(call);
            }
        }
        this.callWriter.writeCall(['nest', [merged], merged[0] ? merged[0][2] : 0]);
        return this.callWriter;
    }
}

/** Collects indented preformatted text into one `preformatted` call. */
export class Preformatted extends AbstractRewriter {
    private pos = 0;
    private text = '';

    /** @inheritdoc */
    protected getClosingCall(): string {
        return 'preformatted_end';
    }

    /** @inheritdoc */
    public process(): CallWriter {
        for (const call of this.calls) {
            switch (call[0]) {
                case 'preformatted_start':
                    this.pos = call[2];
                    break;
                case 'preformatted_newline':
                    this.text += '\n';
                    break;
                case 'preformatted_content':
                    this.text += call[1][0] as string;
                    break;
                case 'preformatted_end':
                    if (this.text.trim() !== '') {
                        this.callWriter.writeCall(['preformatted', [this.text.replace(/^\n+|\n+$/g, '')], this.pos]);
                    }
                    this.callWriter.writeCall(['eol', [], this.pos]);
                    this.callWriter.writeCall(['eol', [], this.pos]);
                    break;
            }
        }
        return this.callWriter;
    }
}

/** Entry of the list stack: type (`u`/`o`), depth, index of the open `listitem_open` call. */
type ListStackEntry = [type: string, depth: number, itemIndex: number];

/** Builds nested list structures; port of DokuWiki's `Lists` rewriter. */
export class Lists extends AbstractRewriter {
    private readonly listCalls: Call[] = [];
    private readonly listStack: ListStackEntry[] = [];
    private initialDepth = 0;

    /** @inheritdoc */
    protected getClosingCall(): string {
        return 'list_close';
    }

    /** @inheritdoc */
    public process(): CallWriter {
        for (const call of this.calls) {
            switch (call[0]) {
                case 'list_open':
                    this.handleListOpen(call);
                    break;
                case 'list_item':
                    this.handleListItem(call);
                    break;
                case 'list_close':
                    this.handleListClose(call);
                    break;
                default:
                    this.listCalls.push(call);
            }
        }
        this.callWriter.writeCalls(this.listCalls);
        return this.callWriter;
    }

    /**
     * Opens the outermost list.
     *
     * @param call The `list_open` call carrying the list marker.
     */
    private handleListOpen(call: Call): void {
        const { depth, type } = this.interpretSyntax(call[1][0] as string);
        this.initialDepth = depth;
        this.emitOpenList(type, depth, call[2]);
    }

    /**
     * Starts a new list item, opening or closing nested lists as needed.
     *
     * @param call The `list_item` call carrying the list marker.
     */
    private handleListItem(call: Call): void {
        const marker = this.interpretSyntax(call[1][0] as string);
        const { type } = marker;
        let { depth } = marker;
        let top = this.listStack[this.listStack.length - 1];
        const pos = call[2];
        if (depth < this.initialDepth) {
            depth = this.initialDepth;
        }
        if (depth === top[1]) {
            this.emitCloseItem(pos);
            if (type === top[0]) {
                this.emitOpenItem(depth, pos);
            } else {
                this.emitCloseList(pos);
                this.emitOpenList(type, depth, pos);
            }
        } else if (depth > top[1]) {
            this.listCalls.push(['listcontent_close', [], pos]);
            this.markCurrentItemAsNode();
            this.emitOpenList(type, depth, pos);
        } else {
            this.emitCloseItem(pos);
            this.emitCloseList(pos);
            while ((top = this.listStack[this.listStack.length - 1]) && top[1] > depth) {
                this.listCalls.push(['listitem_close', [], pos]);
                this.emitCloseList(pos);
            }
            depth = top[1];
            this.listCalls.push(['listitem_close', [], pos]);
            if (top[0] === type) {
                this.emitOpenItem(depth, pos);
            } else {
                this.emitCloseList(pos);
                this.emitOpenList(type, depth, pos);
            }
        }
    }

    /**
     * Closes all open items and lists.
     *
     * @param call The `list_close` call.
     */
    private handleListClose(call: Call): void {
        let first = true;
        while (this.listStack.length) {
            if (first) {
                this.listCalls.push(['listcontent_close', [], call[2]]);
                first = false;
            }
            this.listCalls.push(['listitem_close', [], call[2]]);
            this.emitCloseList(call[2]);
        }
    }

    /**
     * Emits a list opening with its first item.
     *
     * @param type List type, `u` (unordered) or `o` (ordered).
     * @param depth Indentation depth of the marker.
     * @param pos Source offset.
     */
    private emitOpenList(type: string, depth: number, pos: number): void {
        this.listCalls.push([`list${type}_open`, [], pos]);
        this.listCalls.push(['listitem_open', [this.level(depth)], pos]);
        this.listCalls.push(['listcontent_open', [], pos]);
        this.listStack.push([type, depth, this.listCalls.length - 2]);
    }

    /**
     * Emits a new item in the current list.
     *
     * @param depth Indentation depth of the marker.
     * @param pos Source offset.
     */
    private emitOpenItem(depth: number, pos: number): void {
        this.listCalls.push(['listitem_open', [this.level(depth)], pos]);
        this.listCalls.push(['listcontent_open', [], pos]);
        this.listStack[this.listStack.length - 1][2] = this.listCalls.length - 2;
    }

    /** Marks the current item as containing a nested list. */
    private markCurrentItemAsNode(): void {
        const top = this.listStack[this.listStack.length - 1];
        this.listCalls[top[2]][1][1] = 1;
    }

    /**
     * Emits the end of the current item.
     *
     * @param pos Source offset.
     */
    private emitCloseItem(pos: number): void {
        this.listCalls.push(['listcontent_close', [], pos]);
        this.listCalls.push(['listitem_close', [], pos]);
    }

    /**
     * Emits the end of the current list.
     *
     * @param pos Source offset.
     */
    private emitCloseList(pos: number): void {
        const top = this.listStack.pop() as ListStackEntry;
        this.listCalls.push([`list${top[0]}_close`, [], pos]);
    }

    /**
     * Converts a marker depth into the item level relative to the outer list.
     *
     * @param depth Indentation depth of the marker.
     * @returns The item level, at least 1.
     */
    private level(depth: number): number {
        return Math.max(1, depth - this.initialDepth + 1);
    }

    /**
     * Reads list type and depth from a list marker such as `\n    *`.
     *
     * @param match The matched marker.
     * @returns Depth (number of two-space indents + 1) and type.
     */
    private interpretSyntax(match: string): { depth: number; type: string } {
        const type = match.endsWith('*') ? 'u' : 'o';
        const depth = match.replace(/\t/g, '  ').split('  ').length;
        return { depth, type };
    }
}

/** Builds table structures with spans and alignment; port of DokuWiki's `Table` rewriter. */
export class Table extends AbstractRewriter {
    private tableCalls: Call[] = [];
    private maxCols = 0;
    private maxRows = 1;
    private currentCols = 0;
    private firstCell = false;
    private lastCellType = 'tablecell';
    private inTableHead = true;
    private currentRow: Record<string, number> = { tableheader: 0, tablecell: 0 };
    private countTableHeadRows = 0;

    /** @inheritdoc */
    protected getClosingCall(): string {
        return 'table_end';
    }

    /** @inheritdoc */
    public process(): CallWriter {
        for (const call of this.calls) {
            switch (call[0]) {
                case 'table_start':
                    this.tableCalls.push(['table_open', call[1], call[2]]);
                    this.tableCalls.push(['tablerow_open', [], call[2]]);
                    this.firstCell = true;
                    break;
                case 'table_row':
                    this.tableRowClose(call);
                    this.tableRowOpen(['tablerow_open', call[1], call[2]]);
                    break;
                case 'tableheader':
                case 'tablecell':
                    this.tableCell(call);
                    break;
                case 'table_end':
                    this.tableRowClose(call);
                    this.tableCalls.push(['table_close', call[1], call[2]]);
                    this.finalizeTable();
                    break;
                default:
                    this.tableCalls.push(call);
            }
        }
        this.callWriter.writeCalls(this.tableCalls);
        return this.callWriter;
    }

    /**
     * Starts a new row.
     *
     * @param call The `tablerow_open` call.
     */
    private tableRowOpen(call: Call): void {
        this.tableCalls.push(call);
        this.currentCols = 0;
        this.firstCell = true;
        this.lastCellType = 'tablecell';
        this.maxRows++;
        if (this.inTableHead) {
            this.currentRow = { tablecell: 0, tableheader: 0 };
        }
    }

    /**
     * Ends the current row, dropping the empty cell opened by the trailing separator.
     *
     * @param call The call that ends the row.
     */
    private tableRowClose(call: Call): void {
        if (this.inTableHead && (this.inTableHead = this.isTableHeadRow())) {
            this.countTableHeadRows++;
        }
        let discard: Call | undefined;
        while ((discard = this.tableCalls.pop())) {
            if (discard[0] === 'tablecell_open' || discard[0] === 'tableheader_open') {
                break;
            }
            if (this.currentRow[discard[0]]) {
                this.currentRow[discard[0]]--;
            }
        }
        this.tableCalls.push(['tablerow_close', [], call[2]]);
        if (this.currentCols > this.maxCols) {
            this.maxCols = this.currentCols;
        }
    }

    /** @returns Whether the current row qualifies as a header row. */
    private isTableHeadRow(): boolean {
        const td = this.currentRow.tablecell;
        const th = this.currentRow.tableheader;
        if (!th || td > 2) {
            return false;
        }
        return 2 * td <= th;
    }

    /**
     * Handles a cell separator: closes the previous cell and opens a new one.
     *
     * @param call The `tablecell` or `tableheader` call.
     */
    private tableCell(call: Call): void {
        if (this.inTableHead) {
            this.currentRow[call[0]]++;
        }
        if (!this.firstCell) {
            const lastCall = this.tableCalls[this.tableCalls.length - 1];
            if (lastCall[0] === 'tablecell_open' || lastCall[0] === 'tableheader_open') {
                this.tableCalls.push(['colspan', [], call[2]]);
            }
            this.tableCalls.push([`${this.lastCellType}_close`, [], call[2]]);
            this.tableCalls.push([`${call[0]}_open`, [1, null, 1], call[2]]);
            this.lastCellType = call[0];
        } else {
            this.tableCalls.push([`${call[0]}_open`, [1, null, 1], call[2]]);
            this.lastCellType = call[0];
            this.firstCell = false;
        }
        this.currentCols++;
    }

    /** Resolves spans, alignment and the table head, and merges character data. */
    private finalizeTable(): void {
        const calls = this.tableCalls;
        if (calls[0][0] === 'table_open') {
            const args = calls[0][1];
            const pos = args.shift();
            args.push(this.maxCols - 1, this.maxRows, pos);
        }
        let lastRow = 0;
        let lastCell = 0;
        const cellKey: number[][] = [];
        const toDelete = new Set<number>();
        if (this.inTableHead) {
            this.inTableHead = false;
            this.countTableHeadRows = 0;
        }
        let key = -1;
        while (++key < calls.length) {
            const call = calls[key];
            switch (call[0]) {
                case 'table_open':
                    if (this.countTableHeadRows) {
                        calls.splice(key + 1, 0, ['tablethead_open', [], call[2]]);
                    }
                    break;
                case 'tablerow_open':
                    lastRow++;
                    lastCell = 0;
                    break;
                case 'tablecell_open':
                case 'tableheader_open':
                    lastCell++;
                    (cellKey[lastRow] ??= [])[lastCell] = key;
                    break;
                case 'table_align': {
                    const prev = ['tablecell_open', 'tableheader_open'].includes(calls[key - 1][0]);
                    const next = ['tablecell_close', 'tableheader_close'].includes(calls[key + 1][0]);
                    if (prev && next) {
                        calls[key - 1][1][1] = 'left';
                    } else if (prev) {
                        calls[key - 1][1][1] = 'right';
                    } else if (next) {
                        const cell = calls[cellKey[lastRow][lastCell]];
                        cell[1][1] = cell[1][1] === 'right' ? 'center' : 'left';
                    }
                    call[0] = 'cdata';
                    break;
                }
                case 'colspan': {
                    calls[key - 1][1][0] = false;
                    for (let i = key - 2; i >= cellKey[lastRow][1]; i--) {
                        if (
                            (calls[i][0] === 'tablecell_open' || calls[i][0] === 'tableheader_open') &&
                            calls[i][1][0] !== false
                        ) {
                            calls[i][1][0] = (calls[i][1][0] as number) + 1;
                            break;
                        }
                    }
                    toDelete.add(key - 1).add(key).add(key + 1);
                    break;
                }
                case 'rowspan': {
                    if (calls[key - 1][0] === 'cdata') {
                        call[0] = 'cdata';
                        break;
                    }
                    let spanningCell: number | null = null;
                    if (!this.countTableHeadRows || lastRow - 1 !== this.countTableHeadRows) {
                        for (let i = lastRow - 1; i > 0; i--) {
                            const candidate = calls[cellKey[i]?.[lastCell]];
                            if (
                                candidate &&
                                (candidate[0] === 'tablecell_open' || candidate[0] === 'tableheader_open') &&
                                (candidate[1][2] as number) >= lastRow - i
                            ) {
                                spanningCell = i;
                                break;
                            }
                        }
                    }
                    if (spanningCell === null) {
                        call[0] = 'cdata';
                        call[1][0] = '';
                        break;
                    }
                    const spanning = calls[cellKey[spanningCell][lastCell]];
                    spanning[1][2] = (spanning[1][2] as number) + 1;
                    calls[key - 1][1][2] = false;
                    toDelete.add(key - 1).add(key).add(key + 1);
                    break;
                }
                case 'tablerow_close': {
                    const moreCalls: Call[] = [];
                    while (++lastCell < this.maxCols) {
                        moreCalls.push(['tablecell_open', [1, null, 1], call[2]]);
                        moreCalls.push(['cdata', [''], call[2]]);
                        moreCalls.push(['tablecell_close', [], call[2]]);
                    }
                    if (moreCalls.length) {
                        calls.splice(key, 0, ...moreCalls);
                        key += moreCalls.length;
                    }
                    if (this.countTableHeadRows === lastRow) {
                        calls.splice(key + 1, 0, ['tablethead_close', [], call[2]]);
                    }
                    break;
                }
            }
        }
        for (let i = 0; i < calls.length; i++) {
            if (calls[i][0] === 'cdata') {
                const first = i;
                i++;
                while (i < calls.length && calls[i][0] === 'cdata') {
                    calls[first][1][0] = (calls[first][1][0] as string) + (calls[i][1][0] as string);
                    toDelete.add(i);
                    i++;
                }
                i--;
            }
        }
        this.tableCalls = calls.filter((_, index) => !toDelete.has(index));
    }
}

/** Calls that must not be inside a paragraph: they close an open one. */
const BLOCK_OPEN = new Set([
    'header', 'listu_open', 'listo_open', 'listo_open_start', 'listitem_open', 'listcontent_open',
    'table_open', 'tablerow_open', 'tablecell_open', 'tableheader_open', 'tablethead_open', 'tabletbody_open',
    'tabletfoot_open', 'quote_open', 'code', 'file', 'hr', 'preformatted', 'rss', 'footnote_open',
]);

/** Calls after which a new paragraph may start. */
const BLOCK_CLOSE = new Set([
    'header', 'listu_close', 'listo_close', 'listitem_close', 'listcontent_close', 'table_close',
    'tablerow_close', 'tablecell_close', 'tableheader_close', 'tablethead_close', 'tabletbody_close',
    'tabletfoot_close', 'quote_close', 'code', 'file', 'hr', 'preformatted', 'rss', 'footnote_close',
]);

/** Inserts paragraphs based on line breaks; port of DokuWiki's `Block`. */
export class Block {
    private calls: Call[] = [];
    private skipEol = false;
    private inParagraph = false;
    private trimNextCdataLeft = false;
    /** The open paragraph's `p_open` call until its first content call sets its position. */
    private unplacedParagraph: Call | null = null;

    /**
     * Opens a paragraph unless one is open.
     *
     * @param pos Source offset.
     */
    private openParagraph(pos: number): void {
        if (this.inParagraph) {
            return;
        }
        this.unplacedParagraph = ['p_open', [], pos];
        this.calls.push(this.unplacedParagraph);
        this.inParagraph = true;
        this.skipEol = true;
        this.trimNextCdataLeft = true;
    }

    /**
     * Closes the open paragraph, removing it if it holds only whitespace.
     *
     * @param pos Source offset.
     */
    private closeParagraph(pos: number): void {
        if (!this.inParagraph) {
            return;
        }
        let content = '';
        let i = this.calls.length - 1;
        for (; i >= 0; i--) {
            const name = this.calls[i][0];
            if (name === 'p_open') {
                break;
            } else if (name === 'cdata') {
                content += this.calls[i][1][0] as string;
            } else {
                content = 'found markup';
                break;
            }
        }
        if (content.trim() === '') {
            this.calls.length = Math.max(0, i);
        } else {
            const last = this.calls[this.calls.length - 1];
            if (last[0] === 'cdata') {
                last[1][0] = (last[1][0] as string).replace(/\n+$/, '');
            }
            this.calls.push(['p_close', [], pos]);
        }
        this.inParagraph = false;
        this.unplacedParagraph = null;
        this.skipEol = true;
        this.trimNextCdataLeft = false;
    }

    /**
     * Appends a call, merging adjacent character data.
     *
     * @param call The call to append.
     */
    private addCall(call: Call): void {
        if (call[0] === 'cdata' && this.trimNextCdataLeft) {
            call = ['cdata', [(call[1][0] as string).replace(/^[ \t]+/, '')], call[2]];
        }
        this.trimNextCdataLeft = false;
        const last = this.calls[this.calls.length - 1];
        if (call[0] === 'cdata' && last && last[0] === 'cdata') {
            last[1][0] = (last[1][0] as string) + (call[1][0] as string);
        } else {
            this.calls.push(call);
        }
    }

    /**
     * Inserts paragraph calls and removes `eol` calls.
     *
     * @param calls The calls produced by the handler.
     * @returns The calls with paragraphs.
     */
    public process(calls: Call[]): Call[] {
        this.openParagraph(0);
        calls.forEach((call, key) => {
            const name = call[0];
            if (name === 'section_close' || name === 'section_open') {
                this.closeParagraph(call[2]);
                this.calls.push(call);
                this.openParagraph(call[2]);
                return;
            }
            if (BLOCK_CLOSE.has(name)) {
                this.closeParagraph(call[2]);
                this.calls.push(call);
                this.openParagraph(call[2]);
                return;
            }
            if (BLOCK_OPEN.has(name)) {
                this.closeParagraph(call[2]);
                this.calls.push(call);
                return;
            }
            if (name === 'eol') {
                if (!this.skipEol) {
                    if (calls[key + 1]?.[0] === 'eol') {
                        this.closeParagraph(call[2]);
                        this.openParagraph(call[2]);
                    } else {
                        const last = this.calls[this.calls.length - 1];
                        if (last && last[0] === 'cdata') {
                            last[1][0] = (last[1][0] as string).replace(/[ \t]+$/, '');
                        }
                        this.addCall(['cdata', ['\n'], call[2]]);
                        this.trimNextCdataLeft = true;
                    }
                }
                return;
            }
            if (this.unplacedParagraph) {
                // paragraphs are opened in advance; their source starts with the first content
                this.unplacedParagraph[2] = call[2];
                this.unplacedParagraph = null;
            }
            this.addCall(call);
            this.skipEol = false;
        });
        const last = this.calls[this.calls.length - 1];
        this.closeParagraph(last ? last[2] : 0);
        return this.calls;
    }
}
