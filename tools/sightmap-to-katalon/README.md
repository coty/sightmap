# sightmap-to-katalon

Generate a [Katalon Studio Object Repository](https://docs.katalon.com/katalon-studio/test-objects/web-test-objects/manage-web-test-objects)
from a `.sightmap/` corpus. Each component becomes a `.rs` test object; the
corpus stays the source of truth and the Object Repository becomes a build
artifact you regenerate whenever the corpus changes.

## Usage

```bash
npm install
node index.mjs /path/to/your-app /path/to/output
# → wrote N test objects under .../Object Repository/Sightmap
```

Copy (or point the output at) a Katalon project directory — objects land under
`Object Repository/Sightmap/` and appear in Studio's tree like any recorded
object.

## Mapping

| Sightmap | Katalon Object Repository |
|---|---|
| View | Folder (`Sightmap/<ViewName>/`) |
| Global component | `Sightmap/_Global/` |
| Component `children:` | Subfolders; child CSS joined onto the ancestor chain with the descendant combinator (preserves sightmap's subtree scoping) |
| `name` | Test object name |
| Selector (first alternative) | `selectorCollection` CSS entry, `selectorMethod: CSS` |
| `description`, `source:`, `memory:`, `stability:`, `properties`, remaining selector alternatives | Test object `<description>` |

`elementGuidId` is derived deterministically from the object's repository
path, so re-running on an unchanged corpus produces byte-identical output —
safe to diff and commit.

## Known limitations (v0)

- **Selector alternatives**: Katalon holds one CSS value per object; the
  first alternative is used and the rest are recorded in the description.
  The natural upgrade is populating the self-healing multi-locator set
  (CSS + XPath + Attributes) from the alternatives.
- **`properties`** (sightmap's DOM-value extractions) have no Object
  Repository equivalent; they are carried as description notes. The deeper
  mapping is parameterized test objects (`${prop}` in the selector).
- **`requests`** are not converted (would map to `WebServiceRequestEntity`).
- One-way generation only — edits made in Studio are not synced back.
  Re-curate the corpus and regenerate instead.
