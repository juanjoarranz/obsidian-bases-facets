import { App, BasesConfigFile } from "obsidian";
import { FilterDefinition, FilterType } from "../types";
import {
	inferDisplayLabel,
	inferFormulaDelimiter,
	normalizePropertyKey,
} from "../parser/blockParser";
import { scanVaultMetadata } from "./metadataScanner";
import {
	getCompatibleFilterTypes,
	resolveFilterType,
	supportsAllMatchMode,
} from "./facetEngine";

export type PropertyOrigin = "view" | "formula" | "base" | "note" | "file";

export interface DiscoveredProperty {
	property: string;
	label: string;
	suggestedType: Exclude<FilterType, "auto">;
	allowedTypes: Exclude<FilterType, "auto">[];
	suggestedDelimiter?: string;
	supportsAll: boolean;
	origin: PropertyOrigin;
	inActiveView: boolean;
}

const STANDARD_FILE_PROPS = [
	"file.name",
	"file.folder",
	"file.tags",
	"file.ctime",
	"file.mtime",
	"file.ext",
];

/**
 * Discover candidate properties strictly belonging to the selected `.base` file + active view:
 * 1. Columns in the active view's `order`
 * 2. Formulas declared in the `.base` (`formula.*`)
 * 3. Other properties declared in other views (`order`, `groupBy`, `sort`) or `properties:`
 * 4. Any properties already configured in the block's YAML filters
 * 5. Fallback to standard `file.*` properties only when the `.base` defines none
 */
export function discoverAvailableProperties(
	app: App,
	baseConfig: BasesConfigFile,
	activeViewName?: string,
	existingFilterProps?: string[]
): DiscoveredProperty[] {
	const views = baseConfig.views ?? [];
	const activeView =
		(activeViewName ? views.find((v) => v.name === activeViewName) : undefined) ??
		views[0];

	const activeViewOrder = (activeView?.order ?? []).map((p) =>
		normalizePropertyKey(p)
	);
	const activeViewSet = new Set(activeViewOrder);

	const candidates = new Map<string, { origin: PropertyOrigin; inActiveView: boolean }>();

	const register = (rawProp: string, origin: PropertyOrigin, inActiveView = false) => {
		const prop = normalizePropertyKey(rawProp);
		if (!prop) return;
		const prev = candidates.get(prop);
		if (!prev) {
			candidates.set(prop, { origin, inActiveView });
		} else if (inActiveView && !prev.inActiveView) {
			candidates.set(prop, { ...prev, inActiveView: true });
		}
	};

	// 1. Active view columns (preserving order)
	for (const prop of activeViewOrder) {
		const origin: PropertyOrigin = prop.startsWith("formula.")
			? "formula"
			: prop.startsWith("file.")
				? "file"
				: "view";
		register(prop, origin, true);
	}

	// 2. Declared formulas
	if (baseConfig.formulas) {
		for (const fName of Object.keys(baseConfig.formulas)) {
			register(`formula.${fName}`, "formula", activeViewSet.has(`formula.${fName}`));
		}
	}

	// 3. Other views' columns (`order`, `groupBy`, `sort`) & top-level `properties:` config
	const registerFromBase = (rawKey: unknown) => {
		if (typeof rawKey !== "string" || !rawKey.trim()) return;
		const norm = normalizePropertyKey(rawKey);
		if (!norm) return;
		register(
			norm,
			norm.startsWith("formula.")
				? "formula"
				: norm.startsWith("file.")
					? "file"
					: "base",
			activeViewSet.has(norm)
		);
	};

	for (const v of views) {
		for (const col of v.order ?? []) {
			registerFromBase(col);
		}
		const viewRec = v as unknown as Record<string, unknown>;
		const groupBy = viewRec.groupBy;
		if (typeof groupBy === "string") {
			registerFromBase(groupBy);
		} else if (groupBy && typeof groupBy === "object") {
			registerFromBase((groupBy as Record<string, unknown>).property);
		}
		const sortList = viewRec.sort;
		if (Array.isArray(sortList)) {
			for (const s of sortList) {
				if (typeof s === "string") registerFromBase(s);
				else if (s && typeof s === "object") {
					registerFromBase((s as Record<string, unknown>).property);
				}
			}
		}
	}
	if (baseConfig.properties) {
		for (const key of Object.keys(baseConfig.properties)) {
			registerFromBase(key);
		}
	}

	// 4. Preserve any properties already configured in the block's YAML filters
	if (existingFilterProps) {
		for (const prop of existingFilterProps) {
			const norm = normalizePropertyKey(prop);
			if (!norm) continue;
			register(
				norm,
				norm.startsWith("formula.")
					? "formula"
					: norm.startsWith("file.")
						? "file"
						: "note",
				activeViewSet.has(norm)
			);
		}
	}

	// 5. Fallback to standard file.* properties ONLY if the .base defines no columns/properties at all
	if (candidates.size === 0) {
		for (const fp of STANDARD_FILE_PROPS) {
			register(fp, "file", false);
		}
	}

	// Scan only the discovered Base properties so `resolveFilterType` has data for type inference
	const allDefs: FilterDefinition[] = Array.from(candidates.keys()).map((p) => ({
		property: p,
		label: inferDisplayLabel(p, baseConfig),
		type: "auto",
	}));
	const fullScan = scanVaultMetadata(app, baseConfig, activeView?.name, allDefs);

	const typeManager = (
		app as unknown as {
			metadataTypeManager?: { getAssignedType?: (prop: string) => unknown };
		}
	).metadataTypeManager;

	const result: DiscoveredProperty[] = [];
	for (const [prop, meta] of candidates.entries()) {
		const def: FilterDefinition = {
			property: prop,
			label: inferDisplayLabel(prop, baseConfig),
			type: "auto",
		};
		const rawDeclared =
			!prop.includes(".") && typeof typeManager?.getAssignedType === "function"
				? typeManager.getAssignedType(prop)
				: undefined;
		const declaredType =
			typeof rawDeclared === "string" ? rawDeclared : undefined;

		const allowedTypes = getCompatibleFilterTypes(
			prop,
			fullScan.rows,
			declaredType
		);
		const rawSuggested = prop.startsWith("formula.")
			? "multiselect"
			: resolveFilterType(def, fullScan.rows);
		const suggestedType = allowedTypes.includes(rawSuggested)
			? rawSuggested
			: allowedTypes[0];

		const suggestedDelimiter = inferFormulaDelimiter(prop, baseConfig);
		const supportsAll = supportsAllMatchMode(
			{
				property: prop,
				type: suggestedType,
				delimiter: suggestedDelimiter,
			},
			fullScan.rows,
			declaredType
		);

		result.push({
			property: prop,
			label: def.label,
			suggestedType,
			allowedTypes,
			suggestedDelimiter,
			supportsAll,
			origin: meta.origin,
			inActiveView: meta.inActiveView,
		});
	}

	// Sort: active view columns first (in their view order), then formulas, base, note, file
	const originRank: Record<PropertyOrigin, number> = {
		view: 0,
		formula: 1,
		base: 2,
		note: 3,
		file: 4,
	};
	result.sort((a, b) => {
		if (a.inActiveView && !b.inActiveView) return -1;
		if (!a.inActiveView && b.inActiveView) return 1;
		if (a.inActiveView && b.inActiveView) {
			return activeViewOrder.indexOf(a.property) - activeViewOrder.indexOf(b.property);
		}
		const rDiff = originRank[a.origin] - originRank[b.origin];
		if (rDiff !== 0) return rDiff;
		return a.label.localeCompare(b.label);
	});

	return result;
}
