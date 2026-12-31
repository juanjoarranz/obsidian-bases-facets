# Bases Facets

**Interactive faceted filters, live counts, and presets for Obsidian Bases.**

**Bases Facets** adds an interactive filter bar directly above any [Obsidian Base](https://help.obsidian.md/bases) using a single ```` ```bases-facets ```` code block. Your `.base` file stays clean and untouched, while you get fast multi-field filtering, live counts, saved presets, and full support for native Bases views.

![Bases Facets in Light Theme](docs/images/hero-pills-light.png)

*Full dark theme support included:*

![Bases Facets in Dark Theme](docs/images/hero-pills-dark.png)

---

## Why Use Bases Facets?

Obsidian Bases makes it easy to view your notes as Tables, Cards, Lists, or Kanban boards, but filtering across multiple properties on the fly usually means opening and editing the Base filter menu every time.

With **Bases Facets**, you get a dedicated filter bar right above your Base:

- **Your `.base` files stay clean.** Active filters are applied on the fly without modifying your `.base` file or adding extra properties to your notes.
- **Native Bases stays intact.** Inline editing, sorting, grouping, cards and table views, formulas, and column resizing all keep working normally.
- **No dead-end clicks.** Live counts show how many items match each option, impossible combinations are automatically disabled, and selected choices stay pinned at the top of each dropdown.
- **Visual setup.** Use the built-in **Visual Configurator** (`⚙`) to choose your `.base`, pick which views and fields to show, and customize filters without writing YAML by hand.

---

## Key Features

- **Wide range of filter types:** single select, multi-select, text search (`contains`, `starts with`, `ends with`, `equals`), boolean (`All`, `Yes`, `No`), hierarchical tags, numeric ranges, date ranges, and date-and-time ranges (with quick buttons like `1h`, `Today`, `7d`, `30d`, and `1y`).
- **Live counts across filters:** Every dropdown updates its item counts automatically based on your other active filters.
- **Smart `ANY`, `ALL`, and `NOT` controls:** Single-value fields automatically hide `ALL` (since a note cannot have two categories at once), multi-value fields disable `ALL` when no note matches all selected items together, and `NOT` is hidden or disabled whenever excluding the selection would leave zero results.
- **Formula support (`formula.*`):** Works with Obsidian Bases formulas out of the box and automatically splits comma-separated formula lists (like `"WikiAI, DevFrench"`) into individual selectable options.
- **Saved presets (`+ Preset`):** Save frequently used filter combinations (and optionally a target view) as one-click buttons in the header.
- **Two filter bar styles:** Compact **`pills`** (default) and form-style **`inputs`**, configurable globally or per block.
- **Visual Configurator (`⚙`):** Create or edit blocks visually with field search, drag-and-drop filter ordering (`⋮⋮`), view selection, and a live YAML preview.
- **Choose which views to show:** Pick a subset of views from your `.base` file for each block (for example, show `All`, `My`, and `Obsidian` while hiding `Gallery`).
- **Non-destructive view switching:** Switching to a narrower view keeps your filters intact and shows a helpful banner to clear only the conflicting filter if needed.
- **Sticky header, global search & clean dashboard mode:** Pin the filter bar while scrolling long tables (`stickyHeader: true`), hide the native Bases top bar (`showBaseToolbar: false`), and enable an integrated global search box (`showSearch: true`) that searches across all visible columns.
- **Column widths stay saved:** Dragging a column edge in a table saves the new width back to your `.base` file automatically.
- **Remember active filters:** Save your active filters either locally in Obsidian (`workspace`, default) or inside the note's code block (`block`) to sync across devices.
- **Multi-language interface (6 languages):** Includes **English**, **Spanish**, **French**, **German**, **Portuguese**, and **Italian** out of the box. Follows Obsidian's language automatically (with English fallback) and can be switched anytime in Settings.

---

## Quick Start

### Option 1: Visual Configurator (Recommended)

1. Open any Markdown note.
2. Run the command **`Bases Facets: Insert filtered Base block`** from the Command Palette (or right-click in the editor and choose **`Insert Bases Facets block…`**).
3. Select your `.base` file, choose which views to include, check the fields you want to filter by, and click **Insert block**.
4. To edit a block later, click the **`⚙`** button in its top-right corner.

![Visual Configurator](docs/images/visual-configurator.png)

### Option 2: Automatic Filters (Minimal Setup)

If you want filters generated automatically from the columns of your active view, you only need two lines:

````markdown
```bases-facets
base: Path/To/Your.base
autoFilters: true
```
````

With `autoFilters: true`, **Bases Facets** reads the columns of the active view, picks the right control type for each field (text, multi-select, tags, checkboxes, numbers, dates), and updates the filter bar automatically when you switch views.

### Option 3: Custom YAML Block

````markdown
```bases-facets
base: Projects/Tasks.base#Active
layout: pills
views:
  - Active
  - Backlog
stickyHeader: true
maxHeight: 75vh
showBaseToolbar: false
filters:
  - property: file.name
    label: Task
    type: text
  - property: status
    label: Status
    type: multiselect
  - property: tags
    label: Topics
    type: tags
    hierarchical: true
  - property: due
    label: Due Date
    type: date-range
```
````

> **Tip:** You can write `base: Path/To/File.base#ViewName` as a shortcut instead of setting `base:` and `view:` separately. Short filenames (like `base: Tasks.base`) also work just like Obsidian links.

---

## Filter Bar Styles: `pills` vs `inputs`

**Bases Facets** includes two visual styles with the exact same filtering features. **`pills`** is the default; you can change the default in **Settings → Bases Facets** or override it on any block (`layout: pills` or `layout: inputs`).

- **`pills` (default):** Compact pill buttons that open a dropdown when clicked. Active filters highlight in your theme accent color, and excluded (`NOT`) filters highlight in red. Works great when you have many filters.
- **`inputs`:** Shows text search boxes, boolean toggles (`All | Yes | No`), and numeric `min / max` boxes directly on the bar so you can type or click without opening a menu. Great for dashboards with 3 to 5 filters.
- **Drag-and-drop filter reordering:** Reorder filters directly on the bar at any time without opening the configurator. In `pills`, drag any pill horizontally; in `inputs`, drag any filter's label (`Author:`, `Status:`, etc.) so typing and text selection inside inputs keep working normally. The new order is saved automatically to your block's `filters:` YAML.

![Inputs Layout](docs/images/layout-inputs.png)

---

## Smart Dropdowns, Live Counts & Logic (`ANY`, `ALL`, `NOT`)

![Smart Facets Dropdown](docs/images/popover-smart-facets.png)

Dropdown filters (`select`, `multiselect`, and `tags`) are designed to stay clear and prevent empty dead ends:

1. **Selected items stay at the top:** In multi-select and tag filters, checked options automatically move to the top of the list (in alphabetical order), separated from unselected options by a subtle line.
2. **Live counts:** Each option shows how many matching notes it has given your other active filters.
3. **Smart `ANY | ALL` behavior:**
   - **Single-value fields** (such as `Author`, `Category`, or `Name`) hide `ANY | ALL` because a note can only have one value at a time. Checking multiple options matches any of them (`OR`).
   - **Multi-value fields** (such as `tags`, list properties, and comma-separated formulas) show `ANY | ALL` whenever at least one visible note has two or more values.
   - When **`ALL`** is active, counts update to show which remaining options actually appear together with your current selection, and any unselected `0` option is disabled so you cannot click into an empty result.
   - In `ANY` mode, if you pick two values that never appear on the same note, the **`ALL`** button is disabled with a helpful tooltip.
4. **Smart `NOT` exclusion:**
   - If only one option is available and it already matches every visible note, `NOT` is hidden because excluding it would leave zero results.
   - If a field has empty rows (for example, `Dependencies`), `NOT` stays available because excluding the selected value still shows the empty notes.
   - If you select every available option in a list of two or more, `NOT` is disabled with a tooltip.
   - Whenever `NOT` is active, it always stays clickable so you can turn it off at any time.

---

## Filter Types

| Type | Best For | Control |
| :--- | :--- | :--- |
| `auto` | Default when omitted | Automatically picks the best control based on your note values |
| `select` | Single-choice properties | Searchable dropdown (single click selects and closes) with optional `NOT` |
| `multiselect` | Multiple values, lists, links, formulas | Searchable checkbox list with `ANY \| ALL` (multi-value fields) and `NOT` |
| `text` | Free-text search (`file.name`, `summary`) | Search input with operator selector (`contains`, `starts with`, `ends with`, `equals`) plus live suggestions (with automatic fuzzy fallback): press `Enter` to filter all matches or click a suggestion for an exact match |
| `boolean` | Checkboxes (`global`, `done`, `archived`) | Click to cycle `all -> yes -> no` in `pills`, or `All \| Yes \| No` toggle in `inputs` |
| `tags` | `tags` and `file.tags` (supports nested tags like `ai/agents`) | Searchable tag list with `ANY \| ALL`, `NOT`, and optional parent tag grouping |
| `range` | Numbers (`rating`, `priority`, `file.size`) | `Min` and `Max` number inputs |
| `date-range` | Dates (`YYYY-MM-DD`, e.g., `created`, `updated`) | `From` / `To` date pickers plus quick buttons (`Today`, `7d`, `30d`, `1y`) |
| `datetime-range` | Date and time (`YYYY-MM-DDTHH:mm`, `file.ctime`, `file.mtime`) | `From` / `To` date-and-time pickers plus quick buttons (`1h`, `Today`, `7d`, `30d`, `1y`) |

### Date & Date-Time Filters

![Date-Time Filter Dropdown](docs/images/datetime-filter.png)

- Use **`date-range`** for calendar dates (`created`, `updated`, `due`).
- Use **`datetime-range`** when time matters (`file.mtime`, `file.ctime`, or timestamps with hours and minutes). It adds a **`1h`** quick button alongside `Today`, `7d`, `30d`, and `1y`.

### Empty and Not Empty Options

Add `includeEmpty: true` to any `select`, `multiselect`, or `tags` filter (or tick **Include (Empty) / (Not empty)** under advanced filter options in the Visual Configurator) to filter notes where a property is blank or filled in.

### Formula Columns (`formula.*`)

Obsidian Bases formulas work automatically. If a formula joins multiple values into one string (for example using `.join(", ")`), **Bases Facets** automatically detects the separator and splits each value into its own filter option. You can also set `delimiter: ", "` manually on any filter if needed.

---

## Presets

Save any combination of active filters as a one-click button right next to your view tabs.

![Saving a Preset](docs/images/preset-creator.png)

- **Create a preset:** Once you have active filters that do not already match a saved preset, click **`+ Preset`**, enter a name, optionally check **`Also switch to view "…"`**, and click **Save preset**.
- **Use a preset:** Click any preset button (`★ My Active`) to apply its filters. The active preset highlights with your accent border; click it again to clear it.
- **Edit, update, or delete:** Right-click any preset button to rename it or change its assigned view, update it with your current filters, or remove it.
- **Reorder:** Drag and drop preset buttons horizontally to change their order (or drag vertically inside the overflow dropdown).
- **Overflow dropdown (`maxVisiblePresets`):** By default, the first **5** presets appear inline and the rest collapse into a compact `+N ▾` dropdown right beside them. If an overflow preset is active, the overflow button highlights and shows its name (`★ My Preset (+2) ▾`). Inside the dropdown, you get search (when there are more than 5 overflow presets), vertical drag-and-drop reordering, and right-click actions including **Move to visible bar**. You can change the global default in **Settings → Bases Facets → Default visible presets** or override it per block in the Visual Configurator (`0` puts all presets into a single dropdown, `all` shows every preset inline).
- **Stored in the block:** Presets are saved in the `presets:` section of your code block so they sync automatically with your note.

---

## Views, Zero-Results Banner & Column Widths

### Choosing Visible Views

If your `.base` file has multiple views (for example `All`, `My`, `Gallery`, and `Obsidian`), all views appear as tabs at the top by default.

To show only specific views in a block:
- Open the **Visual Configurator** (`⚙`) and check or uncheck views under **Visible views** (at least one view must remain selected).
- Or add a `views:` list directly in YAML.

If only one view is selected, the view tabs bar is hidden automatically.

### Helpful Zero-Results Banner

![Zero-Results Banner](docs/images/zero-results-banner.png)

When you switch to a narrower view and your active filters leave no matching rows, **Bases Facets** keeps your filters intact and shows a simple banner highlighting which filter caused the conflict, with one-click **`Clear <Filter>`** and **`Reset all`** buttons.

### Automatic Column Width Saving

When you drag a column border to resize a column in an embedded Table view, **Bases Facets** saves the new width back into your `.base` file automatically. Your column widths stay intact when you change filters, switch views, or reopen the note.

---

## Remembering Active Filters

Each block has a simple **Remember active filters** option (`rememberState: true` or `false`).

You choose *where* those active filters are saved globally in **Settings → Bases Facets → Active filter storage**:

- **`Workspace` (Default):** Saves active filters locally in Obsidian's plugin data. Your Markdown notes are never modified just from clicking filters, and old entries are cleaned up automatically if you rename or delete a note.
- **`Code block YAML`:** Saves active filters into the `state:` section of the code block so your current filters travel with the note across devices. Changes are saved when you click **`💾 Save state`**, when you click a preset, or when you leave the note.

> Block settings (`filters:`, `views:`, `layout:`, etc.) and `presets:` are always stored inside the code block itself.

---

## Complete YAML Reference

### Block Options

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `base` | `string` | *(required)* | Path or filename of the `.base` file. Supports `File.base#ViewName`. |
| `view` | `string` | First visible view | Initial view to display. |
| `views` | `string[]` | All views in `.base` | Optional list of views to make available in this block (at least one). |
| `layout` | `"pills"` \| `"inputs"` | Global setting (`"pills"`) | Visual style of the filter bar. |
| `autoFilters` | `boolean` | `false` | Automatically generate filters from the active view's columns. |
| `rememberState` | `boolean` | Global setting (`true`) | Remember active filters and selected view between sessions. |
| `faceted` | `boolean` | Global setting (`true`) | Update option counts dynamically across filters. |
| `showCounts` | `boolean` | Global setting (`true`) | Show item counts next to dropdown options. |
| `showViewSwitcher` | `boolean` | `true` | Show view tabs when 2 or more views are visible. |
| `showOpenBase` | `boolean` | `true` | Show the `↗ Open .base` button to edit the source `.base` file. |
| `showReset` | `boolean` | `true` | Show the `Reset (N)` button when filters are active. |
| `showConfigure` | `boolean` | `true` | Show the `⚙` Visual Configurator button. |
| `showBaseToolbar` | `boolean` | `true` | Show Obsidian Bases' native top bar (Sort, Group, Filter, Properties, New). Set to `false` for a cleaner view with a compact results counter. |
| `showSearch` | `boolean` | `false` | Show a global quick-search box in the header that searches across all visible columns (especially useful when `showBaseToolbar: false`). |
| `maxVisiblePresets` | `number` \| `"all"` | Global setting (`5`) | Maximum presets shown inline before grouping the rest in an overflow dropdown. Use `0` to put all presets in a single dropdown, or `"all"` for unlimited inline buttons. |
| `stickyHeader` | `boolean` | `false` | Keep the filter bar pinned at the top while scrolling long tables. |
| `maxHeight` | `string` | `"84vh"` (when `stickyHeader: true`) | Maximum height for sticky-header blocks (for example `"600px"` or `"75vh"`). |
| `filters` | `FilterDefinition[]` | `[]` | Ordered list of filters to display. |
| `presets` | `PresetDefinition[]` | `[]` | Named one-click filter presets. |
| `state` | `object` | *(managed)* | Saved active filters when global storage is set to `block`. |

### Filter Options (`filters: [...]`)

| Key | Type | Applies To | Description |
| :--- | :--- | :--- | :--- |
| `property` | `string` | All *(required)* | Property name (`author`), file field (`file.name`, `file.mtime`, `tags`), or formula (`formula.used_in`). |
| `label` | `string` | All | Custom display label (defaults to the display name in your `.base` file). |
| `type` | `string` | All | `auto`, `select`, `multiselect`, `text`, `boolean`, `tags`, `range`, `date-range`, or `datetime-range`. |
| `match` | `"any"` \| `"all"` | `multiselect`, `tags` | Default match mode for multi-value fields (`"any"` by default). |
| `multi` | `boolean` | `tags` | Allow selecting multiple tags (`true` by default). |
| `hierarchical` | `boolean` | `tags` | Include parent tags when filtering nested tags like `ai/agents` (`true` by default). |
| `operator` | `string` | `text` | Default text search mode: `contains`, `startsWith`, `endsWith`, or `equals`. |
| `delimiter` | `string` | `select`, `multiselect` | Separator used to split combined string values into separate options (auto-detected for `.join(...)` formulas). |
| `treatNullAsFalse` | `boolean` | `boolean` | Treat blank checkboxes as `No` when filtering for `No` (`false` by default). |
| `includeEmpty` | `boolean` | `select`, `multiselect`, `tags` | Add `(Empty)` and `(Not empty)` options to the dropdown. |
| `options` | `string[]` | `select`, `multiselect` | Optional fixed list of choices. |
| `order` | `string[]` | `select`, `multiselect`, `tags` | Custom sort order for specific options (remaining options follow alphabetically). |
| `placeholder` | `string` | `text` | Custom placeholder text for search inputs. |
| `default` | `any` | All | Default value applied when no saved filter state exists. |

### Preset Options (`presets: [...]`)

| Key | Type | Description |
| :--- | :--- | :--- |
| `name` | `string` | Label shown on the preset button *(required)*. |
| `view` | `string` | Optional view to switch to when activating the preset. |
| `search` | `string` | Optional global search text to apply with the preset (when `showSearch: true`). |
| `values` | `object` | Map of property names to filter values (for example `state: active`, `tags: [ai]`, or `rating: { min: 4 }`). |

### Complete Example

````markdown
```bases-facets
base: Knowledge/Skills.base
view: All
views:
  - All
  - My
  - Obsidian
layout: pills
stickyHeader: true
maxHeight: 75vh
showBaseToolbar: false
rememberState: true
presets:
  - name: My Active
    view: My
    values:
      author: Juanjo Arranz
      state: active
  - name: Top Rated (4+)
    view: All
    values:
      rating:
        min: 4
filters:
  - property: file.name
    label: Name
    type: text
  - property: author
    label: Author
    type: multiselect
  - property: category
    label: Category
    type: multiselect
  - property: formula.used_in
    label: Used In
    type: multiselect
    delimiter: ", "
  - property: tags
    label: Topics
    type: tags
    hierarchical: true
  - property: dependencies
    label: Dependencies
    type: multiselect
    includeEmpty: true
  - property: global
    label: Global
    type: boolean
    treatNullAsFalse: true
  - property: rating
    label: Rating
    type: range
  - property: last_reviewed
    label: Last Reviewed
    type: datetime-range
```
````

---

## Languages

**Bases Facets** ships with built-in translations for **6 languages**:

- **English** (`en`)
- **Español** (`es`)
- **Français** (`fr`)
- **Deutsch** (`de`)
- **Português** (`pt`)
- **Italiano** (`it`)

By default, the plugin automatically follows Obsidian's display language (including regional variants such as `es-MX`, `fr-CA`, `pt-BR`, `de-AT`, or `it-CH`). If Obsidian is set to another language, **Bases Facets** falls back cleanly to **English**.

You can also choose a specific language manually at any time under **Settings → Bases Facets → Language** (`Auto (Obsidian language)` or any of the 6 languages). Changes apply immediately to open notes and settings without restarting Obsidian.

> Want to add another language? Each translation lives in its own file under `src/i18n/locales/`, with automatic key-by-key fallback to English, so contributing a new language is quick and safe.

---

## Plugin Settings

Open **Settings → Bases Facets** to customize global defaults (all changes apply immediately to open notes):

- **Language:** Choose `Auto (Obsidian language)` (default) or force **English**, **Español**, **Français**, **Deutsch**, **Português**, or **Italiano**.
- **Default layout:** Choose between `Pills` (default) and `Inputs`.
- **Active filter storage:** Choose `Workspace` (default, with a counter and **Clear all** button) or `Code block YAML`.
- **Remember active filters by default:** Whether new blocks remember filters unless overridden (`on` by default).
- **Enable BasesView Probe:** Evaluates Bases formulas and complex view filters automatically (`on` by default; can be turned off if you do not use formulas).
- **Cascading facets by default:** Dynamically update dropdown options across filters (`on` by default).
- **Show live counts by default:** Show item counts next to dropdown options (`on` by default).
- **Default visible presets:** Maximum number of presets shown inline before grouping the rest into an overflow dropdown (`5` by default; `0` places all presets in a dropdown, empty means unlimited).
- **Text filter debounce (ms):** Short typing delay before updating the Base (`450` ms by default).
- **Debug mode:** Show an optional diagnostics bar with timing and compiled filter details (`off` by default).

---

## Installation

### Requirements

- **Obsidian 1.10.0 or later** with the core **Bases** plugin enabled.
- Works on both **Desktop** and **Mobile**.

### Community Plugins

1. Open **Settings → Community plugins → Browse**.
2. Search for **Bases Facets**.
3. Click **Install**, then **Enable**.

### Via BRAT (Beta / Pre-release)

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Open **Settings → BRAT → Add Beta plugin** and enter `https://github.com/juanjoarranz/obsidian-bases-facets`.
3. Enable **Bases Facets** in **Settings → Community plugins**.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest release.
2. Copy them into `<your-vault>/.obsidian/plugins/bases-facets/`.
3. Reload Obsidian and enable **Bases Facets** under **Settings → Community plugins**.

---

## Development

```bash
npm install          # Install dependencies
npm run dev          # Watch mode
npm test             # Run unit tests (Vitest)
npm run build        # Type-check and production build
```

---

## Say Thank You

If you enjoy Bases Facets, please consider supporting its development by buying me a coffee on [Ko-fi](https://ko-fi.com/F1F6H4TAR).

[<img src="https://cdn.ko-fi.com/cdn/kofi3.png?v=3" alt="Buy Me a Coffee on Ko-fi" width="150px">](https://ko-fi.com/F1F6H4TAR)

---

## License

[MIT](LICENSE) © Juanjo Arranz
