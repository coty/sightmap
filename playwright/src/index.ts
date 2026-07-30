import { compileCorpus } from './corpus';
import type { CompiledCorpus } from './corpus';
import { buildEngineSource } from './engine';

export { compileCorpus } from './corpus';
export type {
  CompiledCorpus,
  CompiledEntry,
  SightmapComponent,
  SightmapProperty,
  SightmapView,
} from './corpus';
export { buildEngineSource, sightmapEngineFactory } from './engine';

/** Structural subset of playwright's Selectors — avoids a hard dependency. */
export interface SelectorsRegistrar {
  register(
    name: string,
    script: { content: string },
    options?: { contentScript?: boolean }
  ): Promise<void>;
}

export interface RegisterOptions {
  /** Selector prefix to register under. Default: "sightmap". */
  name?: string;
  /**
   * Run the engine in an isolated content-script world (default true; matches
   * Playwright's built-in engines and protects against page JS tampering).
   */
  contentScript?: boolean;
}

/**
 * Compile the `.sightmap/` corpus at `sightmapDir` (the directory itself or
 * the project root containing it) and register the `sightmap=` selector
 * engine. Must be called before any page is created — register it from a
 * worker-scoped fixture:
 *
 * ```ts
 * export const test = base.extend<{}, { sightmap: void }>({
 *   sightmap: [async ({ playwright }, use) => {
 *     await registerSightmapSelector(playwright.selectors, 'path/to/app');
 *     await use();
 *   }, { scope: 'worker', auto: true }],
 * });
 * ```
 *
 * Then: `page.locator('sightmap=AddToCartButton[sku="B2"]')`.
 */
export async function registerSightmapSelector(
  selectors: SelectorsRegistrar,
  sightmapDir: string,
  options: RegisterOptions = {}
): Promise<CompiledCorpus> {
  const corpus = compileCorpus(sightmapDir);
  await selectors.register(
    options.name ?? 'sightmap',
    { content: buildEngineSource(corpus) },
    { contentScript: options.contentScript ?? true }
  );
  return corpus;
}
