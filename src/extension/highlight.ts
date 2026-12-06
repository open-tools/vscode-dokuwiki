import hljs from 'highlight.js/lib/common';
import apache from 'highlight.js/lib/languages/apache';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import dos from 'highlight.js/lib/languages/dos';
import latex from 'highlight.js/lib/languages/latex';
import nginx from 'highlight.js/lib/languages/nginx';
import powershell from 'highlight.js/lib/languages/powershell';

hljs.registerLanguage('apache', apache);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('dos', dos);
hljs.registerLanguage('latex', latex);
hljs.registerLanguage('nginx', nginx);
hljs.registerLanguage('powershell', powershell);

/**
 * DokuWiki language names (from its GeSHi highlighter) that highlight.js
 * knows under a different name.
 */
const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
    html4strict: 'xml',
    html5: 'xml',
    xhtml: 'xml',
    make: 'makefile',
    mysql: 'sql',
    postgresql: 'sql',
    tsql: 'sql',
    plsql: 'sql',
    objc: 'objectivec',
    batch: 'dos',
    docker: 'dockerfile',
    javascript: 'javascript',
    ecmascript: 'javascript',
    vb: 'vbnet',
    text: 'plaintext',
    txt: 'plaintext',
};

/**
 * Highlights code with highlight.js.
 *
 * @param code The code to highlight.
 * @param language The language name as written in DokuWiki.
 * @returns HTML with highlight.js token classes, or `undefined` for unknown languages.
 */
export function highlightCode(code: string, language: string): string | undefined {
    const name = LANGUAGE_ALIASES[language.toLowerCase()] ?? language.toLowerCase();
    if (!hljs.getLanguage(name)) {
        return undefined;
    }
    return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
}
