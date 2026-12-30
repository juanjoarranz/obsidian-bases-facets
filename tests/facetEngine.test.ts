import { describe, expect, it } from "vitest";
import {
	collectTextCandidates,
	computeDiscreteModeCapabilities,
	computeFacetOptions,
	computeTextSuggestionsFromCandidates,
	expandHierarchicalTag,
	extractLinkDisplayText,
	filterRows,
	findConflictingFilters,
	getCompatibleFilterTypes,
	normalizeRawValue,
	resolveFilterType,
	rowMatchesGlobalSearch,
	supportsAllMatchMode,
} from "../src/data/facetEngine";
import { FilterDefinition, NormalizedRow } from "../src/types";

function makeRow(
	path: string,
	data: {
		author: string;
		category: string;
		tags: string[];
		global: boolean | null;
		usedIn: string;
		rating: number | null;
	}
): NormalizedRow {
	return {
		path,
		values: {
			author: normalizeRawValue(data.author),
			category: normalizeRawValue(data.category),
			tags: normalizeRawValue(data.tags, {
				isTagProperty: true,
				hierarchical: true,
			}),
			global: normalizeRawValue(data.global),
			"formula.used_in": normalizeRawValue(data.usedIn, { delimiter: ", " }),
			rating: normalizeRawValue(data.rating),
		},
	};
}

const rows: NormalizedRow[] = [
	makeRow("a.md", {
		author: "Juanjo",
		category: "obsidian",
		tags: ["skills/obsidian", "callouts"],
		global: true,
		usedIn: "global",
		rating: 5,
	}),
	makeRow("b.md", {
		author: "Juanjo",
		category: "engineering",
		tags: ["skills/diagrams/svg"],
		global: false,
		usedIn: "WikiAI, CV",
		rating: 4,
	}),
	makeRow("c.md", {
		author: "Anthropic",
		category: "engineering",
		tags: ["skills/meta"],
		global: null,
		usedIn: "CV",
		rating: 3,
	}),
];

const defs: FilterDefinition[] = [
	{ property: "author", label: "Author", type: "multiselect" },
	{ property: "category", label: "Category", type: "multiselect" },
	{ property: "tags", label: "Topic", type: "tags", hierarchical: true },
	{ property: "global", label: "Global", type: "boolean", treatNullAsFalse: true },
	{ property: "formula.used_in", label: "Used In", type: "multiselect", delimiter: ", " },
	{ property: "rating", label: "Rating", type: "range" },
];

describe("facetEngine", () => {
	it("expands hierarchical tags cleanly", () => {
		expect(expandHierarchicalTag("#skills/diagrams/svg")).toEqual([
			"skills",
			"skills/diagrams",
			"skills/diagrams/svg",
		]);
	});

	it("extracts display text from wikilinks and markdown links", () => {
		expect(extractLinkDisplayText("[[01-HUB/archify|Archify]]")).toEqual({
			text: "archify",
			isLink: true,
		});
		expect(extractLinkDisplayText("[Obsidian](https://obsidian.md)")).toEqual({
			text: "Obsidian",
			isLink: true,
		});
	});

	it("computes cascading faceted counts excluding the filter itself", () => {
		const state = {
			author: { values: ["Juanjo"], match: "any" as const },
		};

		// Category options should only reflect Juanjo's rows (obsidian: 1, engineering: 1)
		const catOpts = computeFacetOptions(rows, defs, defs[1], state, true);
		expect(catOpts.map((o) => [o.value, o.count])).toEqual([
			["engineering", 1],
			["obsidian", 1],
		]);

		// Author options exclude self so Anthropic (1) remains selectable
		const authorOpts = computeFacetOptions(rows, defs, defs[0], state, true);
		expect(authorOpts.map((o) => [o.value, o.count, o.selected])).toEqual([
			["Anthropic", 1, false],
			["Juanjo", 2, true],
		]);
	});

	it("splits delimited formula values into distinct facet options", () => {
		const usedInOpts = computeFacetOptions(rows, defs, defs[4], {}, true);
		expect(usedInOpts.map((o) => [o.value, o.count])).toEqual([
			["CV", 2],
			["global", 1],
			["WikiAI", 1],
		]);
	});

	it("filters boolean with treatNullAsFalse and range bounds", () => {
		const nonGlobal = filterRows(rows, defs, { global: { bool: "no" } });
		expect(nonGlobal.map((r) => r.path)).toEqual(["b.md", "c.md"]);

		const highRated = filterRows(rows, defs, { rating: { min: 4 } });
		expect(highRated.map((r) => r.path)).toEqual(["a.md", "b.md"]);
	});

	it("infers filter types automatically for auto definitions", () => {
		expect(
			resolveFilterType({ property: "global", label: "Global", type: "auto" }, rows)
		).toBe("boolean");
		expect(
			resolveFilterType({ property: "rating", label: "Rating", type: "auto" }, rows)
		).toBe("range");
		expect(
			resolveFilterType({ property: "tags", label: "Tags", type: "auto" }, rows)
		).toBe("tags");

		const dtRows: NormalizedRow[] = [
			{
				path: "x.md",
				values: {
					created: normalizeRawValue("2026-12-28"),
					last_reviewed: normalizeRawValue("2026-12-28T14:30"),
				},
			},
		];
		expect(
			resolveFilterType({ property: "created", label: "Created", type: "auto" }, dtRows)
		).toBe("date-range");
		expect(
			resolveFilterType(
				{ property: "last_reviewed", label: "Reviewed", type: "auto" },
				dtRows
			)
		).toBe("datetime-range");

		const dtDef: FilterDefinition = {
			property: "last_reviewed",
			label: "Reviewed",
			type: "datetime-range",
		};
		expect(
			filterRows(dtRows, [dtDef], {
				last_reviewed: { from: "2026-12-28T09:00", to: "2026-12-28T15:00" },
			}).length
		).toBe(1);
		expect(
			filterRows(dtRows, [dtDef], {
				last_reviewed: { from: "2026-12-28T15:00", to: "2026-12-28T18:00" },
			}).length
		).toBe(0);
	});

	it("identifies individual conflicting filters when switching to a narrower view", () => {
		// Simulate view "My" containing only Juanjo's rows
		const myRows = rows.filter((r) => r.values.author.tokens[0] === "Juanjo");
		const conflicts = findConflictingFilters(myRows, defs, {
			author: { values: ["Anthropic"], match: "any" },
			category: { values: ["engineering"], match: "any" },
		});
		expect(conflicts).toEqual({
			properties: ["author"],
			labels: ["Author"],
		});
	});

	it("returns only data-compatible filter types for each property kind", () => {
		const mixedRows: NormalizedRow[] = [
			{
				path: "a.md",
				values: {
					"file.name": normalizeRawValue("archify-ja"),
					author: normalizeRawValue("Juanjo Arranz"),
					global: normalizeRawValue(true),
					rating: normalizeRawValue(5),
					created: normalizeRawValue("2026-12-28"),
					last_reviewed: normalizeRawValue("2026-12-28T14:30"),
					dependencies: normalizeRawValue(["[[archify]]"]),
				},
			},
		];

		expect(getCompatibleFilterTypes("file.name", mixedRows)).toEqual([
			"text",
			"select",
			"multiselect",
		]);
		expect(getCompatibleFilterTypes("tags", mixedRows)).toEqual(["tags"]);
		expect(getCompatibleFilterTypes("file.tags", mixedRows)).toEqual(["tags"]);
		expect(getCompatibleFilterTypes("global", mixedRows)).toEqual(["boolean"]);
		expect(getCompatibleFilterTypes("file.mtime", mixedRows)).toEqual([
			"datetime-range",
			"date-range",
		]);
		expect(getCompatibleFilterTypes("file.size", mixedRows)).toEqual(["range"]);
		expect(getCompatibleFilterTypes("created", mixedRows)).toEqual([
			"date-range",
			"select",
			"multiselect",
		]);
		expect(getCompatibleFilterTypes("last_reviewed", mixedRows)).toEqual([
			"datetime-range",
			"date-range",
		]);
		expect(getCompatibleFilterTypes("rating", mixedRows)).toEqual([
			"range",
			"select",
			"multiselect",
		]);
		expect(getCompatibleFilterTypes("author", mixedRows)).toEqual([
			"select",
			"multiselect",
			"text",
		]);
		expect(getCompatibleFilterTypes("dependencies", mixedRows)).toEqual([
			"multiselect",
			"select",
			"text",
		]);
		// Formula cannot be `tags`
		expect(getCompatibleFilterTypes("formula.used_in", mixedRows)).not.toContain(
			"tags"
		);
	});

	it("enables ALL match mode only for multi-value fields", () => {
		const sampleRows: NormalizedRow[] = [
			{
				path: "a.md",
				values: {
					category: normalizeRawValue("obsidian"),
					author: normalizeRawValue("Juanjo"),
					dependencies: normalizeRawValue(["[[archify]]"]),
					"formula.used_in": normalizeRawValue("WikiAI, DevFrench", {
						delimiter: ", ",
					}),
				},
			},
		];

		// Single-value fields -> ALL disabled
		expect(
			supportsAllMatchMode({ property: "category", type: "multiselect" }, sampleRows)
		).toBe(false);
		expect(
			supportsAllMatchMode(
				{ property: "author", type: "multiselect" },
				sampleRows,
				"text"
			)
		).toBe(false);
		expect(
			supportsAllMatchMode({ property: "file.name", type: "multiselect" }, sampleRows)
		).toBe(false);

		// Multi-value fields -> ALL enabled
		expect(
			supportsAllMatchMode({ property: "tags", type: "tags" }, sampleRows)
		).toBe(true);
		expect(
			supportsAllMatchMode({ property: "dependencies", type: "multiselect" }, sampleRows)
		).toBe(true);
		expect(
			supportsAllMatchMode(
				{ property: "formula.used_in", type: "multiselect", delimiter: ", " },
				sampleRows
			)
		).toBe(true);
		// Obsidian declared `multitext` enables ALL even when current rows only have 0/1 items
		expect(
			supportsAllMatchMode(
				{ property: "targets", type: "multiselect" },
				[],
				"multitext"
			)
		).toBe(true);
	});

	it("hides NOT when the sole available option covers 100% of candidate rows, and disables NOT when all options are selected", () => {
		const writingRows: NormalizedRow[] = [
			{
				path: "w1.md",
				values: {
					category: normalizeRawValue("writing"),
					author: normalizeRawValue("Juanjo"),
					dependencies: normalizeRawValue(["[[archify]]"]),
				},
			},
			{
				path: "w2.md",
				values: {
					category: normalizeRawValue("writing"),
					author: normalizeRawValue("Juanjo"),
					dependencies: normalizeRawValue(null),
				},
			},
		];
		const localDefs: FilterDefinition[] = [
			{ property: "category", label: "Category", type: "multiselect" },
			{ property: "author", label: "Author", type: "multiselect" },
			{ property: "dependencies", label: "Dependencies", type: "multiselect" },
		];

		// Case 1: Only 1 author ("Juanjo") covering 2/2 rows -> hide NOT completely
		const authorOpts = computeFacetOptions(
			writingRows,
			localDefs,
			localDefs[1],
			{ category: { values: ["writing"], match: "any" } },
			true
		);
		const authorCaps = computeDiscreteModeCapabilities(
			writingRows,
			localDefs,
			localDefs[1],
			{
				category: { values: ["writing"], match: "any" },
				author: { values: ["Juanjo"], match: "any" },
			},
			true,
			authorOpts
		);
		expect(authorCaps).toEqual({
			hasMultipleOptions: false,
			showAll: false,
			allWouldYieldZero: false,
			showNot: false,
			notWouldYieldZero: true,
		});

		// Case 2: Only 1 dependency ("archify") covering 1/2 rows (other row is empty) -> NOT IS viable!
		const depOpts = computeFacetOptions(
			writingRows,
			localDefs,
			localDefs[2],
			{ category: { values: ["writing"], match: "any" } },
			true
		);
		const depCaps = computeDiscreteModeCapabilities(
			writingRows,
			localDefs,
			localDefs[2],
			{
				category: { values: ["writing"], match: "any" },
				dependencies: { values: ["archify"], match: "any" },
			},
			true,
			depOpts
		);
		expect(depCaps).toEqual({
			hasMultipleOptions: false,
			showAll: false,
			allWouldYieldZero: false,
			showNot: true,
			notWouldYieldZero: false,
		});

		// Case 3: NOT already active -> ALWAYS keep showNot=true so user can toggle it off
		const activeNotCaps = computeDiscreteModeCapabilities(
			writingRows,
			localDefs,
			localDefs[1],
			{
				category: { values: ["writing"], match: "any" },
				author: { values: ["Juanjo"], match: "any", exclude: true },
			},
			true,
			authorOpts
		);
		expect(activeNotCaps.showNot).toBe(true);
		expect(activeNotCaps.notWouldYieldZero).toBe(false);

		// Case 4: 2 authors -> NOT enabled when 1 selected, disabled (`notWouldYieldZero: true`) when both selected
		const twoAuthorRows: NormalizedRow[] = [
			...writingRows,
			{
				path: "w3.md",
				values: {
					category: normalizeRawValue("writing"),
					author: normalizeRawValue("Anthropic"),
					dependencies: normalizeRawValue(null),
				},
			},
		];
		const twoOpts = computeFacetOptions(
			twoAuthorRows,
			localDefs,
			localDefs[1],
			{ category: { values: ["writing"], match: "any" } },
			true
		);
		const oneSelectedCaps = computeDiscreteModeCapabilities(
			twoAuthorRows,
			localDefs,
			localDefs[1],
			{ author: { values: ["Juanjo"], match: "any" } },
			true,
			twoOpts
		);
		expect(oneSelectedCaps).toEqual({
			hasMultipleOptions: true,
			showAll: false,
			allWouldYieldZero: false,
			showNot: true,
			notWouldYieldZero: false,
		});
		const allSelectedCaps = computeDiscreteModeCapabilities(
			twoAuthorRows,
			localDefs,
			localDefs[1],
			{ author: { values: ["Juanjo", "Anthropic"], match: "any" } },
			true,
			twoOpts
		);
		expect(allSelectedCaps).toEqual({
			hasMultipleOptions: true,
			showAll: false,
			allWouldYieldZero: true,
			showNot: true,
			notWouldYieldZero: true,
		});
	});

	it("enforces strict ALL viability and computes co-occurrence counts in ALL mode", () => {
		const multiRows: NormalizedRow[] = [
			{
				path: "r1.md",
				values: {
					"formula.used_in": normalizeRawValue("CV", { delimiter: ", " }),
				},
			},
			{
				path: "r2.md",
				values: {
					"formula.used_in": normalizeRawValue("WikiAI, DevFrench", {
						delimiter: ", ",
					}),
				},
			},
			{
				path: "r3.md",
				values: {
					"formula.used_in": normalizeRawValue("global", { delimiter: ", " }),
				},
			},
		];
		const usedDef: FilterDefinition = {
			property: "formula.used_in",
			label: "Used In",
			type: "multiselect",
			delimiter: ", ",
		};

		const optsAny = computeFacetOptions(multiRows, [usedDef], usedDef, {}, true);

		// Disjoint pair (CV + DevFrench) -> ALL disabled in BOTH positive and NOT modes (strict)
		const disjointPos = computeDiscreteModeCapabilities(
			multiRows,
			[usedDef],
			usedDef,
			{ "formula.used_in": { values: ["CV", "DevFrench"], match: "any" } },
			true,
			optsAny
		);
		expect(disjointPos.showAll).toBe(true);
		expect(disjointPos.allWouldYieldZero).toBe(true);

		const disjointNeg = computeDiscreteModeCapabilities(
			multiRows,
			[usedDef],
			usedDef,
			{
				"formula.used_in": {
					values: ["CV", "DevFrench"],
					match: "any",
					exclude: true,
				},
			},
			true,
			optsAny
		);
		expect(disjointNeg.allWouldYieldZero).toBe(true);

		// Overlapping pair (WikiAI + DevFrench) -> ALL enabled
		const overlapPos = computeDiscreteModeCapabilities(
			multiRows,
			[usedDef],
			usedDef,
			{ "formula.used_in": { values: ["WikiAI", "DevFrench"], match: "any" } },
			true,
			optsAny
		);
		expect(overlapPos.showAll).toBe(true);
		expect(overlapPos.allWouldYieldZero).toBe(false);

		// Co-occurrence counts when ALL mode is active with DevFrench selected
		const optsAll = computeFacetOptions(
			multiRows,
			[usedDef],
			usedDef,
			{ "formula.used_in": { values: ["DevFrench"], match: "all" } },
			true
		);
		const byVal = Object.fromEntries(optsAll.map((o) => [o.value, o.count]));
		expect(byVal).toEqual({
			CV: 0,
			DevFrench: 1,
			global: 0,
			WikiAI: 1,
		});
	});

	it("matches global quick-search terms across multiple columns", () => {
		const row: NormalizedRow = {
			path: "pdf-bookmarks.md",
			values: {
				"file.name": normalizeRawValue("pdf-generate-bookmarks"),
				author: normalizeRawValue("Juanjo Arranz"),
				tags: normalizeRawValue(["skills/pdf", "automation"], {
					isTagProperty: true,
				}),
			},
		};
		const props = ["file.name", "author", "tags"];
		expect(rowMatchesGlobalSearch(row, props, "pdf")).toBe(true);
		expect(rowMatchesGlobalSearch(row, props, "juanjo automation")).toBe(true);
		expect(rowMatchesGlobalSearch(row, props, "juanjo python")).toBe(false);
		expect(rowMatchesGlobalSearch(row, props, "   ")).toBe(true);
	});

	it("produces operator-aware text suggestions with automatic fuzzy fallback", () => {
		const textRows: NormalizedRow[] = [
			{
				path: "a.md",
				values: { "file.name": normalizeRawValue("JAI Dev Flow") },
			},
			{
				path: "b.md",
				values: { "file.name": normalizeRawValue("Flowchart Guide") },
			},
			{
				path: "c.md",
				values: { "file.name": normalizeRawValue("Obsidian Workflow") },
			},
		];
		const nameDef: FilterDefinition = {
			property: "file.name",
			label: "Name",
			type: "text",
		};
		const cands = collectTextCandidates(textRows, [nameDef], nameDef, {}, true);
		expect(cands.map((c) => c.value)).toEqual([
			"Flowchart Guide",
			"JAI Dev Flow",
			"Obsidian Workflow",
		]);

		// 1. Literal contains prioritizes startsWith -> word-boundary -> middle match
		const containsRes = computeTextSuggestionsFromCandidates(cands, "flow", "contains");
		expect(containsRes.isFuzzyFallback).toBe(false);
		expect(containsRes.items.map((i) => i.value)).toEqual([
			"Flowchart Guide",
			"JAI Dev Flow",
			"Obsidian Workflow",
		]);
		expect(containsRes.items[0].matchRanges).toEqual([[0, 4]]);

		// 2. startsWith restricts strictly to prefix matches
		const startsRes = computeTextSuggestionsFromCandidates(cands, "flow", "startsWith");
		expect(startsRes.isFuzzyFallback).toBe(false);
		expect(startsRes.items.map((i) => i.value)).toEqual(["Flowchart Guide"]);

		// 3. endsWith restricts strictly to suffix matches
		const endsRes = computeTextSuggestionsFromCandidates(cands, "flow", "endsWith");
		expect(endsRes.isFuzzyFallback).toBe(false);
		expect(endsRes.items.map((i) => i.value)).toEqual([
			"JAI Dev Flow",
			"Obsidian Workflow",
		]);

		// 4. Abbreviation with 0 literal matches triggers fuzzy fallback automatically
		const fuzzyRes = computeTextSuggestionsFromCandidates(cands, "jdf", "contains");
		expect(fuzzyRes.isFuzzyFallback).toBe(true);
		expect(fuzzyRes.items.map((i) => i.value)).toEqual(["JAI Dev Flow"]);
		expect(fuzzyRes.items[0].matchRanges.length).toBeGreaterThan(0);

		// 5. Empty query returns no suggestions (keeps popover compact)
		expect(
			computeTextSuggestionsFromCandidates(cands, "  ", "contains").items
		).toEqual([]);
	});
});
