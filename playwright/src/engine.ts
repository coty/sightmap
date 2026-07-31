import type { CompiledCorpus, CompiledEntry, SightmapProperty } from './corpus';

interface SelectorRoot {
  querySelectorAll(sel: string): ArrayLike<Element>;
  contains?(el: Node): boolean;
}

/**
 * The selector engine that runs inside the page. Playwright serializes this
 * function's source (see buildEngineSource), so it must be fully
 * self-contained: no imports, no closure over module state. All spec logic it
 * implements (extract modes, transforms, child scoping, first-match-wins
 * selector alternatives, route globs) mirrors spec/v1/schema.md.
 */
export function sightmapEngineFactory(CORPUS: CompiledCorpus) {
  // ── Route globs (View.route) ───────────────────────────────────────────────
  function routeToRegex(route: string): RegExp {
    let src = '';
    for (let i = 0; i < route.length; i++) {
      const c = route[i];
      if (c === '*') {
        if (route[i + 1] === '*') {
          src += '.*';
          i++;
        } else {
          src += '[^/]*';
        }
      } else if (c === ':') {
        let j = i + 1;
        while (j < route.length && /[A-Za-z0-9_]/.test(route[j])) j++;
        if (j > i + 1) {
          src += '[^/]+';
          i = j - 1;
        } else {
          src += ':';
        }
      } else if ('\\^$.|?+()[]{}'.indexOf(c) !== -1) {
        src += '\\' + c;
      } else {
        src += c;
      }
    }
    return new RegExp('^' + src + '/?$');
  }

  function routeMatches(route: string, pathname: string): boolean {
    try {
      return routeToRegex(route).test(pathname);
    } catch {
      return false;
    }
  }

  // ── Property extraction (SEP-0003) ─────────────────────────────────────────
  function collapse(s: string): string {
    return s.replace(/\s+/g, ' ').trim();
  }

  function extractValue(el: Element, extract: string): string | undefined {
    if (extract === 'text') return collapse(el.textContent || '');
    if (extract === 'inner_text') return ((el as HTMLElement).innerText || '').trim();
    if (extract === 'text_only') {
      const clone = el.cloneNode(true) as Element;
      const strip = clone.querySelectorAll('img, svg, [alt]');
      for (let i = 0; i < strip.length; i++) {
        const n = strip[i];
        if (n.parentNode) n.parentNode.removeChild(n);
      }
      return collapse(clone.textContent || '');
    }
    if (extract === 'inner_html') return el.innerHTML;
    if (extract.indexOf('attr=') === 0) {
      const v = el.getAttribute(extract.slice(5));
      return v === null ? undefined : v;
    }
    if (extract.indexOf('exists:') === 0) {
      try {
        return el.querySelector(extract.slice(7)) ? 'true' : undefined;
      } catch {
        return undefined;
      }
    }
    try {
      const sub = el.querySelector(extract);
      return sub ? collapse(sub.textContent || '') : undefined;
    } catch {
      return undefined;
    }
  }

  function applyTransform(value: string, transform: string): string {
    if (transform === 'first_word') return value.split(/\s+/)[0];
    if (transform === 'last_word') {
      const parts = value.split(/\s+/);
      return parts[parts.length - 1];
    }
    if (transform === 'first_number') {
      const m = value.match(/\d[\d,.]*/);
      return m ? m[0] : value;
    }
    if (transform === 'first_dollar') {
      const m = value.match(/\$[\d,.]+/);
      return m ? m[0] : value;
    }
    if (transform === 'number') return value.replace(/[^0-9.]/g, '');
    if (transform === 'slug') {
      return value
        .toLowerCase()
        .replace(/[ _]+/g, '-')
        .replace(/[^a-z0-9-]/g, '');
    }
    if (transform.indexOf('match:') === 0) {
      try {
        const m = value.match(new RegExp(transform.slice(6)));
        if (!m) return value;
        return m[1] !== undefined ? m[1] : m[0];
      } catch {
        return value;
      }
    }
    return value;
  }

  function propValue(el: Element, prop: SightmapProperty): string | undefined {
    const raw = extractValue(el, prop.extract);
    if (raw === undefined) return undefined;
    const trimmed = raw.trim();
    // Empty or absent → property omitted; transform skipped (spec).
    if (trimmed === '') return undefined;
    return prop.transform ? applyTransform(trimmed, prop.transform) : trimmed;
  }

  // ── Corpus matching (child scoping + first-match-wins alternatives) ────────
  function levelMatches(contexts: SelectorRoot[], alternatives: string[]): Element[] {
    const out: Element[] = [];
    const seen = new Set<Element>();
    for (const ctx of contexts) {
      for (const sel of alternatives) {
        let found: ArrayLike<Element>;
        try {
          found = ctx.querySelectorAll(sel);
        } catch {
          continue;
        }
        if (found.length) {
          for (let i = 0; i < found.length; i++) {
            const el = found[i];
            if (!seen.has(el)) {
              seen.add(el);
              out.push(el);
            }
          }
          break; // first alternative with matches wins for this context
        }
      }
    }
    return out;
  }

  function entryMatches(entry: CompiledEntry, doc: Document): Element[] {
    let contexts: SelectorRoot[] = [doc];
    for (const level of entry.chain) {
      contexts = levelMatches(contexts, level);
      if (contexts.length === 0) return [];
    }
    return contexts as Element[];
  }

  interface Pair {
    el: Element;
    entry: CompiledEntry;
  }

  function candidatesFor(name: string, doc: Document): Pair[] {
    const pathname = doc.location ? doc.location.pathname : '';
    const pairs: Pair[] = [];
    const seen = new Set<Element>();
    for (const entry of CORPUS.entries) {
      if (entry.name !== name) continue;
      if (entry.route !== null && !routeMatches(entry.route, pathname)) continue;
      for (const el of entryMatches(entry, doc)) {
        if (!seen.has(el)) {
          seen.add(el);
          pairs.push({ el: el, entry: entry });
        }
      }
    }
    return pairs;
  }

  // ── Component-query DSL parsing ────────────────────────────────────────────
  interface Predicate {
    prop: string;
    op: string;
    value: string;
    ci: boolean;
  }

  interface Token {
    name: string;
    preds: Predicate[];
    index: number | null;
  }

  function parseToken(tok: string): Token {
    const m = tok.match(/^([A-Za-z][A-Za-z0-9_-]*)((?:\[[^\]]*\])*)(?:#(\d+))?$/);
    if (!m) throw new Error('sightmap: cannot parse component query token "' + tok + '"');
    const preds: Predicate[] = [];
    const predRe = /\[([a-z][a-z0-9_]*)(\^=|\*=|=)("([^"]*)"|'([^']*)'|[^\]]*?)( i)?\]/g;
    let pm: RegExpExecArray | null;
    while ((pm = predRe.exec(m[2] || '')) !== null) {
      const value = pm[4] !== undefined ? pm[4] : pm[5] !== undefined ? pm[5] : pm[3];
      preds.push({ prop: pm[1], op: pm[2], value: value, ci: !!pm[6] });
    }
    return { name: m[1], preds: preds, index: m[3] !== undefined ? parseInt(m[3], 10) : null };
  }

  function parseQuery(input: string): Token[] {
    const tokens: string[] = [];
    let cur = '';
    let depth = 0;
    for (let i = 0; i < input.length; i++) {
      const c = input[i];
      if (c === '[') depth++;
      if (c === ']') depth = Math.max(0, depth - 1);
      if (depth === 0 && /\s/.test(c)) {
        if (cur) {
          tokens.push(cur);
          cur = '';
        }
      } else {
        cur += c;
      }
    }
    if (cur) tokens.push(cur);
    if (tokens.length === 0) throw new Error('sightmap: empty component query');
    return tokens.map(parseToken);
  }

  function predsHold(pair: Pair, preds: Predicate[]): boolean {
    for (const p of preds) {
      let def: SightmapProperty | undefined;
      for (const d of pair.entry.props) {
        if (d.name === p.prop) {
          def = d;
          break;
        }
      }
      if (!def) return false;
      let v = propValue(pair.el, def);
      if (v === undefined) return false;
      let want = p.value;
      if (p.ci) {
        v = v.toLowerCase();
        want = want.toLowerCase();
      }
      if (p.op === '=' && v !== want) return false;
      if (p.op === '^=' && v.indexOf(want) !== 0) return false;
      if (p.op === '*=' && v.indexOf(want) === -1) return false;
    }
    return true;
  }

  // ── Resolution ─────────────────────────────────────────────────────────────
  function resolve(root: Element | Document, selector: string): Element[] {
    const doc = (root.ownerDocument || root) as Document;
    const tokens = parseQuery(selector);
    const target = tokens[tokens.length - 1];

    let pairs = candidatesFor(target.name, doc).filter((p) => predsHold(p, target.preds));

    for (let i = 0; i < tokens.length - 1; i++) {
      const anc = tokens[i];
      const ancEls = candidatesFor(anc.name, doc)
        .filter((p) => predsHold(p, anc.preds))
        .map((p) => p.el);
      pairs = pairs.filter((p) => ancEls.some((a) => a !== p.el && a.contains(p.el)));
    }

    if (root !== doc) {
      pairs = pairs.filter((p) => p.el !== root && (root as Element).contains(p.el));
    }

    pairs.sort((a, b) =>
      a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );

    let els = pairs.map((p) => p.el);
    if (target.index !== null) {
      els = els[target.index] !== undefined ? [els[target.index]] : [];
    }
    return els;
  }

  return {
    query(root: Element | Document, selector: string): Element | undefined {
      return resolve(root, selector)[0];
    },
    queryAll(root: Element | Document, selector: string): Element[] {
      return resolve(root, selector);
    },
  };
}

/**
 * Build the self-contained script source Playwright injects into every frame:
 * the engine factory applied to the compiled corpus, inlined as JSON.
 */
export function buildEngineSource(corpus: CompiledCorpus): string {
  return `(${sightmapEngineFactory.toString()})(${JSON.stringify(corpus)})`;
}
