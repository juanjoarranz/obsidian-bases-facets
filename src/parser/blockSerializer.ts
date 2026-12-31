import type { BasesConfigFile } from "obsidian";
import {
	BasesFacetsSettings,
	BlockConfig,
	FilterDefinition,
	PersistedBlockState,
	PresetDefinition,
} from "../types";
import { inferDisplayLabel } from "./blockParser";

export interface BlockDraftInput {
	basePath: string;
	view?: string;
	views?: string[];
	id?: string;
	layout: "pills" | "inputs";
	rememberState: boolean;
	autoFilters: boolean;
	faceted: boolean;
	showCounts: boolean;
	showReset: boolean;
	showViewSwitcher: boolean;
	showOpenBase: boolean;
	showConfigure: boolean;
	showBaseToolbar: boolean;
	showSearch: boolean;
	/** undefined = inherit plugin default, 0 = dropdown only, N > 0 = first N inline, null = unlimited ("all") */
	maxVisiblePresets?: number | null;
	stickyHeader: boolean;
	maxHeight?: string;
	filters: FilterDefinition[];
}

export function serializeFilterDefinition(
	def: FilterDefinition,
	baseConfig?: BasesConfigFile
): Record<string, unknown> {
	const out: Record<string, unknown> = {
		property: def.property,
	};

	const inferredLabel = inferDisplayLabel(def.property, baseConfig);
	if (def.label && def.label.trim() && def.label.trim() !== inferredLabel) {
		out.label = def.label.trim();
	} else if (def.label && def.label.trim()) {
		out.label = def.label.trim();
	}

	if (def.type && def.type !== "auto") {
		out.type = def.type;
	}
	if (def.multi !== undefined) {
		out.multi = def.multi;
	}
	if (def.match && def.match !== "any") {
		out.match = def.match;
	}
	if (def.operator && def.operator !== "contains") {
		out.operator = def.operator;
	}
	if (def.delimiter) {
		out.delimiter = def.delimiter;
	}
	if (def.hierarchical === false) {
		out.hierarchical = false;
	} else if (def.type === "tags" && def.hierarchical === true) {
		out.hierarchical = true;
	}
	if (def.treatNullAsFalse) {
		out.treatNullAsFalse = true;
	}
	if (def.includeEmpty) {
		out.includeEmpty = true;
	}
	if (def.options && def.options.length > 0) {
		out.options = def.options;
	}
	if (def.order && def.order.length > 0) {
		out.order = def.order;
	}
	if (def.placeholder) {
		out.placeholder = def.placeholder;
	}
	if (def.default !== undefined && def.default !== "") {
		out.default = def.default;
	}

	return out;
}

/**
 * Build a clean, minimal YAML-ready object from a visual configurator draft,
 * preserving existing presets and persisted state.
 */
export function buildBlockYamlObject(
	draft: BlockDraftInput,
	settings: BasesFacetsSettings,
	options?: {
		baseConfig?: BasesConfigFile;
		presets?: PresetDefinition[];
		state?: PersistedBlockState | null;
	}
): Record<string, unknown> {
	const out: Record<string, unknown> = {
		base: draft.basePath,
	};

	if (draft.view && draft.view.trim()) {
		out.view = draft.view.trim();
	}
	if (draft.views && draft.views.length > 0) {
		const allBaseViews = (options?.baseConfig?.views ?? [])
			.map((v) => v.name)
			.filter((n): n is string => Boolean(n));
		const allSelected =
			allBaseViews.length > 0 &&
			draft.views.length === allBaseViews.length &&
			allBaseViews.every((vn) => draft.views!.includes(vn));
		if (!allSelected) {
			out.views = [...draft.views];
		}
	}
	if (draft.id && draft.id.trim()) {
		out.id = draft.id.trim();
	}

	out.layout = draft.layout;

	if (draft.rememberState !== settings.defaultRememberState) {
		out.rememberState = draft.rememberState;
	}
	if (draft.autoFilters) {
		out.autoFilters = true;
	}
	if (draft.faceted !== settings.defaultFaceted) {
		out.faceted = draft.faceted;
	}
	if (draft.showCounts !== settings.defaultShowCounts) {
		out.showCounts = draft.showCounts;
	}
	if (!draft.showReset) {
		out.showReset = false;
	}
	if (!draft.showViewSwitcher) {
		out.showViewSwitcher = false;
	}
	if (!draft.showOpenBase) {
		out.showOpenBase = false;
	}
	if (!draft.showConfigure) {
		out.showConfigure = false;
	}
	if (!draft.showBaseToolbar) {
		out.showBaseToolbar = false;
	}
	if (draft.showSearch) {
		out.showSearch = true;
	}
	if (
		draft.maxVisiblePresets !== undefined &&
		draft.maxVisiblePresets !== settings.defaultMaxVisiblePresets
	) {
		out.maxVisiblePresets =
			draft.maxVisiblePresets === null ? "all" : draft.maxVisiblePresets;
	}
	if (draft.stickyHeader) {
		out.stickyHeader = true;
		if (draft.maxHeight && draft.maxHeight.trim()) {
			out.maxHeight = draft.maxHeight.trim();
		}
	}

	if (options?.presets && options.presets.length > 0) {
		out.presets = options.presets.map((p) => ({
			name: p.name,
			...(p.view ? { view: p.view } : {}),
			...(p.search ? { search: p.search } : {}),
			...(Object.keys(p.values).length > 0 ? { values: p.values } : {}),
		}));
	}

	if (!draft.autoFilters && draft.filters.length > 0) {
		out.filters = draft.filters.map((f) =>
			serializeFilterDefinition(f, options?.baseConfig)
		);
	}

	const st = options?.state;
	const hasStateView = Boolean(st?.view);
	const hasStateSearch = Boolean(st?.search && st.search.trim());
	const hasStateFilters = Boolean(
		st?.filters && Object.keys(st.filters).length > 0
	);
	if (
		draft.rememberState &&
		settings.persistenceStorage === "block" &&
		st &&
		(hasStateView || hasStateSearch || hasStateFilters)
	) {
		const stateObj: Record<string, unknown> = {};
		if (hasStateView) stateObj.view = st.view;
		if (hasStateSearch) stateObj.search = st.search?.trim();
		if (hasStateFilters) stateObj.filters = st.filters;
		out.state = stateObj;
	}

	return out;
}

/**
 * Convert an existing BlockConfig into a concrete BlockDraftInput for the visual configurator.
 */
export function blockConfigToDraft(
	config: BlockConfig,
	settings: BasesFacetsSettings
): BlockDraftInput {
	return {
		basePath: config.basePath,
		view: config.view,
		views: config.views ? [...config.views] : undefined,
		id: config.id,
		layout: config.layout ?? settings.defaultLayout,
		rememberState: config.rememberState ?? settings.defaultRememberState,
		autoFilters: Boolean(config.autoFilters),
		faceted: config.faceted ?? settings.defaultFaceted,
		showCounts: config.showCounts ?? settings.defaultShowCounts,
		showReset: config.showReset ?? true,
		showViewSwitcher: config.showViewSwitcher ?? true,
		showOpenBase: config.showOpenBase ?? true,
		showConfigure: config.showConfigure ?? true,
		showBaseToolbar: config.showBaseToolbar ?? true,
		showSearch: Boolean(config.showSearch),
		maxVisiblePresets: config.maxVisiblePresets,
		stickyHeader: Boolean(config.stickyHeader),
		maxHeight: config.maxHeight,
		filters: config.filters.map((f) => ({ ...f })),
	};
}
