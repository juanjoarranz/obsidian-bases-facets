import type { BasesConfigFile } from "obsidian";
import {
	BasesFilterNode,
	EMPTY_TOKEN,
	FilterDefinition,
	FilterStateMap,
	FilterValue,
	NOT_EMPTY_TOKEN,
	NormalizedRow,
} from "../types";

/**
 * Escape a string literal for safe embedding inside double-quoted Obsidian Bases expressions.
 */
export function escapeBasesString(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/"/g, '\\"')
		.replace(/\r/g, "\\r")
		.replace(/\n/g, "\\n");
}

function quoteBasesString(value: string): string {
	return `"${escapeBasesString(value)}"`;
}

/**
 * Convert a normalized property key into the expression identifier expected by Obsidian Bases.
 */
export function toBasesExpr(property: string): string {
	const trimmed = property.trim();
	if (
		trimmed.startsWith("file.") ||
		trimmed.startsWith("formula.") ||
		trimmed.startsWith("note.")
	) {
		return trimmed;
	}
	// If property contains characters not valid in bare identifiers (spaces, hyphens, etc.),
	// Obsidian Bases allows note["prop-name"] syntax.
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
		return `note[${quoteBasesString(trimmed)}]`;
	}
	return trimmed;
}

export interface PropertyRuntimeHints {
	isList: boolean;
	isLink: boolean;
	isDateFileProp: boolean;
}

/**
 * Inspect normalized rows to infer whether a property stores lists or links in the dataset.
 */
export function inferPropertyHints(
	property: string,
	rows: NormalizedRow[]
): PropertyRuntimeHints {
	let isList = false;
	let isLink = false;
	for (const row of rows) {
		const cell = row.values[property];
		if (!cell || cell.isEmpty) continue;
		if (cell.isList) isList = true;
		if (cell.isLink) isLink = true;
		if (isList && isLink) break;
	}
	const isDateFileProp = property === "file.ctime" || property === "file.mtime";
	return { isList, isLink, isDateFileProp };
}

function compileSingleDiscreteMatch(
	def: FilterDefinition,
	token: string,
	hints: PropertyRuntimeHints
): string {
	const expr = toBasesExpr(def.property);

	if (token === EMPTY_TOKEN) {
		if (hints.isList) {
			return `(${expr} == null || ${expr}.isEmpty())`;
		}
		return `(${expr} == null || ${expr}.toString().trim().isEmpty())`;
	}

	if (token === NOT_EMPTY_TOKEN) {
		if (hints.isList) {
			return `(${expr} != null && !${expr}.isEmpty())`;
		}
		return `(${expr} != null && !${expr}.toString().trim().isEmpty())`;
	}

	// Tags use native file.hasTag(...) which supports hierarchy (#a/b matches #a)
	if (def.type === "tags" || def.property === "tags" || def.property === "file.tags") {
		const cleanTag = token.replace(/^#/, "");
		return `file.hasTag(${quoteBasesString(cleanTag)})`;
	}

	// Delimited string or formula (e.g. formula.used_in with delimiter ", ")
	if (def.delimiter) {
		return `(${expr} != null && ${expr}.toString().split(${quoteBasesString(def.delimiter)}).contains(${quoteBasesString(token)}))`;
	}

	// List property (may contain plain strings or wikilinks like [[archify]])
	if (hints.isList) {
		const q = quoteBasesString(token);
		if (hints.isLink) {
			return `(${expr} != null && (${expr}.contains(link(${q})) || list(${expr}).map(value.toString().replace(/^\\[\\[|\\]\\]$/g, "").replace(/\\|.*$/, "")).contains(${q})))`;
		}
		return `(${expr} != null && list(${expr}).map(value.toString()).contains(${q}))`;
	}

	// Scalar wikilink property
	if (hints.isLink) {
		const q = quoteBasesString(token);
		return `(${expr} != null && (${expr} == link(${q}) || ${expr}.toString().replace(/^\\[\\[|\\]\\]$/g, "").replace(/\\|.*$/, "") == ${q}))`;
	}

	// Standard scalar property
	return `${expr} == ${quoteBasesString(token)}`;
}

/**
 * Compile a single filter definition + runtime value into a BasesFilterNode (or null if inactive).
 */
export function compileSingleFilter(
	def: FilterDefinition,
	value: FilterValue | undefined,
	hints: PropertyRuntimeHints
): BasesFilterNode | null {
	if (!value) return null;
	const expr = toBasesExpr(def.property);

	// 1. Boolean tri-state
	if (value.bool === "yes" || value.bool === "no") {
		if (value.bool === "yes") {
			return `${expr} == true`;
		}
		if (def.treatNullAsFalse) {
			return `(${expr} == false || ${expr} == null)`;
		}
		return `${expr} == false`;
	}

	// 2. Text search
	if (typeof value.query === "string" && value.query.trim().length > 0) {
		const q = quoteBasesString(value.query.trim().toLowerCase());
		const op = value.operator ?? def.operator ?? "contains";
		const target = `${expr}.toString().lower()`;
		switch (op) {
			case "startsWith":
				return `(${expr} != null && ${target}.startsWith(${q}))`;
			case "endsWith":
				return `(${expr} != null && ${target}.endsWith(${q}))`;
			case "equals":
				return `(${expr} != null && ${target} == ${q})`;
			case "contains":
			default:
				return `(${expr} != null && ${target}.contains(${q}))`;
		}
	}

	// 3. Numeric range
	if (value.min !== undefined || value.max !== undefined) {
		const parts: string[] = [`${expr} != null`];
		if (value.min !== undefined && !Number.isNaN(value.min)) {
			parts.push(`number(${expr}) >= ${value.min}`);
		}
		if (value.max !== undefined && !Number.isNaN(value.max)) {
			parts.push(`number(${expr}) <= ${value.max}`);
		}
		return parts.length > 1 ? `(${parts.join(" && ")})` : null;
	}

	// 4. Date / Datetime range
	if (value.from || value.to) {
		const isDateTime =
			def.type === "datetime-range" ||
			Boolean(value.from?.includes("T")) ||
			Boolean(value.to?.includes("T"));

		const parts: string[] = [];
		if (!hints.isDateFileProp) {
			parts.push(`${expr} != null`);
		}

		if (isDateTime) {
			// Full timestamp comparison: Obsidian Bases `date("YYYY-MM-DD HH:mm:ss")`
			const dtExpr = hints.isDateFileProp ? expr : `date(${expr})`;
			const formatBound = (rawBound: string, isUpper: boolean): string => {
				const clean = rawBound.trim().replace("T", " ");
				if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(clean)) {
					return clean;
				}
				if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(clean)) {
					return `${clean}:${isUpper ? "59" : "00"}`;
				}
				const ymd = clean.slice(0, 10);
				return `${ymd} ${isUpper ? "23:59:59" : "00:00:00"}`;
			};

			if (value.from) {
				parts.push(
					`${dtExpr} >= date(${quoteBasesString(formatBound(value.from, false))})`
				);
			}
			if (value.to) {
				parts.push(
					`${dtExpr} <= date(${quoteBasesString(formatBound(value.to, true))})`
				);
			}
		} else {
			// Day-granularity comparison: strip time via `.date()` so end-of-day timestamps match
			const dayExpr = hints.isDateFileProp
				? `${expr}.date()`
				: `date(${expr}).date()`;
			if (value.from) {
				parts.push(
					`${dayExpr} >= date(${quoteBasesString(value.from.slice(0, 10))})`
				);
			}
			if (value.to) {
				parts.push(
					`${dayExpr} <= date(${quoteBasesString(value.to.slice(0, 10))})`
				);
			}
		}
		return parts.length > 0 ? `(${parts.join(" && ")})` : null;
	}

	// 5. Discrete selection (select, multiselect, tags)
	if (value.values && value.values.length > 0) {
		const expressions = value.values.map((tok) =>
			compileSingleDiscreteMatch(def, tok, hints)
		);
		const matchMode = value.match ?? def.match ?? "any";

		let node: BasesFilterNode;
		if (expressions.length === 1) {
			node = expressions[0];
		} else if (matchMode === "all") {
			node = { and: expressions };
		} else {
			node = { or: expressions };
		}

		if (value.exclude) {
			return { not: [node] };
		}
		return node;
	}

	return null;
}

/**
 * Compile a global quick-search query into a BasesFilterNode matching across
 * all searchable columns (space-separated terms are ANDed; each term ORs across columns).
 */
export function compileGlobalSearchFilter(
	query: string,
	searchableProps: string[]
): { node: BasesFilterNode | null; summary: string | null } {
	const trimmed = query.trim().toLowerCase();
	if (!trimmed || searchableProps.length === 0) {
		return { node: null, summary: null };
	}

	const terms = trimmed.split(/\s+/).filter(Boolean);
	if (terms.length === 0) return { node: null, summary: null };

	const termNodes: BasesFilterNode[] = [];
	for (const term of terms) {
		const q = quoteBasesString(term);
		const colExprs = searchableProps.map((prop) => {
			const expr =
				prop === "tags" || prop === "file.tags"
					? "file.tags"
					: toBasesExpr(prop);
			return `(${expr} != null && ${expr}.toString().lower().contains(${q}))`;
		});
		termNodes.push(colExprs.length === 1 ? colExprs[0] : { or: colExprs });
	}

	const node: BasesFilterNode =
		termNodes.length === 1 ? termNodes[0] : { and: termNodes };
	const summary = typeof node === "string" ? node : JSON.stringify(node);
	return { node, summary };
}

/**
 * Compile the full FilterStateMap into an array of BasesFilterNode entries.
 */
export function compileAllFilters(
	defs: FilterDefinition[],
	state: FilterStateMap,
	rows: NormalizedRow[]
): { nodes: BasesFilterNode[]; flatSummary: string[] } {
	const nodes: BasesFilterNode[] = [];
	const flatSummary: string[] = [];

	for (const def of defs) {
		const val = state[def.property];
		if (!val) continue;
		const hints = inferPropertyHints(def.property, rows);
		const compiled = compileSingleFilter(def, val, hints);
		if (compiled) {
			nodes.push(compiled);
			flatSummary.push(
				typeof compiled === "string" ? compiled : JSON.stringify(compiled)
			);
		}
	}

	return { nodes, flatSummary };
}

/**
 * Deep-clone a Base config, inject compiled interactive filters into the active view
 * (preserving existing base/view filters), and reorder `views` so `activeViewName` is first.
 */
export function mergeCompiledFiltersIntoBase(
	sourceBase: BasesConfigFile,
	compiledFilters: BasesFilterNode[],
	activeViewName?: string,
	allowedViews?: string[]
): BasesConfigFile {
	const cloned: BasesConfigFile = JSON.parse(JSON.stringify(sourceBase ?? {}));

	const combineFilterNodes = (
		existing: unknown,
		added: BasesFilterNode[]
	): BasesFilterNode | undefined => {
		if (added.length === 0) {
			return existing as BasesFilterNode | undefined;
		}
		if (!existing) {
			return added.length === 1 ? added[0] : { and: added };
		}
		return {
			and: [existing as BasesFilterNode, ...added],
		};
	};

	if (Array.isArray(cloned.views) && cloned.views.length > 0) {
		// Restrict embedded views when `views:` subset is configured (fallback to all if none match)
		if (allowedViews && allowedViews.length > 0) {
			const byName = new Map(
				cloned.views
					.filter((v) => Boolean(v.name))
					.map((v) => [v.name!, v])
			);
			const filtered = allowedViews
				.map((name) => byName.get(name))
				.filter((v): v is NonNullable<typeof v> => Boolean(v));
			if (filtered.length > 0) {
				cloned.views = filtered;
			}
		}

		let targetIdx = 0;
		if (activeViewName) {
			const idx = cloned.views.findIndex((v) => v.name === activeViewName);
			if (idx >= 0) targetIdx = idx;
		}

		// Reorder so the active view is index 0 (prevents Obsidian inline base from bouncing to view 0)
		if (targetIdx > 0) {
			const [selected] = cloned.views.splice(targetIdx, 1);
			cloned.views.unshift(selected);
		}

		// Apply interactive filters to ALL views (so switching views in native toolbar keeps filters)
		if (compiledFilters.length > 0) {
			for (const view of cloned.views) {
				view.filters = combineFilterNodes(view.filters, compiledFilters) as any;
			}
		}
	} else if (compiledFilters.length > 0) {
		cloned.filters = combineFilterNodes(cloned.filters, compiledFilters) as any;
	}

	return cloned;
}

/**
 * Normalize a column property name to the BasesPropertyId key format used in `.base` `columnSize:`
 * (e.g. "summary" -> "note.summary", "file.name" -> "file.name", "formula.used_in" -> "formula.used_in").
 */
export function toColumnSizeKey(prop: string): string {
	const trimmed = prop.trim();
	if (
		trimmed.startsWith("file.") ||
		trimmed.startsWith("formula.") ||
		trimmed.startsWith("note.")
	) {
		return trimmed;
	}
	return `note.${trimmed}`;
}

/**
 * Return a cloned BasesConfigFile with updated `columnSize` entries merged into `activeViewName`.
 * Leaves all other views, filters, formulas, and existing column widths untouched.
 */
export function mergeColumnSizesIntoBaseConfig(
	sourceBase: BasesConfigFile,
	activeViewName: string,
	changedSizes: Record<string, number>
): { nextConfig: BasesConfigFile; changed: boolean } {
	const cloned: BasesConfigFile = JSON.parse(JSON.stringify(sourceBase ?? {}));
	const views = cloned.views;
	if (!Array.isArray(views) || views.length === 0) {
		return { nextConfig: cloned, changed: false };
	}

	const targetView =
		views.find((v) => v.name === activeViewName) ?? views[0];
	if (!targetView) {
		return { nextConfig: cloned, changed: false };
	}

	const viewRecord = targetView as unknown as Record<string, unknown>;
	const existingSizes =
		viewRecord.columnSize && typeof viewRecord.columnSize === "object"
			? { ...(viewRecord.columnSize as Record<string, number>) }
			: {};

	let changed = false;
	for (const [rawKey, rawWidth] of Object.entries(changedSizes)) {
		const width = Math.round(rawWidth);
		if (!Number.isFinite(width) || width < 30 || width > 2000) continue;
		const key = toColumnSizeKey(rawKey);
		if (existingSizes[key] !== width) {
			existingSizes[key] = width;
			changed = true;
		}
	}

	if (changed) {
		viewRecord.columnSize = existingSizes;
	}

	return { nextConfig: cloned, changed };
}
