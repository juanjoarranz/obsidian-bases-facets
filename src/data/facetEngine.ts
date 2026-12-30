import {
	EMPTY_TOKEN,
	FacetOption,
	FilterDefinition,
	FilterStateMap,
	FilterType,
	FilterValue,
	NOT_EMPTY_TOKEN,
	NormalizedPropertyValue,
	NormalizedRow,
} from "../types";

/**
 * Expand hierarchical tags: "#a/b/c" -> ["a", "a/b", "a/b/c"]
 */
export function expandHierarchicalTag(rawTag: string): string[] {
	const cleaned = rawTag.trim().replace(/^#/, "");
	if (!cleaned) return [];
	const parts = cleaned.split("/").filter(Boolean);
	const out: string[] = [];
	let acc = "";
	for (const part of parts) {
		acc = acc ? `${acc}/${part}` : part;
		out.push(acc);
	}
	return out;
}

/**
 * Strip wikilink or markdown link syntax to get a clean display token.
 * - "[[path/Note|Alias]]" -> "Note"
 * - "[[archify]]" -> "archify"
 * - "[Label](https://...)" -> "Label"
 */
export function extractLinkDisplayText(raw: string): {
	text: string;
	isLink: boolean;
} {
	const trimmed = raw.trim();
	const wikiMatch = trimmed.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
	if (wikiMatch) {
		const target = wikiMatch[1].trim();
		const basename = target.split("/").pop() ?? target;
		return { text: basename.replace(/\.md$/i, ""), isLink: true };
	}
	const mdMatch = trimmed.match(/^\[([^\]]+)\]\([^)]+\)$/);
	if (mdMatch) {
		return { text: mdMatch[1].trim(), isLink: true };
	}
	return { text: trimmed, isLink: false };
}

/**
 * Parse a YYYY-MM-DD prefix from a string or Date (local time for Date objects).
 */
export function toYmd(value: unknown): string | null {
	const dt = toDateTimeMinute(value);
	return dt ? dt.iso.slice(0, 10) : null;
}

function pad2(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}

/**
 * Parse date or datetime values into local `YYYY-MM-DDTHH:mm` and track whether time was explicit.
 */
export function toDateTimeMinute(value: unknown): {
	iso: string;
	hasTime: boolean;
} | null {
	if (value == null) return null;

	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		const y = value.getFullYear();
		const m = pad2(value.getMonth() + 1);
		const d = pad2(value.getDate());
		const hh = pad2(value.getHours());
		const mm = pad2(value.getMinutes());
		return { iso: `${y}-${m}-${d}T${hh}:${mm}`, hasTime: true };
	}

	if (typeof value === "string") {
		const trimmed = value.trim();
		const dtMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
		if (dtMatch) {
			return { iso: `${dtMatch[1]}T${dtMatch[2]}`, hasTime: true };
		}
		const dMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
		if (dMatch) {
			return { iso: `${dMatch[1]}T00:00`, hasTime: false };
		}
		return null;
	}

	if (typeof value === "number" && value > 1_000_000_000_000) {
		const d = new Date(value);
		if (!Number.isNaN(d.getTime())) return toDateTimeMinute(d);
	}
	return null;
}

/**
 * Normalize an arbitrary raw property value into tokens, text, num, date, bool, isEmpty.
 */
export function normalizeRawValue(
	raw: unknown,
	options?: { delimiter?: string; isTagProperty?: boolean; hierarchical?: boolean }
): NormalizedPropertyValue {
	if (raw === null || raw === undefined) {
		return {
			raw,
			tokens: [],
			isList: false,
			isLink: false,
			text: "",
			num: null,
			dateYmd: null,
			dateTimeIso: null,
			hasTime: false,
			bool: null,
			isEmpty: true,
		};
	}

	if (typeof raw === "boolean") {
		return {
			raw,
			tokens: [raw ? "yes" : "no"],
			isList: false,
			isLink: false,
			text: raw ? "true" : "false",
			num: null,
			dateYmd: null,
			dateTimeIso: null,
			hasTime: false,
			bool: raw,
			isEmpty: false,
		};
	}

	if (typeof raw === "number" && !Number.isNaN(raw)) {
		const dt = toDateTimeMinute(raw);
		return {
			raw,
			tokens: [String(raw)],
			isList: false,
			isLink: false,
			text: String(raw),
			num: raw,
			dateYmd: dt ? dt.iso.slice(0, 10) : null,
			dateTimeIso: dt?.iso ?? null,
			hasTime: dt?.hasTime ?? false,
			bool: null,
			isEmpty: false,
		};
	}

	if (raw instanceof Date) {
		const dt = toDateTimeMinute(raw);
		const ymd = dt ? dt.iso.slice(0, 10) : null;
		return {
			raw,
			tokens: dt ? [dt.iso] : [],
			isList: false,
			isLink: false,
			text: dt?.iso ?? "",
			num: null,
			dateYmd: ymd,
			dateTimeIso: dt?.iso ?? null,
			hasTime: dt?.hasTime ?? false,
			bool: null,
			isEmpty: !dt,
		};
	}

	if (Array.isArray(raw)) {
		const tokenSet = new Set<string>();
		let anyLink = false;
		const textParts: string[] = [];

		for (const item of raw) {
			if (item === null || item === undefined) continue;
			const str = String(item).trim();
			if (!str) continue;

			if (options?.isTagProperty) {
				const expanded = options.hierarchical !== false
					? expandHierarchicalTag(str)
					: [str.replace(/^#/, "")];
				for (const t of expanded) {
					if (t) tokenSet.add(t);
				}
				textParts.push(str.replace(/^#/, ""));
			} else {
				const { text, isLink } = extractLinkDisplayText(str);
				if (isLink) anyLink = true;
				if (text) {
					tokenSet.add(text);
					textParts.push(text);
				}
			}
		}

		const tokens = Array.from(tokenSet);
		return {
			raw,
			tokens,
			isList: true,
			isLink: anyLink,
			text: textParts.join(", ").toLowerCase(),
			num: null,
			dateYmd: null,
			dateTimeIso: null,
			hasTime: false,
			bool: null,
			isEmpty: tokens.length === 0,
		};
	}

	// String or object coerced to string
	const str = String(raw).trim();
	if (!str) {
		return {
			raw,
			tokens: [],
			isList: false,
			isLink: false,
			text: "",
			num: null,
			dateYmd: null,
			dateTimeIso: null,
			hasTime: false,
			bool: null,
			isEmpty: true,
		};
	}

	if (options?.isTagProperty) {
		const parts = str.split(/[,\s]+/).filter(Boolean);
		const tokenSet = new Set<string>();
		for (const p of parts) {
			const expanded =
				options.hierarchical !== false
					? expandHierarchicalTag(p)
					: [p.replace(/^#/, "")];
			for (const t of expanded) tokenSet.add(t);
		}
		const tokens = Array.from(tokenSet);
		return {
			raw,
			tokens,
			isList: false,
			isLink: false,
			text: str.toLowerCase(),
			num: null,
			dateYmd: null,
			dateTimeIso: null,
			hasTime: false,
			bool: null,
			isEmpty: tokens.length === 0,
		};
	}

	if (options?.delimiter) {
		const parts = str
			.split(options.delimiter)
			.map((p) => p.trim())
			.filter(Boolean);
		return {
			raw,
			tokens: Array.from(new Set(parts)),
			isList: false,
			isLink: false,
			text: str.toLowerCase(),
			num: null,
			dateYmd: null,
			dateTimeIso: null,
			hasTime: false,
			bool: null,
			isEmpty: parts.length === 0,
		};
	}

	const { text, isLink } = extractLinkDisplayText(str);
	const dt = toDateTimeMinute(str);
	const parsedNum = /^-?\d+(\.\d+)?$/.test(str) ? Number(str) : null;

	return {
		raw,
		tokens: text ? [text] : [],
		isList: false,
		isLink,
		text: text.toLowerCase(),
		num: parsedNum,
		dateYmd: dt ? dt.iso.slice(0, 10) : null,
		dateTimeIso: dt?.iso ?? null,
		hasTime: dt?.hasTime ?? false,
		bool: null,
		isEmpty: !text,
	};
}

/**
 * Determine whether a property can hold multiple values per note/row, meaning
 * `ALL` (AND intersection across 2+ selected options) is mathematically possible.
 * Single-value fields (e.g. `category`, `author`, `file.name`) return `false`.
 */
export function supportsAllMatchMode(
	def: Pick<FilterDefinition, "property" | "type" | "delimiter">,
	rows: NormalizedRow[],
	obsidianDeclaredType?: string
): boolean {
	const rawProp = def.property.trim();
	const prop = rawProp.startsWith("note.") ? rawProp.slice(5) : rawProp;

	// 1. Built-in Obsidian properties with fixed cardinality
	if (
		prop === "tags" ||
		prop === "file.tags" ||
		prop === "aliases" ||
		prop === "file.links" ||
		prop === "file.backlinks" ||
		prop === "file.embeds"
	) {
		return true;
	}
	if (
		prop === "file.name" ||
		prop === "file.basename" ||
		prop === "file.path" ||
		prop === "file.folder" ||
		prop === "file.ext" ||
		prop === "file.ctime" ||
		prop === "file.mtime" ||
		prop === "file.size"
	) {
		return false;
	}

	// 2. Explicit tags filter or delimited multi-token field (e.g. formula with `.join(", ")`)
	if (def.type === "tags" || (def.delimiter && def.delimiter.length > 0)) {
		return true;
	}

	// 3. Declared Obsidian property type (.obsidian/types.json)
	if (obsidianDeclaredType && !prop.startsWith("formula.")) {
		switch (obsidianDeclaredType.toLowerCase()) {
			case "multitext":
			case "tags":
			case "aliases":
				return true;
			case "text":
			case "number":
			case "date":
			case "datetime":
			case "checkbox":
				return false;
		}
	}

	// 4. Fallback: inspect observed dataset values
	for (const row of rows) {
		const cell = row.values[rawProp] ?? row.values[prop];
		if (!cell || cell.isEmpty) continue;
		if (cell.isList || cell.tokens.length > 1) {
			return true;
		}
	}

	return false;
}

/**
 * Return the exact list of FilterTypes compatible with a property based on its
 * built-in semantics (`file.*`, `tags`, `formula.*`), optional Obsidian types.json
 * declaration, and observed values in the dataset.
 */
export function getCompatibleFilterTypes(
	property: string,
	rows: NormalizedRow[],
	obsidianDeclaredType?: string
): Exclude<FilterType, "auto">[] {
	const prop = property.trim();

	// 1. Built-in Obsidian properties with fixed semantics
	if (prop === "tags" || prop === "file.tags") {
		return ["tags"];
	}
	if (prop === "file.ctime" || prop === "file.mtime") {
		return ["datetime-range", "date-range"];
	}
	if (prop === "file.size") {
		return ["range"];
	}
	if (
		prop === "file.name" ||
		prop === "file.basename" ||
		prop === "file.path" ||
		prop === "file.folder" ||
		prop === "file.ext"
	) {
		// Allow date-range on file.name / file.basename ONLY if notes are YYYY-MM-DD daily notes
		if (prop === "file.name" || prop === "file.basename") {
			let nonEmpty = 0;
			let dateCount = 0;
			for (const r of rows) {
				const c = r.values[prop];
				if (!c || c.isEmpty) continue;
				nonEmpty++;
				if (c.dateYmd && !c.hasTime) dateCount++;
			}
			if (nonEmpty > 0 && dateCount / nonEmpty >= 0.8) {
				return ["date-range", "text", "select", "multiselect"];
			}
		}
		return ["text", "select", "multiselect"];
	}

	// 2. Declared Obsidian property type (from .obsidian/types.json via metadataTypeManager)
	if (obsidianDeclaredType && !prop.startsWith("formula.")) {
		switch (obsidianDeclaredType.toLowerCase()) {
			case "checkbox":
				return ["boolean"];
			case "tags":
				return ["tags"];
			case "date":
				return ["date-range", "select", "multiselect"];
			case "datetime":
				return ["datetime-range", "date-range"];
			case "number":
				return ["range", "select", "multiselect"];
			case "multitext":
			case "aliases":
				return ["multiselect", "select", "text"];
			case "text":
				return ["select", "multiselect", "text"];
		}
	}

	// 3. Inspect actual values across the dataset
	let nonEmpty = 0;
	let boolCount = 0;
	let numCount = 0;
	let dateCount = 0;
	let timeCount = 0;
	let listCount = 0;

	for (const row of rows) {
		const cell = row.values[prop];
		if (!cell || cell.isEmpty) continue;
		nonEmpty++;
		if (cell.bool !== null) boolCount++;
		if (cell.num !== null) numCount++;
		if (cell.dateYmd !== null) dateCount++;
		if (cell.hasTime) timeCount++;
		if (cell.isList) listCount++;
	}

	// Formulas without evaluated values can return strings, numbers, booleans, or dates (never file.hasTag)
	if (prop.startsWith("formula.") && nonEmpty === 0) {
		return [
			"multiselect",
			"select",
			"text",
			"boolean",
			"range",
			"date-range",
			"datetime-range",
		];
	}

	// Completely empty note property -> allow all non-tag types
	if (nonEmpty === 0) {
		return [
			"select",
			"multiselect",
			"text",
			"boolean",
			"range",
			"date-range",
			"datetime-range",
		];
	}

	if (boolCount / nonEmpty >= 0.8) {
		return ["boolean"];
	}
	if (dateCount / nonEmpty >= 0.8) {
		return timeCount > 0
			? ["datetime-range", "date-range"]
			: ["date-range", "select", "multiselect"];
	}
	if (numCount / nonEmpty >= 0.8) {
		return ["range", "select", "multiselect"];
	}
	if (listCount > 0) {
		return ["multiselect", "select", "text"];
	}

	// Plain string / categorical / text property
	return ["select", "multiselect", "text"];
}

/**
 * Resolve `type: "auto"` to a concrete FilterType based on property name & dataset values.
 */
export function resolveFilterType(
	def: FilterDefinition,
	rows: NormalizedRow[]
): Exclude<FilterType, "auto"> {
	if (def.type !== "auto") return def.type;

	const prop = def.property;
	if (prop === "tags" || prop === "file.tags") return "tags";
	if (prop === "file.name" || prop === "file.basename" || prop === "summary") return "text";
	if (prop === "file.ctime" || prop === "file.mtime") return "datetime-range";

	let nonEmpty = 0;
	let boolCount = 0;
	let numCount = 0;
	let dateCount = 0;
	let timeCount = 0;
	let listCount = 0;
	let longTextCount = 0;
	const distinct = new Set<string>();

	for (const row of rows) {
		const cell = row.values[prop];
		if (!cell || cell.isEmpty) continue;
		nonEmpty++;
		if (cell.bool !== null) boolCount++;
		if (cell.num !== null) numCount++;
		if (cell.dateYmd !== null) dateCount++;
		if (cell.hasTime) timeCount++;
		if (cell.isList) listCount++;
		if (cell.text.length > 60) longTextCount++;
		for (const t of cell.tokens) distinct.add(t);
	}

	if (nonEmpty === 0) return "select";
	if (boolCount / nonEmpty >= 0.8) return "boolean";
	if (dateCount / nonEmpty >= 0.8) {
		return timeCount > 0 ? "datetime-range" : "date-range";
	}
	if (numCount / nonEmpty >= 0.8) return "range";
	if (longTextCount / nonEmpty >= 0.5) return "text";
	if (listCount > 0) return "multiselect";
	if (distinct.size > 40) return "text";
	return "multiselect";
}

/**
 * Evaluate whether a single normalized row matches a single filter definition + value.
 */
export function rowMatchesFilter(
	row: NormalizedRow,
	def: FilterDefinition,
	val: FilterValue | undefined
): boolean {
	if (!val) return true;

	const cell = row.values[def.property];

	// Re-split tokens on the fly if filter defines a custom delimiter (e.g. formula.used_in)
	const tokens: string[] = (() => {
		if (!cell || cell.isEmpty) return [];
		if (def.delimiter && typeof cell.raw === "string") {
			return cell.raw
				.split(def.delimiter)
				.map((s) => s.trim())
				.filter(Boolean);
		}
		if (def.type === "tags" || def.property === "tags" || def.property === "file.tags") {
			const expanded = new Set<string>();
			for (const t of cell.tokens) {
				if (def.hierarchical !== false) {
					for (const e of expandHierarchicalTag(t)) expanded.add(e);
				} else {
					expanded.add(t.replace(/^#/, ""));
				}
			}
			return Array.from(expanded);
		}
		return cell.tokens;
	})();

	const isEmpty = !cell || cell.isEmpty;

	// 1. Boolean
	if (val.bool === "yes" || val.bool === "no") {
		if (val.bool === "yes") return cell?.bool === true;
		if (def.treatNullAsFalse) return cell?.bool === false || cell?.bool === null || isEmpty;
		return cell?.bool === false;
	}

	// 2. Text
	if (val.query && val.query.trim()) {
		if (isEmpty) return false;
		const needle = val.query.trim().toLowerCase();
		const hay = cell.text;
		const op = val.operator ?? def.operator ?? "contains";
		switch (op) {
			case "startsWith":
				return hay.startsWith(needle);
			case "endsWith":
				return hay.endsWith(needle);
			case "equals":
				return hay === needle;
			case "contains":
			default:
				return hay.includes(needle);
		}
	}

	// 3. Numeric range
	if (val.min !== undefined || val.max !== undefined) {
		if (cell?.num === null || cell?.num === undefined) return false;
		if (val.min !== undefined && cell.num < val.min) return false;
		if (val.max !== undefined && cell.num > val.max) return false;
		return true;
	}

	// 4. Date / Datetime range
	if (val.from || val.to) {
		const isDateTime =
			def.type === "datetime-range" ||
			Boolean(val.from?.includes("T")) ||
			Boolean(val.to?.includes("T"));

		if (isDateTime) {
			const iso = cell?.dateTimeIso;
			if (!iso) return false;
			const fromNorm = val.from
				? val.from.includes("T")
					? val.from.slice(0, 16)
					: `${val.from.slice(0, 10)}T00:00`
				: undefined;
			const toNorm = val.to
				? val.to.includes("T")
					? val.to.slice(0, 16)
					: `${val.to.slice(0, 10)}T23:59`
				: undefined;
			if (fromNorm && iso < fromNorm) return false;
			if (toNorm && iso > toNorm) return false;
			return true;
		}

		const ymd = cell?.dateYmd;
		if (!ymd) return false;
		if (val.from && ymd < val.from.slice(0, 10)) return false;
		if (val.to && ymd > val.to.slice(0, 10)) return false;
		return true;
	}

	// 5. Discrete tokens (select / multiselect / tags)
	if (val.values && val.values.length > 0) {
		const matchMode = val.match ?? def.match ?? "any";
		const tokenSet = new Set(tokens);

		const matchesToken = (tok: string): boolean => {
			if (tok === EMPTY_TOKEN) return isEmpty;
			if (tok === NOT_EMPTY_TOKEN) return !isEmpty;
			return tokenSet.has(tok);
		};

		const matched =
			matchMode === "all"
				? val.values.every(matchesToken)
				: val.values.some(matchesToken);

		return val.exclude ? !matched : matched;
	}

	return true;
}

/**
 * Return true if a row matches a global quick-search query across any of `searchableProps`.
 * Space-separated terms are ANDed; each term matches if found in any searchable property.
 */
export function rowMatchesGlobalSearch(
	row: NormalizedRow,
	searchableProps: string[],
	query: string
): boolean {
	const trimmed = query.trim().toLowerCase();
	if (!trimmed || searchableProps.length === 0) return true;
	const terms = trimmed.split(/\s+/).filter(Boolean);
	if (terms.length === 0) return true;

	for (const term of terms) {
		let matchedTerm = false;
		for (const prop of searchableProps) {
			const cell = row.values[prop];
			if (!cell || cell.isEmpty) continue;
			if (cell.text.includes(term)) {
				matchedTerm = true;
				break;
			}
			if (cell.tokens.some((tok) => tok.toLowerCase().includes(term))) {
				matchedTerm = true;
				break;
			}
		}
		if (!matchedTerm) return false;
	}
	return true;
}

/**
 * Filter rows by all active filters (optionally excluding one property for faceted option discovery).
 */
export function filterRows(
	rows: NormalizedRow[],
	defs: FilterDefinition[],
	state: FilterStateMap,
	excludeProperty?: string
): NormalizedRow[] {
	return rows.filter((row) => {
		for (const def of defs) {
			if (def.property === excludeProperty) continue;
			const val = state[def.property];
			if (!val) continue;
			if (!rowMatchesFilter(row, def, val)) return false;
		}
		return true;
	});
}

function extractRowTokensForDef(
	row: NormalizedRow,
	targetDef: FilterDefinition
): string[] {
	const cell = row.values[targetDef.property];
	if (!cell || cell.isEmpty) return [];

	if (targetDef.delimiter && typeof cell.raw === "string") {
		return Array.from(
			new Set(
				cell.raw
					.split(targetDef.delimiter)
					.map((s) => s.trim())
					.filter(Boolean)
			)
		);
	}
	if (
		targetDef.type === "tags" ||
		targetDef.property === "tags" ||
		targetDef.property === "file.tags"
	) {
		const expanded = new Set<string>();
		for (const t of cell.tokens) {
			if (targetDef.hierarchical !== false) {
				for (const e of expandHierarchicalTag(t)) expanded.add(e);
			} else {
				expanded.add(t.replace(/^#/, ""));
			}
		}
		return Array.from(expanded);
	}
	return cell.tokens;
}

/**
 * Compute faceted options + live counts for a single filter definition.
 * In positive `ALL` mode (`match === "all" && !exclude`), counts reflect co-occurrence
 * with the already-selected values of this filter so compatible combinations stand out.
 */
export function computeFacetOptions(
	rows: NormalizedRow[],
	allDefs: FilterDefinition[],
	targetDef: FilterDefinition,
	state: FilterStateMap,
	faceted: boolean,
	labels?: { empty?: string; notEmpty?: string }
): FacetOption[] {
	const candidateRows = faceted
		? filterRows(rows, allDefs, state, targetDef.property)
		: rows;

	const currentVal = state[targetDef.property];
	const selectedValues = new Set(currentVal?.values ?? []);
	const isAllCoOccurrence =
		faceted &&
		!currentVal?.exclude &&
		(currentVal?.match ?? targetDef.match ?? "any") === "all" &&
		selectedValues.size > 0;

	const counts = new Map<string, number>();
	let emptyCount = 0;
	let nonEmptyCount = 0;

	// Seed token universe from all candidate rows so 0-overlap options remain visible (dimmed) in ALL mode
	if (isAllCoOccurrence) {
		for (const row of candidateRows) {
			for (const tok of extractRowTokensForDef(row, targetDef)) {
				if (!counts.has(tok)) counts.set(tok, 0);
			}
		}
	}

	const countRows =
		isAllCoOccurrence && currentVal
			? candidateRows.filter((row) => rowMatchesFilter(row, targetDef, currentVal))
			: candidateRows;

	for (const row of countRows) {
		const cell = row.values[targetDef.property];
		if (!cell || cell.isEmpty) {
			emptyCount++;
			continue;
		}
		nonEmptyCount++;

		for (const tok of extractRowTokensForDef(row, targetDef)) {
			counts.set(tok, (counts.get(tok) ?? 0) + 1);
		}
	}

	// Merge static manual options if defined
	if (targetDef.options && targetDef.options.length > 0) {
		for (const opt of targetDef.options) {
			if (!counts.has(opt)) counts.set(opt, 0);
		}
	}

	// Always keep currently selected values visible (even if count == 0)
	for (const sel of selectedValues) {
		if (sel === EMPTY_TOKEN || sel === NOT_EMPTY_TOKEN) continue;
		if (!counts.has(sel)) counts.set(sel, 0);
	}

	const options: FacetOption[] = Array.from(counts.entries()).map(([val, count]) => ({
		value: val,
		label: val,
		count,
		selected: selectedValues.has(val),
	}));

	// Sort options: custom `order:` first, then alphabetical
	if (targetDef.order && targetDef.order.length > 0) {
		const orderIndex = new Map(targetDef.order.map((v, i) => [v, i]));
		options.sort((a, b) => {
			const ia = orderIndex.get(a.value);
			const ib = orderIndex.get(b.value);
			if (ia !== undefined && ib !== undefined) return ia - ib;
			if (ia !== undefined) return -1;
			if (ib !== undefined) return 1;
			return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
		});
	} else {
		options.sort((a, b) =>
			a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
		);
	}

	if (targetDef.includeEmpty) {
		options.push(
			{
				value: EMPTY_TOKEN,
				label: labels?.empty ?? "(Empty)",
				count: emptyCount,
				selected: selectedValues.has(EMPTY_TOKEN),
			},
			{
				value: NOT_EMPTY_TOKEN,
				label: labels?.notEmpty ?? "(Not empty)",
				count: nonEmptyCount,
				selected: selectedValues.has(NOT_EMPTY_TOKEN),
			}
		);
	}

	return options;
}

export interface DiscreteModeCapabilities {
	/** False when <= 1 distinct option exists in the popover */
	hasMultipleOptions: boolean;
	/**
	 * True when at least one candidate row has >= 2 distinct tokens for this property
	 * (or `match === "all"` is already active so the user can switch back to `ANY`).
	 */
	showAll: boolean;
	/**
	 * Strict criterion: true when 2+ values are selected and NO candidate row contains
	 * all of them simultaneously (disables `ALL` in both positive and NOT modes unless
	 * `ALL` is already active).
	 */
	allWouldYieldZero: boolean;
	/**
	 * False when NOT cannot leave any matching row for any available option (e.g. a single option
	 * already covers 100% of candidate rows) and NOT is not currently active.
	 */
	showNot: boolean;
	/**
	 * True when negating the currently selected values (while `exclude` is false) would leave 0 rows.
	 */
	notWouldYieldZero: boolean;
}

/**
 * Determine whether `ALL` and `NOT` controls are meaningful in a discrete popover
 * given the current faceted candidate rows and selected values.
 */
export function computeDiscreteModeCapabilities(
	rows: NormalizedRow[],
	allDefs: FilterDefinition[],
	targetDef: FilterDefinition,
	state: FilterStateMap,
	faceted: boolean,
	options: FacetOption[],
	isUnsupportedFormula = false
): DiscreteModeCapabilities {
	const hasMultipleOptions = options.length > 1;
	const currentVal = state[targetDef.property];
	const isExcludeActive = Boolean(currentVal?.exclude);
	const selectedValues = currentVal?.values ?? [];
	const isAllSelected = (currentVal?.match ?? targetDef.match ?? "any") === "all";

	// Unsupported formulas without evaluated rows cannot be checked reliably in JS
	if (isUnsupportedFormula) {
		return {
			hasMultipleOptions,
			showAll: hasMultipleOptions || isAllSelected,
			allWouldYieldZero: false,
			showNot: options.length > 0 || isExcludeActive,
			notWouldYieldZero: false,
		};
	}

	const candidateRows = faceted
		? filterRows(rows, allDefs, state, targetDef.property)
		: rows;

	// --- ALL capability ---
	const hasMultiTokenRow = candidateRows.some(
		(r) => extractRowTokensForDef(r, targetDef).length >= 2
	);
	const showAll = isAllSelected || (hasMultipleOptions && hasMultiTokenRow);

	let allWouldYieldZero = false;
	if (!isAllSelected && selectedValues.length >= 2) {
		const allPositiveVal: FilterValue = {
			...currentVal,
			values: selectedValues,
			match: "all",
			exclude: false,
		};
		allWouldYieldZero = !candidateRows.some((r) =>
			rowMatchesFilter(r, targetDef, allPositiveVal)
		);
	}

	// --- NOT capability ---
	// If NOT is already active, always keep it visible & clickable so the user can turn it off
	if (isExcludeActive) {
		return {
			hasMultipleOptions,
			showAll,
			allWouldYieldZero,
			showNot: true,
			notWouldYieldZero: false,
		};
	}

	if (candidateRows.length === 0 || options.length === 0) {
		return {
			hasMultipleOptions,
			showAll,
			allWouldYieldZero,
			showNot: false,
			notWouldYieldZero: false,
		};
	}

	// Check whether at least one available (count > 0) option can be excluded while leaving >= 1 row.
	// This accurately handles empty cells (e.g. 1 option matching 1/2 rows leaves the empty row -> true)
	// while hiding NOT when the only available option already covers 100% of candidate rows.
	const someOptionCanBeExcluded = options.some(
		(opt) =>
			opt.count > 0 &&
			candidateRows.some((r) =>
				rowMatchesFilter(r, targetDef, {
					values: [opt.value],
					match: "any",
					exclude: true,
				})
			)
	);

	if (!someOptionCanBeExcluded) {
		return {
			hasMultipleOptions,
			showAll,
			allWouldYieldZero,
			showNot: false,
			notWouldYieldZero: selectedValues.length > 0,
		};
	}

	// When options exist where NOT could work, check if the CURRENT selection excludes every row
	let notWouldYieldZero = false;
	if (selectedValues.length > 0) {
		const negatedVal: FilterValue = {
			...currentVal,
			values: selectedValues,
			exclude: true,
		};
		notWouldYieldZero = !candidateRows.some((r) =>
			rowMatchesFilter(r, targetDef, negatedVal)
		);
	}

	return {
		hasMultipleOptions,
		showAll,
		allWouldYieldZero,
		showNot: true,
		notWouldYieldZero,
	};
}

export interface TextCandidate {
	value: string;
	count: number;
}

export interface TextSuggestion {
	value: string;
	count: number;
	matchRanges: Array<[number, number]>;
	isFuzzy: boolean;
}

export interface TextSuggestionsResult {
	items: TextSuggestion[];
	totalMatches: number;
	isFuzzyFallback: boolean;
}

/**
 * Collect distinct non-empty text values + counts for a `text` filter property
 * across candidate rows (respecting other active filters when `faceted` is true).
 */
export function collectTextCandidates(
	rows: NormalizedRow[],
	allDefs: FilterDefinition[],
	targetDef: FilterDefinition,
	state: FilterStateMap,
	faceted: boolean
): TextCandidate[] {
	const candidateRows = faceted
		? filterRows(rows, allDefs, state, targetDef.property)
		: rows;

	const counts = new Map<string, number>();
	for (const row of candidateRows) {
		const cell = row.values[targetDef.property];
		if (!cell || cell.isEmpty) continue;
		const display =
			typeof cell.raw === "string" && cell.raw.trim()
				? extractLinkDisplayText(cell.raw.trim()).text
				: cell.tokens.join(", ");
		const trimmed = display.trim();
		if (!trimmed) continue;
		counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
	}

	return Array.from(counts.entries())
		.map(([value, count]) => ({ value, count }))
		.sort((a, b) =>
			a.value.localeCompare(b.value, undefined, { sensitivity: "base" })
		);
}

/**
 * Lightweight fuzzy subsequence matcher returning a relevance score and merged
 * `[start, end)` character highlight ranges (or `null` when query is not a subsequence).
 */
function fuzzySubsequenceMatch(
	needleLower: string,
	target: string
): { score: number; ranges: Array<[number, number]> } | null {
	const hay = target.toLowerCase();
	const positions: number[] = [];
	let qi = 0;
	for (let hi = 0; hi < hay.length && qi < needleLower.length; hi++) {
		if (hay[hi] === needleLower[qi]) {
			positions.push(hi);
			qi++;
		}
	}
	if (qi < needleLower.length) return null;

	// Score: reward start-of-string, word-boundary hits, and contiguous runs; penalize gaps
	let score = 0;
	for (let i = 0; i < positions.length; i++) {
		const pos = positions[i];
		if (pos === 0) {
			score += 12;
		} else {
			const prevCh = hay[pos - 1];
			if (prevCh === " " || prevCh === "-" || prevCh === "_" || prevCh === "/") {
				score += 8;
			}
		}
		if (i > 0) {
			const gap = pos - positions[i - 1] - 1;
			if (gap === 0) score += 6;
			else score -= Math.min(gap, 5);
		}
	}
	// Prefer tighter/shorter titles slightly on ties
	score -= Math.min(target.length * 0.05, 5);

	// Merge contiguous character indices into [start, end) ranges
	const ranges: Array<[number, number]> = [];
	for (const pos of positions) {
		const last = ranges[ranges.length - 1];
		if (last && last[1] === pos) {
			last[1] = pos + 1;
		} else {
			ranges.push([pos, pos + 1]);
		}
	}
	return { score, ranges };
}

/**
 * Hybrid text suggestions for a `text` filter:
 * 1. Matches using the active operator (`contains`, `startsWith`, `endsWith`; `equals` autocompletes via `contains`).
 * 2. When 0 literal matches exist, automatically falls back to fuzzy subsequence matching.
 */
export function computeTextSuggestionsFromCandidates(
	candidates: TextCandidate[],
	query: string,
	operator: "contains" | "startsWith" | "endsWith" | "equals",
	maxItems = 25
): TextSuggestionsResult {
	const needle = query.trim().toLowerCase();
	if (!needle || candidates.length === 0) {
		return { items: [], totalMatches: 0, isFuzzyFallback: false };
	}

	const literalMatches: Array<TextSuggestion & { rank: number }> = [];
	for (const cand of candidates) {
		const lower = cand.value.toLowerCase();
		if (operator === "startsWith") {
			if (lower.startsWith(needle)) {
				literalMatches.push({
					value: cand.value,
					count: cand.count,
					matchRanges: [[0, needle.length]],
					isFuzzy: false,
					rank: 0,
				});
			}
		} else if (operator === "endsWith") {
			if (lower.endsWith(needle)) {
				const start = cand.value.length - needle.length;
				literalMatches.push({
					value: cand.value,
					count: cand.count,
					matchRanges: [[start, cand.value.length]],
					isFuzzy: false,
					rank: 0,
				});
			}
		} else {
			// `contains` or `equals` (autocomplete): prefer exact -> startsWith -> word-boundary -> contains
			const idx = lower.indexOf(needle);
			if (idx >= 0) {
				let rank = 3;
				if (lower === needle) rank = 0;
				else if (idx === 0) rank = 1;
				else {
					const prev = lower[idx - 1];
					if (prev === " " || prev === "-" || prev === "_" || prev === "/") {
						rank = 2;
					}
				}
				literalMatches.push({
					value: cand.value,
					count: cand.count,
					matchRanges: [[idx, idx + needle.length]],
					isFuzzy: false,
					rank,
				});
			}
		}
	}

	if (literalMatches.length > 0) {
		literalMatches.sort((a, b) => {
			if (a.rank !== b.rank) return a.rank - b.rank;
			return a.value.localeCompare(b.value, undefined, { sensitivity: "base" });
		});
		return {
			items: literalMatches.slice(0, maxItems).map(({ rank: _r, ...rest }) => rest),
			totalMatches: literalMatches.length,
			isFuzzyFallback: false,
		};
	}

	// Fuzzy fallback (only when 0 literal matches exist, ignoring spaces in query for abbreviations)
	const compactNeedle = needle.replace(/\s+/g, "");
	if (!compactNeedle) {
		return { items: [], totalMatches: 0, isFuzzyFallback: false };
	}

	const fuzzyMatches: Array<TextSuggestion & { score: number }> = [];
	for (const cand of candidates) {
		const hit = fuzzySubsequenceMatch(compactNeedle, cand.value);
		if (hit) {
			fuzzyMatches.push({
				value: cand.value,
				count: cand.count,
				matchRanges: hit.ranges,
				isFuzzy: true,
				score: hit.score,
			});
		}
	}

	fuzzyMatches.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return a.value.localeCompare(b.value, undefined, { sensitivity: "base" });
	});

	return {
		items: fuzzyMatches.slice(0, maxItems).map(({ score: _s, ...rest }) => rest),
		totalMatches: fuzzyMatches.length,
		isFuzzyFallback: fuzzyMatches.length > 0,
	};
}

/**
 * Identify active filters that individually match 0 rows in the current view's dataset
 * (e.g. `Author: Anthropic` when switched to view `My`).
 */
/**
 * Return true if a single FilterValue currently has an active filter selection.
 */
export function isFilterValueActive(val: FilterValue | undefined): boolean {
	if (!val) return false;
	return (
		val.bool === "yes" ||
		val.bool === "no" ||
		Boolean(val.query && val.query.trim().length > 0) ||
		val.min !== undefined ||
		val.max !== undefined ||
		Boolean(val.from) ||
		Boolean(val.to) ||
		Boolean(val.values && val.values.length > 0)
	);
}

export function findConflictingFilters(
	rows: NormalizedRow[],
	defs: FilterDefinition[],
	state: FilterStateMap
): { properties: string[]; labels: string[] } {
	const properties: string[] = [];
	const labels: string[] = [];

	for (const def of defs) {
		const val = state[def.property];
		if (!isFilterValueActive(val)) continue;

		const matchesOnOwn = rows.some((row) => rowMatchesFilter(row, def, val));
		if (!matchesOnOwn) {
			properties.push(def.property);
			labels.push(def.label);
		}
	}

	return { properties, labels };
}

/**
 * Count how many filters currently have an active value.
 */
export function countActiveFilters(state: FilterStateMap): number {
	let count = 0;
	for (const val of Object.values(state)) {
		if (isFilterValueActive(val)) {
			count++;
		}
	}
	return count;
}
