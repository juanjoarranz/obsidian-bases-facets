import type { BasesConfigFile, Component, TFile } from "obsidian";

export type LayoutMode = "pills" | "inputs";
export type LanguageSetting = "auto" | "en" | "es" | "fr" | "de" | "pt" | "it";
export type PersistenceStorage = "workspace" | "block";
export type PersistMode = "block" | "workspace" | "none";
export type MatchMode = "any" | "all";
export type TextOperator = "contains" | "startsWith" | "endsWith" | "equals";

export type FilterType =
	| "auto"
	| "select"
	| "multiselect"
	| "text"
	| "boolean"
	| "tags"
	| "range"
	| "date-range"
	| "datetime-range";

export const EMPTY_TOKEN = "__BF_EMPTY__";
export const NOT_EMPTY_TOKEN = "__BF_NOT_EMPTY__";

export interface BasesFacetsSettings {
	language: LanguageSetting;
	defaultLayout: LayoutMode;
	persistenceStorage: PersistenceStorage;
	defaultRememberState: boolean;
	enableBasesProbe: boolean;
	defaultFaceted: boolean;
	defaultShowCounts: boolean;
	/** Default max presets shown inline before grouping the rest into an overflow dropdown (0 = dropdown only, null = unlimited) */
	defaultMaxVisiblePresets: number | null;
	textDebounceMs: number;
	showDiagnostics: boolean;
	workspaceState: Record<string, PersistedBlockState>;
}

export const DEFAULT_SETTINGS: BasesFacetsSettings = {
	language: "auto",
	defaultLayout: "pills",
	persistenceStorage: "workspace",
	defaultRememberState: true,
	enableBasesProbe: true,
	defaultFaceted: true,
	defaultShowCounts: true,
	defaultMaxVisiblePresets: 5,
	textDebounceMs: 450,
	showDiagnostics: false,
	workspaceState: {},
};

export interface FilterDefinition {
	/** Property reference: e.g. "author", "note.author", "file.name", "formula.used_in" */
	property: string;
	/** Display label shown on the pill/input */
	label: string;
	/** Control type */
	type: FilterType;
	/** Whether tags/select allows multiple values */
	multi?: boolean;
	/** Match mode for multiselect/tags ("any" = OR, "all" = AND) */
	match?: MatchMode;
	/** Text search operator */
	operator?: TextOperator;
	/** Delimiter for splitting string/formula values (e.g. ", ") */
	delimiter?: string;
	/** Expand hierarchical tags ("a/b/c" -> ["a", "a/b", "a/b/c"]) */
	hierarchical?: boolean;
	/** For boolean filters, treat missing/null as false when filtering "no" */
	treatNullAsFalse?: boolean;
	/** Include (Empty) and (Not empty) choices */
	includeEmpty?: boolean;
	/** Static manual options fallback/override */
	options?: string[];
	/** Custom sort order for options */
	order?: string[];
	/** Default filter value */
	default?: unknown;
	/** Placeholder for text/select inputs */
	placeholder?: string;
}

export interface PresetDefinition {
	name: string;
	view?: string;
	search?: string;
	values: Record<string, unknown>;
}

export interface BlockConfig {
	/** Path or link to external .base file (without #view suffix) */
	basePath: string;
	/** Initial view name (from `view:` or `base: File.base#View`) */
	view?: string;
	/** Optional subset of `.base` views exposed in this block (default: all views) */
	views?: string[];
	/** Optional unique block id for workspace persistence */
	id?: string;
	/** Visual layout mode */
	layout?: LayoutMode;
	/** Compute cascading/faceted options excluding self */
	faceted?: boolean;
	/** Show match counts beside options */
	showCounts?: boolean;
	/** Show Reset button when filters are active */
	showReset?: boolean;
	/** Show view switcher in the filter bar */
	showViewSwitcher?: boolean;
	/** Show discrete "Open .base" button */
	showOpenBase?: boolean;
	/** Show discrete "Configure" gear button */
	showConfigure?: boolean;
	/** Show Obsidian's native Bases toolbar (.bases-header) above the table/cards (default: true) */
	showBaseToolbar?: boolean;
	/** Show a global quick-search box in the block header searching across visible columns */
	showSearch?: boolean;
	/** Optional override for max presets shown inline before overflow dropdown (undefined = inherit default, 0 = dropdown only, null = unlimited) */
	maxVisiblePresets?: number | null;
	/** Keep filter bar (and Base headers) pinned while scrolling large result sets */
	stickyHeader?: boolean;
	/** Optional CSS max-height for the scrollable Base area when stickyHeader is enabled (default: "70vh") */
	maxHeight?: string;
	/** Automatically infer filters from the active view's `order` columns */
	autoFilters?: boolean;
	/** Whether to remember active filters between sessions (storage backend comes from plugin Settings) */
	rememberState?: boolean;
	/** Filter definitions */
	filters: FilterDefinition[];
	/** Quick filter presets */
	presets: PresetDefinition[];
	/** Persisted filter state loaded directly from the code block YAML (`state:`) */
	persistedState?: PersistedBlockState;
}

/**
 * Runtime value for a single filter.
 * Kept JSON/YAML friendly for clean persistence.
 */
export interface FilterValue {
	/** Selected discrete values (select, multiselect, tags) */
	values?: string[];
	/** Match semantics for multiple values */
	match?: MatchMode;
	/** Exclude (NOT) matching values */
	exclude?: boolean;
	/** Text query (text filter) */
	query?: string;
	/** Text operator */
	operator?: TextOperator;
	/** Boolean tri-state ("yes" | "no"; omitted/"all" = inactive) */
	bool?: "yes" | "no";
	/** Numeric range bounds */
	min?: number;
	max?: number;
	/** Date range bounds (YYYY-MM-DD) */
	from?: string;
	to?: string;
}

export type FilterStateMap = Record<string, FilterValue>;

export interface PersistedBlockState {
	view?: string;
	search?: string;
	filters?: Record<string, unknown>;
}

/**
 * Normalized dataset row used by the pure faceting engine.
 */
export interface NormalizedRow {
	path: string;
	/** Map from normalized property key (e.g. "author", "file.name", "formula.used_in") to extracted values */
	values: Record<string, NormalizedPropertyValue>;
}

export interface NormalizedPropertyValue {
	/** Raw scalar/array representation */
	raw: unknown;
	/** Extracted display tokens (for select/multiselect/tags/list/delimited) */
	tokens: string[];
	/** Whether the source property is a list/array */
	isList: boolean;
	/** Whether values originated from Obsidian wikilinks */
	isLink: boolean;
	/** Lowercased string representation for text matching */
	text: string;
	/** Parsed numeric value if applicable */
	num: number | null;
	/** Parsed YYYY-MM-DD date string if applicable */
	dateYmd: string | null;
	/** Parsed YYYY-MM-DDTHH:mm datetime string if applicable */
	dateTimeIso: string | null;
	/** True when source date value carries an explicit time component */
	hasTime: boolean;
	/** Parsed boolean if applicable */
	bool: boolean | null;
	/** True when property is null, undefined, empty string, or empty array */
	isEmpty: boolean;
}

export interface FacetOption {
	value: string;
	label: string;
	count: number;
	selected: boolean;
}

export type DiscoveryEngineType = "metadata-scanner" | "bases-probe" | "static";

export interface DataDiscoveryResult {
	engine: DiscoveryEngineType;
	rows: NormalizedRow[];
	durationMs: number;
	/** View name these discovered rows correspond to (prevents stale-view flashes during async probe) */
	forView?: string;
	/** True while async BasesView Probe is refreshing rows/formulas for the active view */
	pendingProbe?: boolean;
	/** Properties that are formulas and unavailable without probe/static options */
	unsupportedFormulas: string[];
	/** Diagnostic status string for BasesView Probe */
	probeStatus?: string;
}

export interface DiagnosticsInfo {
	engine: DiscoveryEngineType;
	discoveryMs: number;
	renderMs: number;
	totalRows: number;
	filteredRows: number;
	activeView: string;
	compiledExpressions: string[];
	unsupportedFormulas: string[];
	persistMode: PersistMode;
	lastPersistAt?: string;
}

/**
 * Decoupled bridge interface (Architecture Option C).
 * Phase 1 implements DynamicInlineBridge; FrontmatterBridge can be added later if needed.
 */
export interface BaseBridge {
	readonly kind: "dynamic-inline" | "frontmatter";
	renderBase(params: {
		containerEl: HTMLElement;
		baseConfig: BasesConfigFile;
		activeViewName: string;
		allowedViews?: string[];
		compiledFilters: BasesFilterNode[];
		sourcePath: string;
		parentComponent: Component;
		onNativeViewChange?: (viewName: string) => void;
		onColumnSizeChanged?: (changedSizes: Record<string, number>) => void;
		onColumnSyncDebug?: (info: string) => void;
	}): Promise<{ renderMs: number }>;
	destroy(): void;
}

export type BasesFilterNode =
	| string
	| { and: BasesFilterNode[] }
	| { or: BasesFilterNode[] }
	| { not: BasesFilterNode[] };

export interface ResolvedBaseSource {
	file: TFile;
	config: BasesConfigFile;
	viewNames: string[];
}
