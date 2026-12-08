/**
 * Classification of the errors DokuWiki's JSON-RPC endpoint reports.
 * Kept free of `vscode` imports so it can be unit-tested.
 */

/**
 * The causes of a failed API call that the preview explains to the user:
 * - `disabled`: the remote API is turned off (setting `remote`);
 * - `token`: the API token was not accepted;
 * - `forbidden`: the token's user may not use the API (setting `remoteuser`)
 *   or lacks the rights on the page that the plugin "renderapi" requires;
 * - `noPlugin`: the plugin "renderapi" is not installed;
 * - `other`: any other error, shown with the server's message.
 */
export type ApiErrorKind = 'disabled' | 'token' | 'forbidden' | 'noPlugin' | 'other';

/**
 * Tells why DokuWiki rejected an API call. DokuWiki sends an error object
 * together with an HTTP error status, and the code alone is ambiguous:
 * -32603 means "not authorized" with status 401 and "method does not exist"
 * otherwise.
 *
 * @param status The HTTP status of the response.
 * @param code The `code` of the JSON-RPC error object.
 * @returns The cause.
 */
export function classifyApiError(status: number, code: number | undefined): ApiErrorKind {
    if (code === -32605) {
        return 'disabled';
    }
    if (status === 401) {
        return 'token';
    }
    if (code === -32604 || status === 403) {
        return 'forbidden';
    }
    if (code === -32603) {
        return 'noPlugin';
    }
    return 'other';
}
