import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parse } from 'yaml';

// ── Raw YAML shapes (spec/v1/schema.md) ──────────────────────────────────────

export interface SightmapProperty {
  name: string;
  extract: string;
  transform?: string;
}

export interface SightmapComponent {
  name?: string;
  $ref?: string;
  selector?: string | string[];
  properties?: SightmapProperty[];
  children?: SightmapComponent[];
}

export interface SightmapView {
  name: string;
  route: string;
  components?: SightmapComponent[];
}

interface SightmapFile {
  version: number;
  views?: SightmapView[];
  components?: SightmapComponent[];
}

// ── Compiled form embedded into the in-page engine ───────────────────────────

export interface CompiledEntry {
  /** Component name as addressed in queries. */
  name: string;
  /**
   * Ancestor selector chain, outermost first; the last level is this
   * component's own selector alternatives. Each level is matched within the
   * subtrees of the previous level's matches (child scoping per the spec).
   */
  chain: string[][];
  /** Owning view's route glob, or null for a global component. */
  route: string | null;
  props: SightmapProperty[];
}

export interface CompiledCorpus {
  entries: CompiledEntry[];
}

// ── Loading ──────────────────────────────────────────────────────────────────

function walkYamlFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...walkYamlFiles(full));
    } else if (/\.ya?ml$/.test(name)) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Resolve the `.sightmap/` directory from either the project root or the directory itself. */
function resolveSightmapDir(dir: string): string {
  if (basename(dir) === '.sightmap') return dir;
  const nested = join(dir, '.sightmap');
  if (existsSync(nested)) return nested;
  throw new Error(`sightmap: no .sightmap/ directory found at or under ${dir}`);
}

function selectorsOf(comp: SightmapComponent, file: string): string[] {
  const sel = comp.selector;
  if (typeof sel === 'string') return [sel];
  if (Array.isArray(sel) && sel.length > 0) return sel;
  throw new Error(`sightmap: component ${comp.name ?? '<unnamed>'} in ${file} has no selector`);
}

/**
 * Load and compile a `.sightmap/` corpus into the flat entry list the
 * Playwright selector engine consumes. Follows spec/v1: recursive file
 * discovery, shallow-append merge, `$ref` expansion against the root-level
 * component registry (first seen wins, files ordered by path), child selector
 * scoping, and first-match-wins selector alternatives (evaluated in-page).
 */
export function compileCorpus(dir: string): CompiledCorpus {
  const root = resolveSightmapDir(dir);
  const files = walkYamlFiles(root);
  if (files.length === 0) throw new Error(`sightmap: no YAML files under ${root}`);

  const docs: { file: string; doc: SightmapFile }[] = [];
  for (const file of files) {
    const doc = parse(readFileSync(file, 'utf8')) as SightmapFile | null;
    if (doc == null) continue;
    if (doc.version !== 1) {
      throw new Error(`sightmap: ${file}: unsupported version ${JSON.stringify(doc.version)} (expected 1)`);
    }
    docs.push({ file, doc });
  }

  // Registry: root-level components only, first seen wins across path-sorted files.
  const registry = new Map<string, SightmapComponent>();
  for (const { doc } of docs) {
    for (const comp of doc.components ?? []) {
      if (comp.$ref !== undefined || comp.name === undefined) continue;
      if (!registry.has(comp.name)) registry.set(comp.name, comp);
    }
  }

  function expand(comp: SightmapComponent, refStack: string[], file: string): SightmapComponent {
    if (comp.$ref !== undefined) {
      if (refStack.includes(comp.$ref)) {
        throw new Error(`sightmap: ${file}: ref-circular: ${[...refStack, comp.$ref].join(' -> ')}`);
      }
      const def = registry.get(comp.$ref);
      if (!def) throw new Error(`sightmap: ${file}: ref-unresolved: ${comp.$ref}`);
      return expand(structuredClone(def), [...refStack, comp.$ref], file);
    }
    return {
      ...comp,
      children: comp.children?.map((c) => expand(c, refStack, file)),
    };
  }

  const entries: CompiledEntry[] = [];

  function flatten(comp: SightmapComponent, parentChain: string[][], route: string | null, file: string): void {
    if (!comp.name) throw new Error(`sightmap: ${file}: component without a name`);
    const chain = [...parentChain, selectorsOf(comp, file)];
    entries.push({ name: comp.name, chain, route, props: comp.properties ?? [] });
    for (const child of comp.children ?? []) flatten(child, chain, route, file);
  }

  for (const { file, doc } of docs) {
    for (const comp of doc.components ?? []) {
      flatten(expand(comp, [], file), [], null, file);
    }
    for (const view of doc.views ?? []) {
      for (const comp of view.components ?? []) {
        flatten(expand(comp, [], file), [], view.route, file);
      }
    }
  }

  return { entries };
}
