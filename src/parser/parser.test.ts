import { describe, expect, it } from 'vitest';
import { headerLevel, parse, toXhtml } from './index';

describe('headerLevel', () => {
    it('maps the number of equal signs like DokuWiki', () => {
        expect(headerLevel(6)).toBe(1);
        expect(headerLevel(5)).toBe(2);
        expect(headerLevel(2)).toBe(5);
        expect(headerLevel(7)).toBe(1);
    });
});

describe('parse', () => {
    it('emits headers and paragraphs with source ranges', () => {
        const text = '====== Title ======\nfirst line\nsecond line\n\nnext';
        const instructions = parse(text);
        expect(instructions.map((i) => i.type)).toEqual([
            'header',
            'p_open',
            'cdata',
            'p_close',
            'p_open',
            'cdata',
            'p_close',
        ]);
        const header = instructions[0];
        expect(header).toMatchObject({ level: 1, text: 'Title', start: 0, end: 19 });
        expect(instructions[2]).toMatchObject({ text: 'first line\nsecond line', start: 20, end: 42 });
    });

    it('normalises Windows line endings', () => {
        expect(parse('a\r\nb')[1]).toMatchObject({ text: 'a\nb' });
    });
});

describe('toXhtml', () => {
    it('escapes character data', () => {
        expect(toXhtml('<b> & "x"')).toContain('&lt;b&gt; &amp; &quot;x&quot;');
    });
});
