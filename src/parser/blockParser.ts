import type { BasesConfigFile } from "obsidian";
import {
	BlockConfig,
	FilterDefinition,
	FilterStateMap,
	FilterType,
	FilterValue,
	LayoutMode,
	MatchMode,
	PersistedBlockState,
	PresetDefinition,
	TextOperator,
} from "../types";

const VALID_TYPES = new Set<FilterType>([
	"auto",
	"select",
	"multiselect",
	"text",
	"boolean",
	"tags",
	"range",
	"date-range",
	"datetime-range",
]);

const VALID_LAYOUTS = new Set<LayoutMode>(["pills", "inputs"]);

/**
 * Normalize a property reference to a canonical lookup key.
 * - "note.author" -> "author"
 * - "author" -> "author"
 * - "file.name" -> "file.name"
 * - "formula.used_in" -> "formula.used_in"
 */
export function normalizePropertyKey(prop: string): string {
	const trimmed = prop.trim();
	if (trimmed.startsWith("note.")) {
		return trimmed.slice(5);
	}
	return trimmed;
}

/**
 * Convert a property key to a human-readable default label.
 */
export function inferDisplayLabel(
	property: string,
	baseConfig?: BasesConfigFile
): string {
	const canonical = normalizePropertyKey(property);
	const propsMap = baseConfig?.properties;
	if (propsMap) {
		const candidates = [
			property,
			canonical,
			canonical.includes(".") ? canonical : `note.${canonical}`,
		];
		for (const key of candidates) {
			const entry = propsMap[key];
			if (entry && typeof entry.displayName === "string" && entry.displayName.trim()) {
				return entry.displayName.trim();
			}
		}
	}

	const rawName = canonical.includes(".")
		? canonical.split(".").slice(1).join(".")
		: canonical;

	return rawName
		.replace(/[_-]+/g, " ")
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Parse a `base:` field that may include `#ViewName` shorthand.
 */
export function splitBaseAndView(
	rawBase: string,
	explicitView?: string
): { basePath: string; view?: string } {
	const cleaned = rawBase.trim().replace(/^\[\[|\]\]$/g, "");
	const hashIdx = cleaned.indexOf("#");
	if (hashIdx >= 0) {
		const basePath = cleaned.slice(0, hashIdx).trim();
		const hashView = cleaned.slice(hashIdx + 1).trim();
		return {
			basePath,
			view: explicitView?.trim() || hashView || undefined,
		};
	}
	return {
		basePath: cleaned,
		view: explicitView?.trim() || undefined,
	};
}

function parseFilterEntry(raw: unknown): FilterDefinition | null {
	if (typeof raw === "string") {
		const property = normalizePropertyKey(raw);
		if (!property) return null;
		return {
			property,
			label: inferDisplayLabel(property),
			type: "auto",
		};
	}

	if (!raw || typeof raw !== "object") return null;
	const obj = raw as Record<string, unknown>;
	const rawProp = typeof obj.property === "string" ? obj.property : typeof obj.prop === "string" ? obj.prop : "";
	const property = normalizePropertyKey(rawProp);
	if (!property) return null;

	const rawType = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "auto";
	const type: FilterType = VALID_TYPES.has(rawType as FilterType)
		? (rawType as FilterType)
		: "auto";

	const match: MatchMode | undefined =
		obj.match === "all" || obj.match === "any" ? obj.match : undefined;

	const operator: TextOperator | undefined =
		obj.operator === "contains" ||
		obj.operator === "startsWith" ||
		obj.operator === "endsWith" ||
		obj.operator === "equals"
			? obj.operator
			: undefined;

	const options = Array.isArray(obj.options)
		? obj.options.map((v) => String(v))
		: undefined;

	const order = Array.isArray(obj.order)
		? obj.order.map((v) => String(v))
		: undefined;

	return {
		property,
		label:
			typeof obj.label === "string" && obj.label.trim()
				? obj.label.trim()
				: inferDisplayLabel(property),
		type,
		multi: typeof obj.multi === "boolean" ? obj.multi : undefined,
		match,
		operator,
		delimiter: typeof obj.delimiter === "string" ? obj.delimiter : undefined,
		hierarchical:
			typeof obj.hierarchical === "boolean" ? obj.hierarchical : undefined,
		treatNullAsFalse:
			typeof obj.treatNullAsFalse === "boolean"
				? obj.treatNullAsFalse
				: undefined,
		includeEmpty:
			typeof obj.includeEmpty === "boolean" ? obj.includeEmpty : undefined,
		options,
		order,
		default: obj.default,
		placeholder:
			typeof obj.placeholder === "string" ? obj.placeholder : undefined,
	};
}

function parsePresets(raw: unknown): PresetDefinition[] {
	if (!Array.isArray(raw)) return [];
	const presets: PresetDefinition[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const obj = item as Record<string, unknown>;
		if (typeof obj.name !== "string" || !obj.name.trim()) continue;
		const search =
			typeof obj.search === "string" && obj.search.trim()
				? obj.search.trim()
				: undefined;
		const values =
			obj.values && typeof obj.values === "object"
				? (obj.values as Record<string, unknown>)
				: {};
		if (!search && Object.keys(values).length === 0) continue;
		presets.push({
			name: obj.name.trim(),
			...(typeof obj.view === "string" && obj.view.trim()
				? { view: obj.view.trim() }
				: {}),
			...(search ? { search } : {}),
			values,
		});
	}
	return presets;
}

export function parseMaxVisiblePresets(
	raw: unknown
): number | null | undefined {
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return raw < 0 ? null : Math.floor(raw);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim().toLowerCase();
		if (!trimmed) return undefined;
		if (trimmed === "all" || trimmed === "unlimited" || trimmed === "none") {
			return null;
		}
		if (/^\d+$/.test(trimmed)) {
			return parseInt(trimmed, 10);
		}
	}
	return undefined;
}

/**
 * Parse a raw YAML-decoded object from a ```bases-facets``` block into a validated BlockConfig.
 */
export function parseBlockConfig(raw: unknown): {
	config?: BlockConfig;
	error?: string;
} {
	if (!raw || typeof raw !== "object") {
		return { error: "The `bases-facets` block must contain a valid YAML object with at least `base:`." };
	}

	const obj = raw as Record<string, unknown>;
	const rawBase = typeof obj.base === "string" ? obj.base : "";
	if (!rawBase.trim()) {
		return { error: "Missing required `base:` property (path to the `.base` file)." };
	}

	const { basePath, view } = splitBaseAndView(
		rawBase,
		typeof obj.view === "string" ? obj.view : undefined
	);

	const layout =
		typeof obj.layout === "string" && VALID_LAYOUTS.has(obj.layout as LayoutMode)
			? (obj.layout as LayoutMode)
			: undefined;

	// Support `rememberState: true|false` (and gracefully map legacy `persist: none|block|workspace`)
	let rememberState: boolean | undefined;
	if (typeof obj.rememberState === "boolean") {
		rememberState = obj.rememberState;
	} else if (typeof obj.persist === "string") {
		const p = obj.persist.trim().toLowerCase();
		if (p === "none") rememberState = false;
		else if (p === "block" || p === "workspace") rememberState = true;
	}

	const rawFilters = Array.isArray(obj.filters) ? obj.filters : [];
	const filters: FilterDefinition[] = [];
	for (const entry of rawFilters) {
		const parsed = parseFilterEntry(entry);
		if (parsed) filters.push(parsed);
	}

	let persistedState: PersistedBlockState | undefined;
	if (obj.state && typeof obj.state === "object") {
		const stateObj = obj.state as Record<string, unknown>;
		persistedState = {
			view: typeof stateObj.view === "string" ? stateObj.view : undefined,
			search:
				typeof stateObj.search === "string" && stateObj.search.trim()
					? stateObj.search.trim()
					: undefined,
			filters:
				stateObj.filters && typeof stateObj.filters === "object"
					? (stateObj.filters as Record<string, unknown>)
					: undefined,
		};
	}

	const rawViews = Array.isArray(obj.views)
		? Array.from(
				new Set(
					obj.views
						.map((v) => (typeof v === "string" ? v.trim() : ""))
						.filter(Boolean)
				)
			)
		: undefined;

	const config: BlockConfig = {
		basePath,
		view,
		views: rawViews && rawViews.length > 0 ? rawViews : undefined,
		id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : undefined,
		layout,
		faceted: typeof obj.faceted === "boolean" ? obj.faceted : undefined,
		showCounts: typeof obj.showCounts === "boolean" ? obj.showCounts : undefined,
		showReset: typeof obj.showReset === "boolean" ? obj.showReset : undefined,
		showViewSwitcher:
			typeof obj.showViewSwitcher === "boolean" ? obj.showViewSwitcher : undefined,
		showOpenBase:
			typeof obj.showOpenBase === "boolean" ? obj.showOpenBase : undefined,
		showConfigure:
			typeof obj.showConfigure === "boolean" ? obj.showConfigure : undefined,
		showBaseToolbar:
			typeof obj.showBaseToolbar === "boolean" ? obj.showBaseToolbar : undefined,
		showSearch:
			typeof obj.showSearch === "boolean" ? obj.showSearch : undefined,
		maxVisiblePresets: parseMaxVisiblePresets(obj.maxVisiblePresets),
		stickyHeader:
			typeof obj.stickyHeader === "boolean" ? obj.stickyHeader : undefined,
		maxHeight:
			typeof obj.maxHeight === "string" &&
			/^\d+(\.\d+)?(px|vh|dvh|rem|em|%)$/.test(obj.maxHeight.trim())
				? obj.maxHeight.trim()
				: undefined,
		autoFilters:
			typeof obj.autoFilters === "boolean" ? obj.autoFilters : undefined,
		rememberState,
		filters,
		presets: parsePresets(obj.presets),
		persistedState,
	};

	return { config };
}

/**
 * Convert raw/YAML filter values (from `default:`, `presets:`, or persisted `state:`)
 * into normalized runtime FilterValue objects.
 */
export function coerceRawToFilterValue(
	def: FilterDefinition,
	raw: unknown
): FilterValue | undefined {
	if (raw == null || raw === "all" || raw === "") return undefined;

	if (def.type === "boolean") {
		if (raw === true || raw === "yes" || raw === "true") return { bool: "yes" };
		if (raw === false || raw === "no" || raw === "false") return { bool: "no" };
		if (Array.isArray(raw) && raw.length === 1) {
			const only = String(raw[0]).toLowerCase();
			if (only === "yes" || only === "true") return { bool: "yes" };
			if (only === "no" || only === "false") return { bool: "no" };
		}
		if (typeof raw === "object" && (raw as FilterValue).bool) {
			const b = (raw as FilterValue).bool;
			return b === "yes" || b === "no" ? { bool: b } : undefined;
		}
		return undefined;
	}

	if (def.type === "text") {
		if (typeof raw === "string") {
			const q = raw.trim();
			return q ? { query: q, operator: def.operator ?? "contains" } : undefined;
		}
		if (typeof raw === "object") {
			const fv = raw as FilterValue;
			const q = typeof fv.query === "string" ? fv.query.trim() : "";
			return q ? { query: q, operator: fv.operator ?? def.operator ?? "contains" } : undefined;
		}
		return undefined;
	}

	if (def.type === "range") {
		if (typeof raw === "object") {
			const obj = raw as Record<string, unknown>;
			const min = obj.min !== undefined && obj.min !== "" && obj.min !== null ? Number(obj.min) : undefined;
			const max = obj.max !== undefined && obj.max !== "" && obj.max !== null ? Number(obj.max) : undefined;
			const validMin = min !== undefined && !Number.isNaN(min) ? min : undefined;
			const validMax = max !== undefined && !Number.isNaN(max) ? max : undefined;
			if (validMin !== undefined || validMax !== undefined) {
				return { min: validMin, max: validMax };
			}
		} else if (typeof raw === "number" && !Number.isNaN(raw)) {
			return { min: raw, max: raw };
		}
		return undefined;
	}

	if (def.type === "date-range" || def.type === "datetime-range") {
		if (typeof raw === "object") {
			const obj = raw as Record<string, unknown>;
			const from = typeof obj.from === "string" && obj.from.trim() ? obj.from.trim() : undefined;
			const to = typeof obj.to === "string" && obj.to.trim() ? obj.to.trim() : undefined;
			if (from || to) return { from, to };
		} else if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw.trim())) {
			const cleaned = raw.trim();
			if (def.type === "datetime-range") {
				const norm = cleaned.includes("T") || cleaned.includes(" ")
					? cleaned.replace(" ", "T").slice(0, 16)
					: `${cleaned.slice(0, 10)}T00:00`;
				return { from: norm, to: norm };
			}
			const ymd = cleaned.slice(0, 10);
			return { from: ymd, to: ymd };
		}
		return undefined;
	}

	// select, multiselect, tags, auto
	if (typeof raw === "string") {
		return {
			values: [raw],
			match: def.match ?? "any",
			exclude: false,
		};
	}
	if (Array.isArray(raw)) {
		const values = raw.map((v) => String(v)).filter((v) => v && v !== "all");
		if (values.length === 0) return undefined;
		return {
			values,
			match: def.match ?? "any",
			exclude: false,
		};
	}
	if (typeof raw === "object") {
		const fv = raw as FilterValue;
		if (Array.isArray(fv.values)) {
			const values = fv.values.map((v) => String(v)).filter((v) => v && v !== "all");
			if (values.length === 0) return undefined;
			return {
				values,
				match: fv.match === "all" ? "all" : (def.match ?? "any"),
				exclude: Boolean(fv.exclude),
			};
		}
		if (fv.query) {
			return { query: String(fv.query), operator: fv.operator ?? def.operator ?? "contains" };
		}
		if (fv.bool === "yes" || fv.bool === "no") {
			return { bool: fv.bool };
		}
		if (fv.min !== undefined || fv.max !== undefined) {
			return { min: fv.min, max: fv.max };
		}
		if (fv.from || fv.to) {
			return { from: fv.from, to: fv.to };
		}
	}
	return undefined;
}

/**
 * Serialize runtime FilterStateMap into compact YAML-friendly values for persistence.
 */
export function serializeFilterStateForPersistence(
	defs: FilterDefinition[],
	state: FilterStateMap
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	const defByProp = new Map(defs.map((d) => [d.property, d]));

	for (const [prop, val] of Object.entries(state)) {
		if (!val) continue;
		const def = defByProp.get(prop);

		if (val.bool === "yes" || val.bool === "no") {
			out[prop] = val.bool;
			continue;
		}
		if (val.query && val.query.trim()) {
			if (val.operator && val.operator !== (def?.operator ?? "contains")) {
				out[prop] = { query: val.query.trim(), operator: val.operator };
			} else {
				out[prop] = val.query.trim();
			}
			continue;
		}
		if (val.min !== undefined || val.max !== undefined) {
			const r: Record<string, number> = {};
			if (val.min !== undefined) r.min = val.min;
			if (val.max !== undefined) r.max = val.max;
			out[prop] = r;
			continue;
		}
		if (val.from || val.to) {
			const d: Record<string, string> = {};
			if (val.from) d.from = val.from;
			if (val.to) d.to = val.to;
			out[prop] = d;
			continue;
		}
		if (val.values && val.values.length > 0) {
			const defaultMatch = def?.match ?? "any";
			const needsObject =
				Boolean(val.exclude) ||
				(val.match !== undefined && val.match !== defaultMatch);
			if (needsObject) {
				const entry: Record<string, unknown> = { values: [...val.values] };
				if (val.match && val.match !== defaultMatch) entry.match = val.match;
				if (val.exclude) entry.exclude = true;
				out[prop] = entry;
			} else if (val.values.length === 1 && def?.type === "select") {
				out[prop] = val.values[0];
			} else {
				out[prop] = [...val.values];
			}
		}
	}

	return out;
}

/**
 * Inspect `baseConfig.formulas` (recursively following `formula.<name>` references)
 * to auto-detect `.join("<sep>")` delimiters on stringified list formulas like `formula.used_in`.
 */
export function inferFormulaDelimiter(
	property: string,
	baseConfig?: BasesConfigFile
): string | undefined {
	const canonical = normalizePropertyKey(property);
	if (!canonical.startsWith("formula.") || !baseConfig?.formulas) {
		return undefined;
	}

	const formulas = baseConfig.formulas;
	const visited = new Set<string>();

	const inspect = (formulaName: string): string | undefined => {
		if (visited.has(formulaName)) return undefined;
		visited.add(formulaName);
		const expr = formulas[formulaName];
		if (typeof expr !== "string") return undefined;

		const joinMatch = expr.match(/\.join\(\s*(?:"([^"]+)"|'([^']+)')\s*\)/);
		if (joinMatch) {
			return joinMatch[1] ?? joinMatch[2];
		}

		// Follow nested `formula.other_name` references (e.g. `used_in` -> `formula.target_names`)
		const refRegex = /\bformula\.([A-Za-z_][A-Za-z0-9_]*)\b/g;
		let m: RegExpExecArray | null;
		while ((m = refRegex.exec(expr)) !== null) {
			const nested = inspect(m[1]);
			if (nested) return nested;
		}

		return undefined;
	};

	return inspect(canonical.slice("formula.".length));
}

/**
 * Build automatic filter definitions from a Base view's `order` columns.
 */
export function buildAutoFiltersFromView(
	baseConfig: BasesConfigFile,
	viewName?: string
): FilterDefinition[] {
	const views = baseConfig.views ?? [];
	const targetView =
		(viewName ? views.find((v) => v.name === viewName) : undefined) ?? views[0];
	const order = targetView?.order ?? [];

	return order.map((rawProp) => {
		const property = normalizePropertyKey(rawProp);
		const delimiter = inferFormulaDelimiter(property, baseConfig);
		return {
			property,
			label: inferDisplayLabel(rawProp, baseConfig),
			type: "auto",
			...(delimiter ? { delimiter } : {}),
		};
	});
}
