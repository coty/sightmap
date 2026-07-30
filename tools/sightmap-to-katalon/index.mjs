#!/usr/bin/env node
// Generate a Katalon Studio Object Repository from a .sightmap/ corpus.
//
// Usage: node index.mjs <sightmap-dir-or-project-root> <out-dir>
//
// Mapping:
//   view                  → folder (Object Repository/Sightmap/<ViewName>/)
//   global component      → Object Repository/Sightmap/_Global/
//   component children    → subfolders; child CSS is joined onto the ancestor
//                           chain with the descendant combinator, preserving
//                           sightmap's subtree scoping
//   description / source / memory / stability / properties
//                         → the test object's <description>
//
// elementGuidId is derived deterministically from the object's repository
// path, so re-running the generator produces byte-identical output for an
// unchanged corpus (diffable, idempotent).
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';

// ── corpus loading (walk/merge/$ref semantics per spec/v1) ───────────────────

function resolveSightmapDir(dir) {
  if (basename(dir) === '.sightmap') return dir;
  const nested = join(dir, '.sightmap');
  if (existsSync(nested)) return nested;
  throw new Error(`sightmap-to-katalon: no .sightmap/ directory found at or under ${dir}`);
}

function walkYamlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walkYamlFiles(full));
    else if (/\.ya?ml$/.test(name)) out.push(full);
  }
  return out.sort();
}

function loadDocs(root) {
  const docs = [];
  for (const file of walkYamlFiles(root)) {
    const doc = parse(readFileSync(file, 'utf8'));
    if (doc == null) continue;
    if (doc.version !== 1) {
      throw new Error(`sightmap-to-katalon: ${file}: unsupported version ${JSON.stringify(doc.version)}`);
    }
    docs.push(doc);
  }
  if (docs.length === 0) throw new Error(`sightmap-to-katalon: no YAML files under ${root}`);
  return docs;
}

function buildRegistry(docs) {
  const registry = new Map();
  for (const doc of docs) {
    for (const comp of doc.components ?? []) {
      if (comp.$ref === undefined && comp.name !== undefined && !registry.has(comp.name)) {
        registry.set(comp.name, comp);
      }
    }
  }
  return registry;
}

function expand(comp, registry, refStack = []) {
  if (comp.$ref !== undefined) {
    if (refStack.includes(comp.$ref)) {
      throw new Error(`sightmap-to-katalon: ref-circular: ${[...refStack, comp.$ref].join(' -> ')}`);
    }
    const def = registry.get(comp.$ref);
    if (!def) throw new Error(`sightmap-to-katalon: ref-unresolved: ${comp.$ref}`);
    return expand(structuredClone(def), registry, [...refStack, comp.$ref]);
  }
  return { ...comp, children: comp.children?.map((c) => expand(c, registry, refStack)) };
}

// ── Katalon .rs emission ─────────────────────────────────────────────────────

const escapeXml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const safeName = (s) => s.replace(/[\\/:*?"<>|]/g, '_').trim();

// Deterministic UUID-shaped id from the object's repository path (v4 layout
// bits so Studio treats it like any recorded object).
function guidFor(objectPath) {
  const h = createHash('sha1').update(objectPath).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function rsXml(name, css, description, guid) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<WebElementEntity>
   <description>${escapeXml(description)}</description>
   <name>${escapeXml(name)}</name>
   <tag></tag>
   <elementGuidId>${guid}</elementGuidId>
   <selectorCollection>
      <entry>
         <key>CSS</key>
         <value>${escapeXml(css)}</value>
      </entry>
   </selectorCollection>
   <selectorMethod>CSS</selectorMethod>
   <useRalativeImagePath>false</useRalativeImagePath>
</WebElementEntity>
`;
}

function describe(comp, alternatives) {
  const lines = [];
  if (comp.description) lines.push(comp.description);
  if (comp.source) lines.push(`source: ${comp.source}`);
  if (comp.stability) lines.push(`stability: ${comp.stability}`);
  for (const m of comp.memory ?? []) lines.push(`memory: ${m}`);
  if (alternatives.length > 1) {
    lines.push(`alternate selectors (first-match-wins): ${alternatives.slice(1).join(' | ')}`);
  }
  for (const p of comp.properties ?? []) {
    lines.push(`property: ${p.name} = ${p.extract}${p.transform ? ` | ${p.transform}` : ''}`);
  }
  return lines.join('\n');
}

function emit(comp, folder, cssPrefix, orRoot, stats) {
  if (!comp.name) throw new Error('sightmap-to-katalon: component without a name');
  const alternatives = Array.isArray(comp.selector) ? comp.selector : [comp.selector];
  if (!alternatives[0]) throw new Error(`sightmap-to-katalon: component ${comp.name} has no selector`);
  const css = (cssPrefix ? cssPrefix + ' ' : '') + alternatives[0];

  const filePath = join(folder, safeName(comp.name) + '.rs');
  mkdirSync(folder, { recursive: true });
  writeFileSync(filePath, rsXml(comp.name, css, describe(comp, alternatives), guidFor(relative(orRoot, filePath))));
  stats.count++;

  for (const child of comp.children ?? []) {
    emit(child, join(folder, safeName(comp.name)), css, orRoot, stats);
  }
}

// ── main ─────────────────────────────────────────────────────────────────────

const [, , srcArg, outArg] = process.argv;
if (!srcArg || !outArg) {
  console.error('usage: sightmap-to-katalon <sightmap-dir-or-project-root> <out-dir>');
  process.exit(2);
}

const root = resolveSightmapDir(srcArg);
const docs = loadDocs(root);
const registry = buildRegistry(docs);
const orRoot = join(outArg, 'Object Repository', 'Sightmap');
const stats = { count: 0 };

for (const doc of docs) {
  for (const comp of doc.components ?? []) {
    emit(expand(comp, registry), join(orRoot, '_Global'), '', orRoot, stats);
  }
  for (const view of doc.views ?? []) {
    for (const comp of view.components ?? []) {
      emit(expand(comp, registry), join(orRoot, safeName(view.name)), '', orRoot, stats);
    }
  }
}

console.log(`wrote ${stats.count} test objects under ${orRoot}`);
