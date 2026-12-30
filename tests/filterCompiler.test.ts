import { describe, expect, it } from "vitest";
import {
	compileAllFilters,
	compileGlobalSearchFilter,
	compileSingleFilter,
	escapeBasesString,
	mergeColumnSizesIntoBaseConfig,
	mergeCompiledFiltersIntoBase,
	toBasesExpr,
} from "../src/compiler/filterCompiler";
import { normalizeRawValue } from "../src/data/facetEngine";
import {
	buildAutoFiltersFromView,
	inferFormulaDelimiter,
	parseBlockConfig,
	serializeFilterStateForPersistence,
} from "../src/parser/blockParser";
import { buildBlockYamlObject } from "../src/parser/blockSerializer";
import { splicePresetsIntoBlockLines } from "../src/persistence/yamlSplice";
import { DEFAULT_SETTINGS } from "../src/types";
import {
	EMPTY_TOKEN,
	FilterDefinition,
	NormalizedRow,
} from "../src/types";

const sampleRows: NormalizedRow[] = [
	{
		path: "Skills/archify-ja.md",
		values: {
			author: normalizeRawValue("Juanjo Arranz"),
			dependencies: normalizeRawValue(["[[archify]]"]),
			tags: normalizeRawValue(["skills/diagrams/html", "obsidian"], {
				isTagProperty: true,
				hierarchical: true,
			}),
			"formula.used_in": normalizeRawValue("WikiAI, CV", { delimiter: ", " }),
			global: normalizeRawValue(true),
			rating: normalizeRawValue(5),
			updated: normalizeRawValue("2026-09-16"),
		},
	},
];

describe("filterCompiler", () => {
	it("escapes quotes and backslashes safely", () => {
		expect(escapeBasesString('a "b" \\ c')).toBe('a \\"b\\" \\\\ c');
	});

	it("handles bare identifiers and hyphenated note properties", () => {
		expect(toBasesExpr("author")).toBe("author");
		expect(toBasesExpr("file.name")).toBe("file.name");
		expect(toBasesExpr("formula.used_in")).toBe("formula.used_in");
		expect(toBasesExpr("my-prop")).toBe('note["my-prop"]');
	});

	it("compiles multiselect OR, AND, and NOT exclude", () => {
		const def: FilterDefinition = {
			property: "author",
			label: "Author",
			type: "multiselect",
		};
		const hints = { isList: false, isLink: false, isDateFileProp: false };

		expect(
			compileSingleFilter(def, { values: ["A", "B"], match: "any" }, hints)
		).toEqual({
			or: ['author == "A"', 'author == "B"'],
		});

		expect(
			compileSingleFilter(def, { values: ["A", "B"], match: "all" }, hints)
		).toEqual({
			and: ['author == "A"', 'author == "B"'],
		});

		expect(
			compileSingleFilter(
				def,
				{ values: ["A"], match: "any", exclude: true },
				hints
			)
		).toEqual({
			not: ['author == "A"'],
		});
	});

	it("compiles delimited formula filters (formula.used_in)", () => {
		const def: FilterDefinition = {
			property: "formula.used_in",
			label: "Used In",
			type: "multiselect",
			delimiter: ", ",
		};
		const compiled = compileAllFilters(
			[def],
			{ "formula.used_in": { values: ["WikiAI", "global"], match: "any" } },
			sampleRows
		);
		expect(compiled.nodes).toEqual([
			{
				or: [
					'(formula.used_in != null && formula.used_in.toString().split(", ").contains("WikiAI"))',
					'(formula.used_in != null && formula.used_in.toString().split(", ").contains("global"))',
				],
			},
		]);
	});

	it("compiles hierarchical tags using native file.hasTag", () => {
		const def: FilterDefinition = {
			property: "tags",
			label: "Topic",
			type: "tags",
		};
		const compiled = compileAllFilters(
			[def],
			{ tags: { values: ["#skills/obsidian", "ai"], match: "all" } },
			sampleRows
		);
		expect(compiled.nodes).toEqual([
			{
				and: ['file.hasTag("skills/obsidian")', 'file.hasTag("ai")'],
			},
		]);
	});

	it("compiles boolean with treatNullAsFalse", () => {
		const def: FilterDefinition = {
			property: "global",
			label: "Global",
			type: "boolean",
			treatNullAsFalse: true,
		};
		const hints = { isList: false, isLink: false, isDateFileProp: false };
		expect(compileSingleFilter(def, { bool: "yes" }, hints)).toBe("global == true");
		expect(compileSingleFilter(def, { bool: "no" }, hints)).toBe(
			"(global == false || global == null)"
		);
	});

	it("compiles text, numeric range, date range, and empty token", () => {
		const hints = { isList: false, isLink: false, isDateFileProp: false };
		expect(
			compileSingleFilter(
				{ property: "file.name", label: "Name", type: "text" },
				{ query: "Arch", operator: "contains" },
				hints
			)
		).toBe('(file.name != null && file.name.toString().lower().contains("arch"))');

		expect(
			compileSingleFilter(
				{ property: "rating", label: "Rating", type: "range" },
				{ min: 3, max: 5 },
				hints
			)
		).toBe("(rating != null && number(rating) >= 3 && number(rating) <= 5)");

		expect(
			compileSingleFilter(
				{ property: "updated", label: "Updated", type: "date-range" },
				{ from: "2026-01-01", to: "2026-12-31" },
				hints
			)
		).toBe(
			'(updated != null && date(updated).date() >= date("2026-01-01") && date(updated).date() <= date("2026-12-31"))'
		);

		expect(
			compileSingleFilter(
				{ property: "last_reviewed", label: "Reviewed", type: "datetime-range" },
				{ from: "2026-12-28T09:00", to: "2026-12-28T18:30" },
				hints
			)
		).toBe(
			'(last_reviewed != null && date(last_reviewed) >= date("2026-12-28 09:00:00") && date(last_reviewed) <= date("2026-12-28 18:30:59"))'
		);

		expect(
			compileSingleFilter(
				{ property: "file.mtime", label: "Modified", type: "datetime-range" },
				{ from: "2026-12-28T10:00" },
				{ isList: false, isLink: false, isDateFileProp: true }
			)
		).toBe('(file.mtime >= date("2026-12-28 10:00:00"))');

		expect(
			compileSingleFilter(
				{ property: "summary", label: "Summary", type: "select" },
				{ values: [EMPTY_TOKEN] },
				hints
			)
		).toBe("(summary == null || summary.toString().trim().isEmpty())");
	});

	it("merges compiled filters without clobbering existing view filters and moves active view to index 0", () => {
		const baseConfig = {
			filters: 'type == "skill"',
			views: [
				{ type: "table", name: "All", order: ["file.name"] },
				{
					type: "table",
					name: "My",
					filters: { and: ["thirdparty != true"] },
					order: ["file.name"],
				},
			],
		} as any;

		const merged = mergeCompiledFiltersIntoBase(
			baseConfig,
			['author == "Juanjo Arranz"'],
			"My"
		);

		expect(merged.views?.[0].name).toBe("My");
		expect(merged.views?.[0].filters).toEqual({
			and: [{ and: ["thirdparty != true"] }, 'author == "Juanjo Arranz"'],
		});
		expect(merged.views?.[1].name).toBe("All");
		expect(merged.views?.[1].filters).toBe('author == "Juanjo Arranz"');
		// Original must remain untouched
		expect(baseConfig.views[0].name).toBe("All");
	});

	it("parses block config shorthand and serializes filter state cleanly", () => {
		const { config, error } = parseBlockConfig({
			base: "Bases Facets PoC/SKILLS-POC.base#My",
			layout: "pills",
			filters: ["author", { property: "global", type: "boolean" }],
		});
		expect(error).toBeUndefined();
		expect(config?.basePath).toBe("Bases Facets PoC/SKILLS-POC.base");
		expect(config?.view).toBe("My");
		expect(config?.filters.length).toBe(2);

		const serialized = serializeFilterStateForPersistence(config!.filters, {
			author: { values: ["Juanjo Arranz"], match: "any", exclude: false },
			global: { bool: "yes" },
		});
		expect(serialized).toEqual({
			author: ["Juanjo Arranz"],
			global: "yes",
		});
	});

	it("restores auto-typed boolean/text/range filters accurately from persisted state", () => {
		const resolvedBoolDef: FilterDefinition = {
			property: "global",
			label: "Global",
			type: "boolean",
		};
		const resolvedTextDef: FilterDefinition = {
			property: "file.name",
			label: "Name",
			type: "text",
		};

		// Even legacy/array-wrapped boolean values self-heal cleanly
		expect(
			compileAllFilters(
				[resolvedBoolDef, resolvedTextDef],
				{
					global: { bool: "yes" },
					"file.name": { query: "arch", operator: "contains" },
				},
				sampleRows
			).nodes
		).toEqual([
			"global == true",
			'(file.name != null && file.name.toString().lower().contains("arch"))',
		]);
	});

	it("splices presets cleanly before filters and removes presets when empty", () => {
		const fakeYaml = (obj: any) =>
			"presets:\n" +
			obj.presets
				.map(
					(p: any) =>
						`  - name: ${p.name}` +
						(p.view ? `\n    view: ${p.view}` : "") +
						`\n    values:\n      state: ${p.values.state}`
				)
				.join("\n");

		const initialLines = [
			"base: SKILLS.base",
			"layout: pills",
			"filters:",
			"  - state",
			"state:",
			"  filters:",
			"    state: active",
		];

		const withPreset = splicePresetsIntoBlockLines(
			initialLines,
			[{ name: "Activos", view: "My", values: { state: "active" } }],
			fakeYaml
		);

		expect(withPreset.indexOf("presets:")).toBe(2);
		expect(withPreset.indexOf("filters:")).toBeGreaterThan(2);
		expect(withPreset).toContain("    view: My");
		expect(withPreset).toContain("state:");

		const cleared = splicePresetsIntoBlockLines(withPreset, [], fakeYaml);
		expect(cleared).toEqual(initialLines);
	});

	it("serializes visual configurator drafts cleanly while preserving presets and state", () => {
		const blockStorageSettings = {
			...DEFAULT_SETTINGS,
			persistenceStorage: "block" as const,
		};
		const yamlObj = buildBlockYamlObject(
			{
				basePath: "Bases Facets PoC/SKILLS-POC.base",
				view: "All",
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: false,
				showSearch: false,
				stickyHeader: true,
				maxHeight: "65vh",
				filters: [
					{ property: "author", label: "Author", type: "multiselect" },
					{
						property: "formula.used_in",
						label: "Used In",
						type: "multiselect",
						delimiter: ", ",
					},
					{
						property: "global",
						label: "Global",
						type: "boolean",
						treatNullAsFalse: true,
					},
				],
			},
			blockStorageSettings,
			{
				presets: [{ name: "Mine", values: { author: ["Juanjo"] } }],
				state: { view: "My", filters: { global: "yes" } },
			}
		);

		expect(yamlObj.base).toBe("Bases Facets PoC/SKILLS-POC.base");
		expect(yamlObj.view).toBe("All");
		expect("persist" in yamlObj).toBe(false);
		expect("rememberState" in yamlObj).toBe(false); // matches default true
		expect(yamlObj.presets).toEqual([{ name: "Mine", values: { author: ["Juanjo"] } }]);
		expect(yamlObj.filters).toEqual([
			{ property: "author", label: "Author", type: "multiselect" },
			{
				property: "formula.used_in",
				label: "Used In",
				type: "multiselect",
				delimiter: ", ",
			},
			{
				property: "global",
				label: "Global",
				type: "boolean",
				treatNullAsFalse: true,
			},
		]);
		expect(yamlObj.state).toEqual({ view: "My", filters: { global: "yes" } });
		expect(yamlObj.showBaseToolbar).toBe(false);
		expect(yamlObj.stickyHeader).toBe(true);
		expect(yamlObj.maxHeight).toBe("65vh");
		// Non-overridden defaults stay omitted to keep YAML clean
		expect("faceted" in yamlObj).toBe(false);
		expect("showReset" in yamlObj).toBe(false);

		// Legacy `persist: none` maps cleanly to `rememberState: false`
		const legacyNone = parseBlockConfig({
			base: "SKILLS.base",
			persist: "none",
		});
		expect(legacyNone.config?.rememberState).toBe(false);
	});

	it("auto-detects .join() delimiter on chained Bases formulas for autoFilters", () => {
		const baseCfg = {
			formulas: {
				target_names:
					'if(targets, list(targets).map(value.toString().replace(/^.*[\\\\/]/, "")).join(", "), "")',
				used_in: 'if(global, "global", formula.target_names)',
			},
			views: [
				{
					type: "table",
					name: "All",
					order: ["file.name", "formula.used_in"],
				},
			],
		} as any;

		expect(inferFormulaDelimiter("formula.used_in", baseCfg)).toBe(", ");
		const autoDefs = buildAutoFiltersFromView(baseCfg, "All");
		const usedInDef = autoDefs.find((d) => d.property === "formula.used_in");
		expect(usedInDef?.delimiter).toBe(", ");
	});

	it("merges resized columnSize back into the target view without touching other views or filters", () => {
		const baseCfg = {
			filters: 'type == "skill"',
			views: [
				{
					type: "table",
					name: "All",
					order: ["file.name", "summary"],
					columnSize: { "file.name": 200 },
				},
				{
					type: "table",
					name: "My",
					filters: "thirdparty != true",
					order: ["file.name", "summary"],
				},
			],
		} as any;

		const { nextConfig, changed } = mergeColumnSizesIntoBaseConfig(
			baseCfg,
			"All",
			{ summary: 340, "formula.used_in": 175 }
		);

		expect(changed).toBe(true);
		expect((nextConfig.views?.[0] as any).columnSize).toEqual({
			"file.name": 200,
			"note.summary": 340,
			"formula.used_in": 175,
		});
		expect((nextConfig.views?.[1] as any).columnSize).toBeUndefined();
		expect(nextConfig.filters).toBe('type == "skill"');
	});

	it("parses, serializes, and enforces a visible views subset (omitting when all views are selected)", () => {
		const { config, error } = parseBlockConfig({
			base: "SKILLS.base",
			view: "My",
			views: ["All", "My", "Obsidian", "My"],
		});
		expect(error).toBeUndefined();
		expect(config?.views).toEqual(["All", "My", "Obsidian"]);

		const baseCfg = {
			views: [
				{ type: "table", name: "All" },
				{ type: "table", name: "My" },
				{ type: "cards", name: "Gallery" },
				{ type: "table", name: "Obsidian" },
			],
		} as any;

		// Merging with allowedViews filters out Gallery and puts active view "My" first
		const merged = mergeCompiledFiltersIntoBase(
			baseCfg,
			['category == "obsidian"'],
			"My",
			["All", "My", "Obsidian"]
		);
		expect((merged.views ?? []).map((v) => v.name)).toEqual([
			"My",
			"All",
			"Obsidian",
		]);

		// Fallback to all views when allowedViews contains only stale/deleted names
		const fallbackMerged = mergeCompiledFiltersIntoBase(
			baseCfg,
			[],
			"All",
			["NonExistent"]
		);
		expect((fallbackMerged.views ?? []).map((v) => v.name)).toEqual([
			"All",
			"My",
			"Gallery",
			"Obsidian",
		]);

		// Serializer emits `views:` only when a strict subset is chosen
		const subsetYaml = buildBlockYamlObject(
			{
				basePath: "SKILLS.base",
				view: "My",
				views: ["All", "My"],
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: true,
				showSearch: false,
				stickyHeader: false,
				filters: [],
			},
			DEFAULT_SETTINGS,
			{ baseConfig: baseCfg }
		);
		expect(subsetYaml.views).toEqual(["All", "My"]);
		expect(subsetYaml.showSearch).toBeUndefined();

		const allSelectedYaml = buildBlockYamlObject(
			{
				basePath: "SKILLS.base",
				view: "All",
				views: ["All", "My", "Gallery", "Obsidian"],
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: true,
				showSearch: true,
				stickyHeader: false,
				filters: [],
			},
			DEFAULT_SETTINGS,
			{ baseConfig: baseCfg }
		);
		expect(allSelectedYaml.views).toBeUndefined();
		expect(allSelectedYaml.showSearch).toBe(true);
	});

	it("compiles global quick-search queries across columns with multi-word AND semantics", () => {
		const single = compileGlobalSearchFilter("Obsidian", [
			"file.name",
			"summary",
			"tags",
		]);
		expect(single.node).toEqual({
			or: [
				'(file.name != null && file.name.toString().lower().contains("obsidian"))',
				'(summary != null && summary.toString().lower().contains("obsidian"))',
				'(file.tags != null && file.tags.toString().lower().contains("obsidian"))',
			],
		});

		const multi = compileGlobalSearchFilter("juanjo pdf", ["file.name", "author"]);
		expect(multi.node).toEqual({
			and: [
				{
					or: [
						'(file.name != null && file.name.toString().lower().contains("juanjo"))',
						'(author != null && author.toString().lower().contains("juanjo"))',
					],
				},
				{
					or: [
						'(file.name != null && file.name.toString().lower().contains("pdf"))',
						'(author != null && author.toString().lower().contains("pdf"))',
					],
				},
			],
		});

		expect(compileGlobalSearchFilter("   ", ["file.name"]).node).toBeNull();
	});

	it("parses and serializes preset global search queries (combined or search-only)", () => {
		const { config, error } = parseBlockConfig({
			base: "SKILLS.base",
			showSearch: true,
			presets: [
				{
					name: "Obsidian Articles",
					search: "article",
					values: { category: "obsidian" },
				},
				{
					name: "Only Search",
					search: "pdf",
				},
			],
		});
		expect(error).toBeUndefined();
		expect(config?.presets).toEqual([
			{
				name: "Obsidian Articles",
				search: "article",
				values: { category: "obsidian" },
			},
			{
				name: "Only Search",
				search: "pdf",
				values: {},
			},
		]);

		const serialized = buildBlockYamlObject(
			{
				basePath: "SKILLS.base",
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: false,
				showSearch: true,
				stickyHeader: false,
				filters: [],
			},
			DEFAULT_SETTINGS,
			{ presets: config!.presets }
		);
		expect(serialized.presets).toEqual([
			{
				name: "Obsidian Articles",
				search: "article",
				values: { category: "obsidian" },
			},
			{
				name: "Only Search",
				search: "pdf",
			},
		]);
	});
});
