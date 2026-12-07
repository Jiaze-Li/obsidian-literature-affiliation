# Literature Affiliation

A small, independent Obsidian desktop plugin that fills the last author's institutions and countries using a paper's DOI and [OpenAlex](https://openalex.org/). It works with ZotLit or any note importer that supplies the required properties. No ZotLit installation, API key, Python, Node.js runtime installation, or background polling is required for normal use.

## Installation

Copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/zotlit-affiliation/` (or the equivalent custom config directory). Restart Obsidian and enable **Literature Affiliation** under Settings → Community plugins. The plugin ID remains `zotlit-affiliation` for compatibility with earlier installations.

## Usage

Your literature notes must contain two properties: `DOI` (or `doi`) and `last_author`, both strings. The plugin automatically looks up new Markdown notes after their metadata is available, checks that the DOI and last author's name match, and fills `affiliation` with a list of institution names and their English country names when indexed by OpenAlex.

```yaml
---
DOI: 10.1234/example
last_author: John Smith
affiliation:
  - National University of Singapore, Singapore
---
```

The example is illustrative, not real paper metadata.

For existing notes or failed lookups, open the note and run **Literature Affiliation: Fill affiliation for current literature note** from the command palette. Existing nonempty `affiliation` or legacy `last_author_affiliation` values are preserved and skipped. Old notes are not automatically migrated; rename their legacy property yourself if desired. No vault-wide scan is performed.

### Optional ZotLit setup

In Settings → ZotLit → Templates and properties → Edit profile → Properties:

| Property | Value format | Value | Update policy |
|---|---|---|---|
| `DOI` | Zotero field · Liquid | `zt.DOI` | Replace the existing value |
| `last_author` | Zotero field · Liquid | `zt.authors \| map: "fullName" \| last` | Replace the existing value |
| `affiliation` (optional) | Rule · JSON-e | `[]` | Keep the existing value |

Move the optional empty `affiliation` entry immediately below `last_author` to reserve its position in future notes. If you previously defined `last_author_affiliation` in the template, rename that entry instead of adding another one. ZotLit documents its [frontmatter order and merge rules](https://zotlit.com/docs/reference/templates/frontmatter).

## Privacy and limitations

Only the normalized DOI is sent to `https://api.openalex.org`; the author's name is compared locally. OpenAlex can see the requested DOI and standard connection metadata. No note body, vault contents, or other properties are uploaded by the plugin. There is no telemetry, server, or persistent lookup history.

OpenAlex coverage, rate limits and API policies may change. Institutions refer to the paper's authorship record, not necessarily the author's current workplace. The last author is not necessarily the corresponding author. If the DOI or name is missing, the lookup fails or no institution is indexed, the plugin does not guess or overwrite existing values. Name comparison is conservative: initials or substantial differences can cause a safe skip. Country information is omitted where missing. A new note's metadata is observed for at most 60 seconds; use the manual command for later changes. Lookup failures produce notices. The plugin does not automatically retry, and Obsidian's frontmatter API may reserialize YAML.

## Development and release

The readable `main.js` is both the source and the installable file; no build step or third-party dependencies. With Node.js 22, run:

```sh
node --check main.js
node --test test.cjs
```

The 20 tests use mocked Obsidian APIs and OpenAlex responses. Version 1.0.1 was verified by the initial user on a real literature note; version 1.1.0 has not yet been separately tested inside Obsidian. Test in a temporary vault before relying on it.

For GitHub Releases, use a tag exactly matching `manifest.json` (e.g. `1.1.0`) and attach `main.js` and `manifest.json` as individual release assets. See the [official submission instructions](https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin). Community directory submission is separate from a GitHub release.

## License

MIT.
