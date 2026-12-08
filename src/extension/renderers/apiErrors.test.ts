import { describe, expect, it } from 'vitest';
import { classifyApiError } from './apiErrors';

/** The status and code pairs DokuWiki 2026-07-14c answers with, see inc/Remote/JsonRpcServer.php. */
describe('classifyApiError', () => {
    it('recognises a disabled remote API', () => {
        expect(classifyApiError(404, -32605)).toBe('disabled');
    });

    it('recognises a rejected token', () => {
        expect(classifyApiError(401, -32603)).toBe('token');
    });

    it('recognises a refused user or page', () => {
        expect(classifyApiError(403, -32604)).toBe('forbidden');
    });

    it('recognises a missing plugin', () => {
        expect(classifyApiError(400, -32603)).toBe('noPlugin');
    });

    it('leaves other errors to the server message', () => {
        expect(classifyApiError(400, -32602)).toBe('other');
        expect(classifyApiError(400, 131)).toBe('other');
    });
});
