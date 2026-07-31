# @sightmap/playwright

A [Playwright custom selector engine](https://playwright.dev/docs/extensibility)
for [Sightmap](https://sightmap.org): address elements by their **semantic
component identity** from a `.sightmap/` corpus instead of raw CSS/XPath.

```ts
await page.locator('sightmap=AddToCartButton[sku="B2"]').click();
await expect(page.locator('sightmap=ProductCard[price="$24.99"]')).toBeVisible();
await page.locator('sightmap=ProductCard[brand^="Weber" i] AddToCartButton').click();
```

The corpus (views, components, selectors, properties) is compiled at test
setup on the Node side and inlined into a self-contained engine script that
Playwright injects into every frame. DOM churn that would break a recorded
`div:nth-child(3) > button` doesn't touch the test — only the corpus needs
re-curation, and `sightmap` tooling tells you when.

## Usage

Register the engine **before any page is created** — a worker-scoped fixture is
the standard pattern:

```ts
// baseTest.ts
import { test as base } from '@playwright/test';
import { registerSightmapSelector } from '@sightmap/playwright';

export const test = base.extend<{}, { sightmapRegistration: void }>({
  sightmapRegistration: [
    async ({ playwright }, use) => {
      // Pass the project root containing .sightmap/, or the directory itself.
      await registerSightmapSelector(playwright.selectors, 'path/to/app');
      await use();
    },
    { scope: 'worker', auto: true },
  ],
});
export { expect } from '@playwright/test';
```

`sightmap=` locators compose with everything built-in: chaining
(`page.locator('sightmap=ProductCard').first().locator('sightmap=AddToCartButton')`),
`toHaveCount`, `filter`, etc.

## Supported query syntax

The [component-query DSL](https://github.com/sightmap/sightmap/tree/main/go)
subset implemented in-page:

| Form | Meaning |
|---|---|
| `Name` | the component named `Name` |
| `Name[prop=val]` | filter on an extracted **property** (not a DOM attribute) |
| `Name[prop^=val]` / `Name[prop*=val]` | prefix / substring match |
| `Name[prop=val i]` | case-insensitive (trailing ` i`) |
| `Name[a=1][b^=x]` | multiple predicates (all must hold) |
| `Ancestor Descendant` | whitespace = descendant; the **last** component is the target |
| `Name#N` | occurrence index (0-based) on the target |

Spec semantics implemented per `spec/v1/schema.md`: recursive `.sightmap/`
file discovery and shallow-append merge, `$ref` expansion (with
`ref-unresolved` / `ref-circular` errors), child-selector scoping to the
parent's matched subtree, selector-alternative lists (first match wins),
view `route:` globs (`*`, `**`, `:param`) matched against
`location.pathname`, all property extract modes (`text`, `inner_text`,
`text_only`, `inner_html`, `attr=`, `exists:`, CSS sub-selector), and all v1
transforms (`first_word`, `last_word`, `first_number`, `first_dollar`,
`number`, `slug`, `match:REGEX`).

## Known limitations (v0)

- **No view-specificity arbitration.** All entries whose route matches the
  current pathname are candidates; the spec's route-precedence rules for
  *snapshot view resolution* don't apply to element addressing.
- **Predicate values containing ` i` or `]` must be quoted.**
- **`#N` applies to the target token only**, not to ancestors.
- **When one element is matched by two same-named entries** (e.g. global +
  view-scoped), the first entry in file order supplies the property
  definitions for predicate evaluation.
- **Shadow DOM is not pierced** (matching uses `querySelectorAll`, like the
  corpus's live matcher).
- The corpus is compiled once at registration; edits to `.sightmap/` YAML
  require re-running the test worker (no hot reload).

## Development

```bash
npm install
npm test        # Playwright tests against tests/fixtures/
npm run build   # emit dist/
```

This package is intentionally self-contained (like `web/`) and currently
`private`; it is not yet wired into the changesets release flow. The
conformance direction is to run `spec/conformance/` fixtures against this
matcher as well as the Go one before publishing.
