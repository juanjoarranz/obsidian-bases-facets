import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BasesConfigFile, Component, Menu } from "obsidian";
import {
	BaseBridge,
	BasesFacetsSettings,
	BlockConfig,
	DataDiscoveryResult,
	DiagnosticsInfo,
	FilterDefinition,
	FilterStateMap,
	FilterValue,
	LayoutMode,
	PersistMode,
	PresetDefinition,
} from "../types";
import {
	buildAutoFiltersFromView,
	coerceRawToFilterValue,
	inferDisplayLabel,
	inferFormulaDelimiter,
	normalizePropertyKey,
	serializeFilterStateForPersistence,
} from "../parser/blockParser";
import {
	compileAllFilters,
	compileGlobalSearchFilter,
} from "../compiler/filterCompiler";
import {
	collectTextCandidates,
	computeDiscreteModeCapabilities,
	computeFacetOptions,
	countActiveFilters,
	DiscreteModeCapabilities,
	filterRows,
	findConflictingFilters,
	isFilterValueActive,
	resolveFilterType,
	rowMatchesGlobalSearch,
	supportsAllMatchMode,
	TextCandidate,
} from "../data/facetEngine";
import { FilterControl } from "./FilterControls";
import { InfoTooltip } from "./InfoTooltip";
import { Popover } from "./Popover";
import { getMessages } from "../i18n";

export interface BasesFacetsAppProps {
	blockUid: string;
	blockConfig: BlockConfig;
	baseConfig: BasesConfigFile;
	viewNames: string[];
	sourcePath: string;
	settings: BasesFacetsSettings;
	discovery: DataDiscoveryResult;
	declaredPropertyTypes?: Record<string, string>;
	bridge: BaseBridge;
	parentComponent: Component;
	initialView: string;
	initialFilters: FilterStateMap;
	initialSearch?: string;
	onOpenBaseFile: () => void;
	onViewChanged: (nextView: string) => void;
	onColumnSizeChanged?: (
		viewName: string,
		changedSizes: Record<string, number>
	) => void;
	onPersistState: (
		defs: FilterDefinition[],
		nextFilters: FilterStateMap,
		nextView: string,
		isTyping: boolean,
		immediate?: boolean,
		nextSearch?: string
	) => void;
	onSavePresets?: (
		nextPresets: PresetDefinition[],
		defs: FilterDefinition[],
		currentFilters: FilterStateMap,
		currentView: string,
		currentSearch?: string
	) => void;
	onReorderFilters?: (
		nextFilters: FilterDefinition[],
		currentFilters: FilterStateMap,
		currentView: string,
		currentSearch?: string
	) => void;
	onConfigureBlock?: (
		defs: FilterDefinition[],
		currentFilters: FilterStateMap,
		currentView: string,
		currentSearch?: string
	) => void;
	hasUnsavedBlockState?: boolean;
	onFlushBlockState?: () => void;
	lastPersistAt?: string;
}

function formatFilterChipValue(val: FilterValue): string {
	if (val.bool) return val.bool;
	if (val.query) return `"${val.query}"`;
	if (val.min !== undefined || val.max !== undefined) {
		if (val.min !== undefined && val.max !== undefined) return `${val.min}–${val.max}`;
		return val.min !== undefined ? `≥ ${val.min}` : `≤ ${val.max}`;
	}
	if (val.from || val.to) {
		if (val.from && val.to) return `${val.from.replace("T", " ")} → ${val.to.replace("T", " ")}`;
		return val.from ? `≥ ${val.from.replace("T", " ")}` : `≤ ${val.to!.replace("T", " ")}`;
	}
	if (val.values && val.values.length > 0) {
		const prefix = val.exclude ? "≠ " : "";
		return `${prefix}${val.values.join(", ")}`;
	}
	return "";
}

export function BasesFacetsApp({
	blockUid,
	blockConfig,
	baseConfig,
	viewNames,
	sourcePath,
	settings,
	discovery,
	declaredPropertyTypes,
	bridge,
	parentComponent,
	initialView,
	initialFilters,
	initialSearch = "",
	onOpenBaseFile,
	onViewChanged,
	onColumnSizeChanged,
	onPersistState,
	onSavePresets,
	onReorderFilters,
	onConfigureBlock,
	hasUnsavedBlockState = false,
	onFlushBlockState,
	lastPersistAt,
}: BasesFacetsAppProps) {
	const t = getMessages();
	const [activeView, setActiveView] = useState<string>(initialView);
	const [filterState, setFilterState] = useState<FilterStateMap>(initialFilters);
	const [globalSearch, setGlobalSearch] = useState<string>(initialSearch);
	const [searchDraft, setSearchDraft] = useState<string>(initialSearch);
	const searchDebounceRef = useRef<number | null>(null);
	const [presets, setPresets] = useState<PresetDefinition[]>(blockConfig.presets);
	const [renderMs, setRenderMs] = useState<number>(0);
	const [colSyncDebug, setColSyncDebug] = useState<string>("");
	const [diagExpanded, setDiagExpanded] = useState<boolean>(false);

	// "+ Preset" popover state
	const [isAddPresetOpen, setIsAddPresetOpen] = useState(false);
	const [newPresetName, setNewPresetName] = useState("");
	const [includeViewInPreset, setIncludeViewInPreset] = useState(false);
	const addPresetBtnRef = useRef<HTMLButtonElement>(null);
	const presetNameInputRef = useRef<HTMLInputElement>(null);

	// "Edit preset" popover state (rename & assign/unassign target view)
	const [editingPreset, setEditingPreset] = useState<{
		originalName: string;
		anchorEl: HTMLElement | null;
	} | null>(null);
	const [editPresetName, setEditPresetName] = useState("");
	const [editPresetView, setEditPresetView] = useState("");
	const editPresetNameInputRef = useRef<HTMLInputElement>(null);

	// Drag-and-drop horizontal preset reordering
	const [draggedPresetIdx, setDraggedPresetIdx] = useState<number | null>(null);
	const [presetDropTarget, setPresetDropTarget] = useState<{
		index: number;
		position: "before" | "after";
	} | null>(null);
	const justDraggedPresetRef = useRef(false);

	// Overflow presets dropdown state
	const [isOverflowPresetsOpen, setIsOverflowPresetsOpen] = useState(false);
	const [overflowPresetsSearch, setOverflowPresetsSearch] = useState("");
	const overflowPresetsBtnRef = useRef<HTMLButtonElement>(null);
	const overflowSearchInputRef = useRef<HTMLInputElement>(null);

	// Drag-and-drop horizontal filter reordering (directly in the filter bar)
	const [draggedFilterIdx, setDraggedFilterIdx] = useState<number | null>(null);
	const [filterDropTarget, setFilterDropTarget] = useState<{
		index: number;
		position: "before" | "after";
	} | null>(null);
	const [armedFilterIdx, setArmedFilterIdx] = useState<number | null>(null);
	const justDraggedFilterRef = useRef(false);

	useEffect(() => {
		if (armedFilterIdx === null) return;
		const disarm = () => setArmedFilterIdx(null);
		window.addEventListener("mouseup", disarm);
		return () => window.removeEventListener("mouseup", disarm);
	}, [armedFilterIdx]);

	const baseContainerRef = useRef<HTMLDivElement>(null);
	const isFirstPersist = useRef(true);
	const lastChangeWasTyping = useRef(false);
	const persistImmediatelyRef = useRef(false);

	useEffect(() => {
		setPresets(blockConfig.presets);
	}, [blockConfig.presets]);

	useEffect(() => {
		if (isAddPresetOpen) {
			window.requestAnimationFrame(() => presetNameInputRef.current?.focus());
		} else {
			setNewPresetName("");
			setIncludeViewInPreset(false);
		}
	}, [isAddPresetOpen]);

	useEffect(() => {
		if (editingPreset) {
			window.requestAnimationFrame(() => {
				editPresetNameInputRef.current?.focus();
				editPresetNameInputRef.current?.select();
			});
		}
	}, [editingPreset]);

	useEffect(() => {
		if (isOverflowPresetsOpen) {
			window.requestAnimationFrame(() => {
				overflowSearchInputRef.current?.focus();
			});
		} else {
			setOverflowPresetsSearch("");
		}
	}, [isOverflowPresetsOpen]);

	const layout: LayoutMode = blockConfig.layout ?? settings.defaultLayout;
	const faceted = blockConfig.faceted ?? settings.defaultFaceted;
	const showCounts = blockConfig.showCounts ?? settings.defaultShowCounts;
	const showReset = blockConfig.showReset ?? true;
	const showViewSwitcher = (blockConfig.showViewSwitcher ?? true) && viewNames.length > 1;
	const showOpenBase = blockConfig.showOpenBase ?? true;
	const showConfigure = (blockConfig.showConfigure ?? true) && Boolean(onConfigureBlock);
	const showBaseToolbar = blockConfig.showBaseToolbar ?? true;
	const showSearch = Boolean(blockConfig.showSearch);
	const stickyHeader = Boolean(blockConfig.stickyHeader);
	const stickyStyle = stickyHeader && blockConfig.maxHeight
		? ({ "--bf-max-height": blockConfig.maxHeight } as React.CSSProperties)
		: undefined;
	const rememberState = blockConfig.rememberState ?? settings.defaultRememberState;
	const persistMode: PersistMode = rememberState ? settings.persistenceStorage : "none";

	// Compute active filter definitions (either explicit or auto-generated from the active view)
	const computedFilterDefs = useMemo<FilterDefinition[]>(() => {
		if (blockConfig.autoFilters || blockConfig.filters.length === 0) {
			return buildAutoFiltersFromView(baseConfig, activeView);
		}
		return blockConfig.filters.map((d) => {
			const autoDelim =
				d.delimiter === undefined
					? inferFormulaDelimiter(d.property, baseConfig)
					: undefined;
			return {
				...d,
				label: d.label || inferDisplayLabel(d.property, baseConfig),
				...(autoDelim ? { delimiter: autoDelim } : {}),
			};
		});
	}, [blockConfig.autoFilters, blockConfig.filters, baseConfig, activeView]);

	const [filterDefs, setFilterDefs] = useState<FilterDefinition[]>(computedFilterDefs);

	useEffect(() => {
		setFilterDefs(computedFilterDefs);
	}, [computedFilterDefs]);

	// Resolve `type: "auto"` to concrete control types based on discovered data
	const resolvedTypes = useMemo(() => {
		const map = new Map<string, ReturnType<typeof resolveFilterType>>();
		for (const def of filterDefs) {
			map.set(def.property, resolveFilterType(def, discovery.rows));
		}
		return map;
	}, [filterDefs, discovery.rows]);

	// Determine per-property whether `ALL` (AND intersection) is possible (multi-value fields only)
	const supportsAllByProp = useMemo(() => {
		const map = new Map<string, boolean>();
		for (const def of filterDefs) {
			const rType = resolvedTypes.get(def.property) ?? def.type;
			map.set(
				def.property,
				supportsAllMatchMode(
					{ ...def, type: rType },
					discovery.rows,
					declaredPropertyTypes?.[def.property]
				)
			);
		}
		return map;
	}, [filterDefs, resolvedTypes, discovery.rows, declaredPropertyTypes]);

	// Normalize impossible `match: "all"` on single-value fields back to `"any"`
	const effectiveFilterState = useMemo(() => {
		let changed = false;
		const next: FilterStateMap = {};
		for (const [prop, val] of Object.entries(filterState)) {
			if (val && val.match === "all" && supportsAllByProp.get(prop) === false) {
				next[prop] = { ...val, match: "any" };
				changed = true;
			} else {
				next[prop] = val;
			}
		}
		return changed ? next : filterState;
	}, [filterState, supportsAllByProp]);

	const unsupportedFormulaSet = useMemo(
		() => new Set(discovery.unsupportedFormulas),
		[discovery.unsupportedFormulas]
	);

	// Searchable columns for global quick-search (active view columns + file.name + filter props, excluding booleans)
	const searchableProps = useMemo(() => {
		if (!showSearch) return [];
		const activeViewObj =
			baseConfig.views?.find((v) => v.name === activeView) ??
			baseConfig.views?.[0];
		const rawProps: string[] = [
			"file.name",
			...(activeViewObj?.order ?? []).map((p) => normalizePropertyKey(p)),
			...filterDefs.map((d) => d.property),
		];
		const seen = new Set<string>();
		const out: string[] = [];
		for (const prop of rawProps) {
			if (!prop || seen.has(prop)) continue;
			seen.add(prop);
			if (resolvedTypes.get(prop) === "boolean") continue;
			let hasBoolOnly = false;
			let hasNonEmpty = false;
			for (const r of discovery.rows) {
				const c = r.values[prop];
				if (!c || c.isEmpty) continue;
				hasNonEmpty = true;
				if (c.bool !== null) {
					hasBoolOnly = true;
				} else {
					hasBoolOnly = false;
					break;
				}
			}
			if (hasNonEmpty && hasBoolOnly) continue;
			out.push(prop);
		}
		return out;
	}, [showSearch, baseConfig, activeView, filterDefs, resolvedTypes, discovery.rows]);

	const activeGlobalSearch = showSearch ? globalSearch.trim() : "";
	const hasActiveSearch = activeGlobalSearch.length > 0;

	const searchScopedRows = useMemo(() => {
		if (!hasActiveSearch) return discovery.rows;
		return discovery.rows.filter((row) =>
			rowMatchesGlobalSearch(row, searchableProps, activeGlobalSearch)
		);
	}, [discovery.rows, hasActiveSearch, searchableProps, activeGlobalSearch]);

	// Compute faceted options + mode capabilities (ALL/NOT viability) for discrete filters
	// and candidate values for hybrid text/fuzzy suggestions on `text` filters
	const { facetOptionsByProp, modeCapsByProp, textCandidatesByProp } = useMemo(() => {
		const optMap = new Map<string, ReturnType<typeof computeFacetOptions>>();
		const capMap = new Map<string, DiscreteModeCapabilities>();
		const txtMap = new Map<string, TextCandidate[]>();
		for (const def of filterDefs) {
			const rType = resolvedTypes.get(def.property);
			if (rType === "select" || rType === "multiselect" || rType === "tags") {
				const opts = computeFacetOptions(
					searchScopedRows,
					filterDefs,
					def,
					effectiveFilterState,
					faceted,
					{
						empty: t.emptyOption,
						notEmpty: t.notEmptyOption,
					}
				);
				optMap.set(def.property, opts);
				capMap.set(
					def.property,
					computeDiscreteModeCapabilities(
						searchScopedRows,
						filterDefs,
						def,
						effectiveFilterState,
						faceted,
						opts,
						!discovery.pendingProbe && unsupportedFormulaSet.has(def.property)
					)
				);
			} else if (rType === "text") {
				txtMap.set(
					def.property,
					collectTextCandidates(
						searchScopedRows,
						filterDefs,
						def,
						effectiveFilterState,
						faceted
					)
				);
			}
		}
		return {
			facetOptionsByProp: optMap,
			modeCapsByProp: capMap,
			textCandidatesByProp: txtMap,
		};
	}, [
		searchScopedRows,
		discovery.pendingProbe,
		filterDefs,
		resolvedTypes,
		effectiveFilterState,
		faceted,
		unsupportedFormulaSet,
		t.emptyOption,
		t.notEmptyOption,
	]);

	const filteredRowCount = useMemo(
		() => filterRows(searchScopedRows, filterDefs, effectiveFilterState).length,
		[searchScopedRows, filterDefs, effectiveFilterState]
	);

	// Compile active filters + optional global quick-search into Obsidian Bases YAML expressions
	const compiled = useMemo(() => {
		const baseCompiled = compileAllFilters(
			filterDefs,
			effectiveFilterState,
			discovery.rows
		);
		if (!hasActiveSearch) return baseCompiled;
		const gs = compileGlobalSearchFilter(activeGlobalSearch, searchableProps);
		if (!gs.node) return baseCompiled;
		return {
			nodes: [...baseCompiled.nodes, gs.node],
			flatSummary: gs.summary
				? [...baseCompiled.flatSummary, gs.summary]
				: baseCompiled.flatSummary,
		};
	}, [
		filterDefs,
		effectiveFilterState,
		discovery.rows,
		hasActiveSearch,
		activeGlobalSearch,
		searchableProps,
	]);

	const hasActiveUnsupportedFormula = useMemo(() => {
		if (unsupportedFormulaSet.size === 0) return false;
		return Object.entries(filterState).some(
			([prop, val]) => unsupportedFormulaSet.has(prop) && isFilterValueActive(val)
		);
	}, [filterState, unsupportedFormulaSet]);

	const isDiscoverySynced =
		!discovery.forView || discovery.forView === activeView;
	const canEvaluateZeroResults =
		isDiscoverySynced &&
		!discovery.pendingProbe &&
		!hasActiveUnsupportedFormula;
	const activeCount = useMemo(() => countActiveFilters(filterState), [filterState]);
	const totalActiveCount = activeCount + (hasActiveSearch ? 1 : 0);
	const conflicting = useMemo(() => {
		if (
			!canEvaluateZeroResults ||
			activeCount === 0 ||
			searchScopedRows.length === 0 ||
			filteredRowCount > 0
		) {
			return { properties: [], labels: [] };
		}
		return findConflictingFilters(searchScopedRows, filterDefs, filterState);
	}, [canEvaluateZeroResults, activeCount, searchScopedRows, filteredRowCount, filterDefs, filterState]);

	const handleClearConflicting = () => {
		if (conflicting.properties.length === 0) return;
		lastChangeWasTyping.current = false;
		setFilterState((prev) => {
			const next = { ...prev };
			for (const prop of conflicting.properties) {
				delete next[prop];
			}
			return next;
		});
	};

	// Handle native Bases view switches (detected via MutationObserver inside DynamicInlineBridge)
	const handleNativeViewChange = useCallback(
		(detectedView: string) => {
			setActiveView((prev) => {
				if (prev === detectedView) return prev;
				onViewChanged(detectedView);
				return detectedView;
			});
		},
		[onViewChanged]
	);

	// Render the embedded Base via BaseBridge whenever compiled filters, view, or baseConfig change
	useEffect(() => {
		const el = baseContainerRef.current;
		if (!el) return;
		let cancelled = false;

		void bridge
			.renderBase({
				containerEl: el,
				baseConfig,
				activeViewName: activeView,
				allowedViews: viewNames,
				compiledFilters: compiled.nodes,
				sourcePath,
				parentComponent,
				onNativeViewChange: handleNativeViewChange,
				onColumnSizeChanged: onColumnSizeChanged
					? (changedSizes) => onColumnSizeChanged(activeView, changedSizes)
					: undefined,
				onColumnSyncDebug: settings.showDiagnostics
					? (info) => setColSyncDebug(info)
					: undefined,
			})
			.then(({ renderMs: ms }) => {
				if (!cancelled && ms > 0) setRenderMs(ms);
			});

		return () => {
			cancelled = true;
		};
	}, [
		bridge,
		baseConfig,
		activeView,
		viewNames,
		compiled.nodes,
		sourcePath,
		parentComponent,
		handleNativeViewChange,
	]);

	// Persist state changes (skip initial mount emission)
	useEffect(() => {
		if (isFirstPersist.current) {
			isFirstPersist.current = false;
			return;
		}
		onPersistState(
			filterDefs,
			filterState,
			activeView,
			lastChangeWasTyping.current,
			persistImmediatelyRef.current,
			showSearch ? globalSearch : ""
		);
		lastChangeWasTyping.current = false;
		persistImmediatelyRef.current = false;
	}, [filterDefs, filterState, activeView, globalSearch, showSearch, onPersistState]);

	useEffect(() => {
		return () => {
			if (searchDebounceRef.current !== null) {
				window.clearTimeout(searchDebounceRef.current);
			}
		};
	}, []);

	const handleGlobalSearchInput = (nextVal: string) => {
		setSearchDraft(nextVal);
		if (searchDebounceRef.current !== null) {
			window.clearTimeout(searchDebounceRef.current);
		}
		if (!nextVal.trim()) {
			lastChangeWasTyping.current = false;
			setGlobalSearch("");
			return;
		}
		searchDebounceRef.current = window.setTimeout(() => {
			searchDebounceRef.current = null;
			lastChangeWasTyping.current = true;
			setGlobalSearch(nextVal);
		}, settings.textDebounceMs);
	};

	const handleClearGlobalSearch = () => {
		if (searchDebounceRef.current !== null) {
			window.clearTimeout(searchDebounceRef.current);
			searchDebounceRef.current = null;
		}
		lastChangeWasTyping.current = false;
		setSearchDraft("");
		setGlobalSearch("");
	};

	const handleFilterChange = useCallback(
		(property: string, nextValue: FilterValue | undefined, isTyping = false) => {
			lastChangeWasTyping.current = isTyping;
			setFilterState((prev) => {
				const copy = { ...prev };
				if (nextValue === undefined) {
					delete copy[property];
				} else {
					copy[property] = nextValue;
				}
				return copy;
			});
		},
		[]
	);

	const handleReset = () => {
		lastChangeWasTyping.current = false;
		setFilterState({});
		handleClearGlobalSearch();
	};

	const buildPresetFilterState = useCallback(
		(presetValues: Record<string, unknown>): FilterStateMap => {
			const next: FilterStateMap = {};
			const defByProp = new Map(filterDefs.map((d) => [d.property, d]));
			for (const [prop, rawVal] of Object.entries(presetValues)) {
				const def = defByProp.get(prop);
				if (!def) continue;
				const resolvedType = resolvedTypes.get(prop) ?? def.type;
				const coerced = coerceRawToFilterValue(
					{ ...def, type: resolvedType },
					rawVal
				);
				if (coerced) next[prop] = coerced;
			}
			return next;
		},
		[filterDefs, resolvedTypes]
	);

	const activePresetNames = useMemo(() => {
		const currentSerialized = JSON.stringify(
			Object.keys(filterState)
				.sort()
				.reduce<Record<string, FilterValue>>((acc, k) => {
					acc[k] = filterState[k];
					return acc;
				}, {})
		);
		const matches = new Set<string>();
		for (const preset of presets) {
			if (preset.view && preset.view !== activeView) continue;
			const targetSearch = showSearch ? (preset.search ?? "").trim() : "";
			if (targetSearch !== activeGlobalSearch) continue;
			const targetState = buildPresetFilterState(preset.values);
			if (Object.keys(targetState).length === 0 && !targetSearch) continue;
			const targetSerialized = JSON.stringify(
				Object.keys(targetState)
					.sort()
					.reduce<Record<string, FilterValue>>((acc, k) => {
						acc[k] = targetState[k];
						return acc;
					}, {})
			);
			if (targetSerialized === currentSerialized) {
				matches.add(preset.name);
			}
		}
		return matches;
	}, [
		presets,
		activeView,
		showSearch,
		activeGlobalSearch,
		buildPresetFilterState,
		filterState,
	]);

	const handleApplyPreset = (preset: PresetDefinition) => {
		lastChangeWasTyping.current = false;
		persistImmediatelyRef.current = true;
		if (activePresetNames.has(preset.name)) {
			setFilterState({});
			handleClearGlobalSearch();
			return;
		}
		if (preset.view && viewNames.includes(preset.view) && preset.view !== activeView) {
			setActiveView(preset.view);
			onViewChanged(preset.view);
		}
		setFilterState(buildPresetFilterState(preset.values));
		if (searchDebounceRef.current !== null) {
			window.clearTimeout(searchDebounceRef.current);
			searchDebounceRef.current = null;
		}
		const nextSearch = (preset.search ?? "").trim();
		setSearchDraft(nextSearch);
		setGlobalSearch(nextSearch);
	};

	const activePreviewChips = useMemo(() => {
		const chips: Array<{ key: string; label: string; value: string }> = [];
		if (hasActiveSearch) {
			chips.push({
				key: "__bf_search__",
				label: t.cfgShowSearch,
				value: `"${activeGlobalSearch}"`,
			});
		}
		for (const def of filterDefs) {
			const val = filterState[def.property];
			if (!val) continue;
			const formatted = formatFilterChipValue(val);
			if (formatted) {
				chips.push({ key: def.property, label: def.label, value: formatted });
			}
		}
		return chips;
	}, [filterDefs, filterState, hasActiveSearch, activeGlobalSearch, t.cfgShowSearch]);

	const trimmedPresetName = newPresetName.trim();
	const existingPresetIdx = useMemo(
		() =>
			presets.findIndex(
				(p) => p.name.toLowerCase() === trimmedPresetName.toLowerCase()
			),
		[presets, trimmedPresetName]
	);

	const commitPresets = (nextPresets: PresetDefinition[]) => {
		setPresets(nextPresets);
		onSavePresets?.(
			nextPresets,
			filterDefs,
			filterState,
			activeView,
			activeGlobalSearch
		);
	};

	const handleCreateOrUpdatePreset = () => {
		if (!trimmedPresetName || totalActiveCount === 0) return;
		const serializedValues = serializeFilterStateForPersistence(
			filterDefs,
			filterState
		);
		if (Object.keys(serializedValues).length === 0 && !hasActiveSearch) return;

		const newPreset: PresetDefinition = {
			name: trimmedPresetName,
			...(includeViewInPreset ? { view: activeView } : {}),
			...(hasActiveSearch ? { search: activeGlobalSearch } : {}),
			values: serializedValues,
		};

		const nextPresets = [...presets];
		if (existingPresetIdx >= 0) {
			nextPresets[existingPresetIdx] = newPreset;
		} else {
			nextPresets.push(newPreset);
		}

		setIsAddPresetOpen(false);
		commitPresets(nextPresets);
	};

	const trimmedEditPresetName = editPresetName.trim();
	const editPresetNameConflict = useMemo(() => {
		if (!editingPreset || !trimmedEditPresetName) return false;
		return presets.some(
			(p) =>
				p.name !== editingPreset.originalName &&
				p.name.toLowerCase() === trimmedEditPresetName.toLowerCase()
		);
	}, [editingPreset, presets, trimmedEditPresetName]);

	const handleSaveEditedPreset = () => {
		if (!editingPreset || !trimmedEditPresetName || editPresetNameConflict) return;
		const nextView = editPresetView.trim();
		const nextPresets = presets.map((p) => {
			if (p.name !== editingPreset.originalName) return p;
			const updated: PresetDefinition = {
				name: trimmedEditPresetName,
				...(nextView ? { view: nextView } : {}),
				...(p.search ? { search: p.search } : {}),
				values: p.values,
			};
			return updated;
		});
		setEditingPreset(null);
		commitPresets(nextPresets);
	};

	const handlePresetContextMenu = (
		e: React.MouseEvent,
		preset: PresetDefinition,
		opts?: { fromOverflow?: boolean }
	) => {
		e.preventDefault();
		e.stopPropagation();
		const anchorEl = opts?.fromOverflow
			? overflowPresetsBtnRef.current
			: (e.currentTarget as HTMLElement);

		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle(t.presetMenuEdit)
				.setIcon("pencil")
				.onClick(() => {
					setIsAddPresetOpen(false);
					setIsOverflowPresetsOpen(false);
					setEditPresetName(preset.name);
					setEditPresetView(preset.view ?? "");
					setEditingPreset({ originalName: preset.name, anchorEl });
				})
		);
		menu.addItem((item) =>
			item
				.setTitle(t.presetMenuUpdate)
				.setIcon("refresh-cw")
				.setDisabled(totalActiveCount === 0)
				.onClick(() => {
					const serializedValues = serializeFilterStateForPersistence(
						filterDefs,
						filterState
					);
					if (Object.keys(serializedValues).length === 0 && !hasActiveSearch) return;
					const nextPresets = presets.map((p) =>
						p.name === preset.name
							? {
									name: p.name,
									...(p.view ? { view: activeView } : {}),
									...(hasActiveSearch ? { search: activeGlobalSearch } : {}),
									values: serializedValues,
								}
							: p
					);
					commitPresets(nextPresets);
				})
		);
		if (
			opts?.fromOverflow &&
			effectiveMaxVisiblePresets !== null &&
			effectiveMaxVisiblePresets !== undefined &&
			effectiveMaxVisiblePresets > 0
		) {
			menu.addItem((item) =>
				item
					.setTitle(t.presetMenuMoveToBar)
					.setIcon("pin")
					.onClick(() => {
						const idx = presets.findIndex((p) => p.name === preset.name);
						if (idx <= 0) return;
						const nextPresets = [...presets];
						const [moved] = nextPresets.splice(idx, 1);
						nextPresets.unshift(moved);
						setIsOverflowPresetsOpen(false);
						commitPresets(nextPresets);
					})
			);
		}
		menu.addItem((item) =>
			item
				.setTitle(t.presetMenuDelete)
				.setIcon("trash-2")
				.onClick(() => {
					const nextPresets = presets.filter((p) => p.name !== preset.name);
					if (nextPresets.length === 0) {
						setIsOverflowPresetsOpen(false);
					}
					commitPresets(nextPresets);
				})
		);
		menu.showAtMouseEvent(e.nativeEvent);
	};

	const handlePresetDragStart = (e: React.DragEvent, idx: number) => {
		e.stopPropagation();
		setDraggedPresetIdx(idx);
		e.dataTransfer.effectAllowed = "move";
		e.dataTransfer.setData("text/plain", String(idx));
	};

	const handlePresetDragOver = (
		e: React.DragEvent,
		idx: number,
		axis: "horizontal" | "vertical" = "horizontal"
	) => {
		if (draggedPresetIdx === null) return;
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = "move";
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const position: "before" | "after" =
			axis === "vertical"
				? e.clientY < rect.top + rect.height / 2
					? "before"
					: "after"
				: e.clientX < rect.left + rect.width / 2
					? "before"
					: "after";
		setPresetDropTarget((prev) =>
			prev && prev.index === idx && prev.position === position
				? prev
				: { index: idx, position }
		);
	};

	const handlePresetDrop = (e: React.DragEvent, idx: number) => {
		e.preventDefault();
		e.stopPropagation();
		if (draggedPresetIdx === null) return;
		const fromIdx = draggedPresetIdx;
		const pos =
			presetDropTarget && presetDropTarget.index === idx
				? presetDropTarget.position
				: "before";
		const rawTarget = pos === "after" ? idx + 1 : idx;
		const adjustedTarget = fromIdx < rawTarget ? rawTarget - 1 : rawTarget;

		setDraggedPresetIdx(null);
		setPresetDropTarget(null);
		justDraggedPresetRef.current = true;
		window.setTimeout(() => {
			justDraggedPresetRef.current = false;
		}, 100);

		if (adjustedTarget === fromIdx || adjustedTarget < 0 || adjustedTarget >= presets.length) {
			return;
		}
		const nextPresets = [...presets];
		const [moved] = nextPresets.splice(fromIdx, 1);
		nextPresets.splice(adjustedTarget, 0, moved);
		commitPresets(nextPresets);
	};

	const handlePresetDragEnd = () => {
		setDraggedPresetIdx(null);
		setPresetDropTarget(null);
		justDraggedPresetRef.current = true;
		window.setTimeout(() => {
			justDraggedPresetRef.current = false;
		}, 100);
	};

	const canReorderFilters = Boolean(onReorderFilters) && filterDefs.length > 1;

	const handleFilterDragStart = (e: React.DragEvent, idx: number) => {
		if (!canReorderFilters) {
			e.preventDefault();
			return;
		}
		if (layout === "inputs" && armedFilterIdx !== idx) {
			e.preventDefault();
			return;
		}
		e.stopPropagation();
		setDraggedFilterIdx(idx);
		e.dataTransfer.effectAllowed = "move";
		e.dataTransfer.setData("text/plain", `bf-filter:${idx}`);
	};

	const handleFilterDragOver = (e: React.DragEvent, idx: number) => {
		if (draggedFilterIdx === null) return;
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = "move";
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const position: "before" | "after" =
			e.clientX < rect.left + rect.width / 2 ? "before" : "after";
		setFilterDropTarget((prev) =>
			prev && prev.index === idx && prev.position === position
				? prev
				: { index: idx, position }
		);
	};

	const handleFilterDrop = (e: React.DragEvent, idx: number) => {
		e.preventDefault();
		e.stopPropagation();
		if (draggedFilterIdx === null) return;
		const fromIdx = draggedFilterIdx;
		const pos =
			filterDropTarget && filterDropTarget.index === idx
				? filterDropTarget.position
				: "before";
		const rawTarget = pos === "after" ? idx + 1 : idx;
		const adjustedTarget = fromIdx < rawTarget ? rawTarget - 1 : rawTarget;

		setDraggedFilterIdx(null);
		setFilterDropTarget(null);
		setArmedFilterIdx(null);
		justDraggedFilterRef.current = true;
		window.setTimeout(() => {
			justDraggedFilterRef.current = false;
		}, 120);

		if (
			adjustedTarget === fromIdx ||
			adjustedTarget < 0 ||
			adjustedTarget >= filterDefs.length
		) {
			return;
		}

		const nextDefs = [...filterDefs];
		const [moved] = nextDefs.splice(fromIdx, 1);
		nextDefs.splice(adjustedTarget, 0, moved);
		setFilterDefs(nextDefs);
		onReorderFilters?.(nextDefs, filterState, activeView, activeGlobalSearch);
	};

	const handleFilterDragEnd = () => {
		setDraggedFilterIdx(null);
		setFilterDropTarget(null);
		setArmedFilterIdx(null);
		justDraggedFilterRef.current = true;
		window.setTimeout(() => {
			justDraggedFilterRef.current = false;
		}, 120);
	};

	const handleViewSelect = (nextView: string) => {
		if (nextView === activeView) return;
		lastChangeWasTyping.current = false;
		setActiveView(nextView);
		onViewChanged(nextView);
	};

	const diagnostics: DiagnosticsInfo = {
		engine: discovery.engine,
		discoveryMs: discovery.durationMs,
		renderMs,
		totalRows: discovery.rows.length,
		filteredRows: filteredRowCount,
		activeView,
		compiledExpressions: compiled.flatSummary,
		unsupportedFormulas: discovery.unsupportedFormulas,
		persistMode,
		lastPersistAt,
	};

	const effectiveMaxVisiblePresets =
		blockConfig.maxVisiblePresets !== undefined
			? blockConfig.maxVisiblePresets
			: settings.defaultMaxVisiblePresets;

	const { visiblePresets, overflowPresets } = useMemo(() => {
		if (
			effectiveMaxVisiblePresets === null ||
			effectiveMaxVisiblePresets === undefined ||
			presets.length <= effectiveMaxVisiblePresets
		) {
			return { visiblePresets: presets, overflowPresets: [] as PresetDefinition[] };
		}
		if (effectiveMaxVisiblePresets <= 0) {
			return { visiblePresets: [] as PresetDefinition[], overflowPresets: presets };
		}
		return {
			visiblePresets: presets.slice(0, effectiveMaxVisiblePresets),
			overflowPresets: presets.slice(effectiveMaxVisiblePresets),
		};
	}, [presets, effectiveMaxVisiblePresets]);

	const activeOverflowPreset = useMemo(
		() => overflowPresets.find((p) => activePresetNames.has(p.name)) ?? null,
		[overflowPresets, activePresetNames]
	);

	const filteredOverflowPresets = useMemo(() => {
		const q = overflowPresetsSearch.trim().toLowerCase();
		const items = overflowPresets.map((preset, localIdx) => ({
			preset,
			globalIdx: visiblePresets.length + localIdx,
		}));
		if (!q) return items;
		return items.filter(
			({ preset }) =>
				preset.name.toLowerCase().includes(q) ||
				(preset.view && preset.view.toLowerCase().includes(q))
		);
	}, [overflowPresets, overflowPresetsSearch, visiblePresets.length]);

	const canAddPreset =
		Boolean(onSavePresets) && totalActiveCount > 0 && activePresetNames.size === 0;

	const hasUtilityRow =
		showViewSwitcher ||
		presets.length > 0 ||
		canAddPreset ||
		showSearch ||
		!showBaseToolbar ||
		showOpenBase ||
		showConfigure ||
		settings.showDiagnostics;

	return (
		<div
			className={`bf-root ${stickyHeader ? "bf-sticky-header" : ""} ${!showBaseToolbar ? "bf-hide-base-toolbar" : ""}`}
			style={stickyStyle}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			<div className="bf-header">
				{hasUtilityRow && (
				<div className="bf-utility-row">
					<div className="bf-utility-left">
						{showViewSwitcher && (
							<div className="bf-view-switcher" role="tablist" aria-label="Base views">
								{viewNames.map((vName) => (
									<button
										key={vName}
										type="button"
										role="tab"
										aria-selected={vName === activeView}
										className={`bf-view-tab ${vName === activeView ? "is-active" : ""}`}
										onClick={() => handleViewSelect(vName)}
									>
										{vName}
									</button>
								))}
							</div>
						)}

						{(presets.length > 0 || canAddPreset) && (
							<div className="bf-presets">
								{visiblePresets.map((preset, idx) => {
									const isPresetActive = activePresetNames.has(preset.name);
									const canDrag = Boolean(onSavePresets) && presets.length > 1;
									const isDragging = draggedPresetIdx === idx;
									const isDropBefore =
										presetDropTarget?.index === idx &&
										presetDropTarget.position === "before" &&
										draggedPresetIdx !== idx;
									const isDropAfter =
										presetDropTarget?.index === idx &&
										presetDropTarget.position === "after" &&
										draggedPresetIdx !== idx;
									return (
										<button
											key={preset.name}
											type="button"
											aria-pressed={isPresetActive}
											draggable={canDrag}
											className={`bf-preset-btn ${isPresetActive ? "is-active" : ""} ${isDragging ? "is-dragging" : ""} ${isDropBefore ? "is-drop-before" : ""} ${isDropAfter ? "is-drop-after" : ""}`}
											title={t.presetTooltip}
											onClick={() => {
												if (justDraggedPresetRef.current) return;
												handleApplyPreset(preset);
											}}
											onContextMenu={(e) => handlePresetContextMenu(e, preset)}
											onDragStart={
												canDrag ? (e) => handlePresetDragStart(e, idx) : undefined
											}
											onDragOver={
												canDrag
													? (e) => handlePresetDragOver(e, idx, "horizontal")
													: undefined
											}
											onDrop={canDrag ? (e) => handlePresetDrop(e, idx) : undefined}
											onDragEnd={canDrag ? handlePresetDragEnd : undefined}
										>
											★ {preset.name}
										</button>
									);
								})}

								{overflowPresets.length > 0 && (
									<>
										<button
											ref={overflowPresetsBtnRef}
											type="button"
											className={`bf-preset-btn bf-presets-overflow-btn ${activeOverflowPreset ? "is-active" : ""} ${isOverflowPresetsOpen ? "is-open" : ""}`}
											aria-expanded={isOverflowPresetsOpen}
											title={t.presetsOverflowTooltip(overflowPresets.length)}
											onClick={() => setIsOverflowPresetsOpen((p) => !p)}
										>
											{activeOverflowPreset
												? overflowPresets.length > 1
													? `★ ${activeOverflowPreset.name} (+${overflowPresets.length - 1}) ▾`
													: `★ ${activeOverflowPreset.name} ▾`
												: effectiveMaxVisiblePresets === 0
													? `★ ${t.presetsDropdownLabel(overflowPresets.length)} ▾`
													: `+${overflowPresets.length} ▾`}
										</button>

										<Popover
											anchorEl={overflowPresetsBtnRef.current}
											isOpen={isOverflowPresetsOpen}
											onClose={() => setIsOverflowPresetsOpen(false)}
											minWidth={220}
										>
											<div className="bf-popover-body">
												{overflowPresets.length > 5 && (
													<input
														ref={overflowSearchInputRef}
														type="text"
														className="bf-popover-search"
														placeholder={t.presetsSearchPlaceholder}
														value={overflowPresetsSearch}
														onChange={(e) => setOverflowPresetsSearch(e.target.value)}
														onKeyDown={(e) => {
															e.stopPropagation();
															if (e.key === "Escape") {
																setIsOverflowPresetsOpen(false);
															}
														}}
													/>
												)}
												<div className="bf-popover-list bf-presets-overflow-list">
													{filteredOverflowPresets.length === 0 ? (
														<div className="bf-popover-empty">{t.noMatchingOptions}</div>
													) : (
														filteredOverflowPresets.map(({ preset, globalIdx }) => {
															const isPresetActive = activePresetNames.has(preset.name);
															const canDragOverflow =
																Boolean(onSavePresets) &&
																presets.length > 1 &&
																!overflowPresetsSearch.trim();
															const isDragging = draggedPresetIdx === globalIdx;
															const isDropAbove =
																presetDropTarget?.index === globalIdx &&
																presetDropTarget.position === "before" &&
																draggedPresetIdx !== globalIdx;
															const isDropBelow =
																presetDropTarget?.index === globalIdx &&
																presetDropTarget.position === "after" &&
																draggedPresetIdx !== globalIdx;
															return (
																<button
																	key={preset.name}
																	type="button"
																	draggable={canDragOverflow}
																	className={`bf-overflow-preset-row ${isPresetActive ? "is-active" : ""} ${isDragging ? "is-dragging" : ""} ${isDropAbove ? "is-drop-above" : ""} ${isDropBelow ? "is-drop-below" : ""}`}
																	title={t.presetTooltip}
																	onClick={() => {
																		if (justDraggedPresetRef.current) return;
																		handleApplyPreset(preset);
																		setIsOverflowPresetsOpen(false);
																	}}
																	onContextMenu={(e) =>
																		handlePresetContextMenu(e, preset, {
																			fromOverflow: true,
																		})
																	}
																	onDragStart={
																		canDragOverflow
																			? (e) => handlePresetDragStart(e, globalIdx)
																			: undefined
																	}
																	onDragOver={
																		canDragOverflow
																			? (e) =>
																					handlePresetDragOver(
																						e,
																						globalIdx,
																						"vertical"
																					)
																			: undefined
																	}
																	onDrop={
																		canDragOverflow
																			? (e) => handlePresetDrop(e, globalIdx)
																			: undefined
																	}
																	onDragEnd={
																		canDragOverflow ? handlePresetDragEnd : undefined
																	}
																>
																	{canDragOverflow && (
																		<span
																			className="bf-overflow-drag-grip"
																			aria-hidden="true"
																		>
																			⋮⋮
																		</span>
																	)}
																	<span className="bf-overflow-preset-name">
																		★ {preset.name}
																	</span>
																	{preset.view && (
																		<span className="bf-overflow-preset-view">
																			{preset.view}
																		</span>
																	)}
																</button>
															);
														})
													)}
												</div>
											</div>
										</Popover>
									</>
								)}

								{presets.length > 0 && (
									<InfoTooltip
										id={`bf-presets-help-${blockUid}`}
										className="bf-presets-info"
										text={
											presets.length > 1
												? t.presetsHelpMulti
												: t.presetsHelpSingle
										}
									/>
								)}

								<Popover
									anchorEl={editingPreset?.anchorEl ?? null}
									isOpen={Boolean(editingPreset)}
									onClose={() => setEditingPreset(null)}
									minWidth={250}
								>
									<div className="bf-popover-body">
										<input
											ref={editPresetNameInputRef}
											type="text"
											className="bf-popover-search"
											placeholder={t.presetNamePlaceholder}
											value={editPresetName}
											onChange={(e) => setEditPresetName(e.target.value)}
											onKeyDown={(e) => {
												e.stopPropagation();
												if (e.key === "Enter") {
													e.preventDefault();
													handleSaveEditedPreset();
												}
											}}
										/>
										{viewNames.length > 1 && (
											<label className="bf-preset-view-row">
												<span>{t.presetViewLabel}</span>
												<select
													className="bf-preset-view-select"
													value={editPresetView}
													onChange={(e) => setEditPresetView(e.target.value)}
												>
													<option value="">{t.presetViewAny}</option>
													{viewNames.map((vn) => (
														<option key={vn} value={vn}>
															{vn}
														</option>
													))}
												</select>
											</label>
										)}
										<button
											type="button"
											className="bf-preset-submit-btn"
											disabled={!trimmedEditPresetName || editPresetNameConflict}
											onClick={handleSaveEditedPreset}
										>
											{t.presetUpdateBtn}
										</button>
									</div>
								</Popover>

								{canAddPreset && (
									<>
										<button
											ref={addPresetBtnRef}
											type="button"
											className="bf-add-preset-btn"
											title={t.addPresetTooltip}
											onClick={() => setIsAddPresetOpen((p) => !p)}
										>
											{t.addPresetBtn}
										</button>

										<Popover
											anchorEl={addPresetBtnRef.current}
											isOpen={isAddPresetOpen}
											onClose={() => setIsAddPresetOpen(false)}
											minWidth={260}
										>
											<div className="bf-popover-body">
												<input
													ref={presetNameInputRef}
													type="text"
													className="bf-popover-search"
													placeholder={t.presetNamePlaceholder}
													value={newPresetName}
													onChange={(e) => setNewPresetName(e.target.value)}
													onKeyDown={(e) => {
														e.stopPropagation();
														if (e.key === "Enter") {
															e.preventDefault();
															handleCreateOrUpdatePreset();
														}
													}}
												/>
												{activePreviewChips.length > 0 && (
													<div className="bf-preset-preview-chips">
														{activePreviewChips.map((chip) => (
															<span key={chip.key} className="bf-preview-chip">
																<strong>{chip.label}:</strong> {chip.value}
															</span>
														))}
													</div>
												)}
												{viewNames.length > 1 && (
													<label className="bf-preset-checkbox-row">
														<input
															type="checkbox"
															checked={includeViewInPreset}
															onChange={(e) =>
																setIncludeViewInPreset(e.target.checked)
															}
														/>
														<span>{t.presetIncludeView(activeView)}</span>
													</label>
												)}
												<button
													type="button"
													className="bf-preset-submit-btn"
													disabled={!trimmedPresetName}
													onClick={handleCreateOrUpdatePreset}
												>
													{existingPresetIdx >= 0
														? t.presetUpdateBtn
														: t.presetCreateBtn}
												</button>
											</div>
										</Popover>
									</>
								)}
							</div>
						)}
					</div>

					<div className="bf-utility-right">
						{showSearch && (
							<div
								className={`bf-global-search ${searchDraft.trim() ? "bf-is-active" : ""}`}
							>
								<span className="bf-global-search-icon" aria-hidden="true">
									⌕
								</span>
								<input
									type="text"
									className="bf-global-search-input"
									placeholder={t.globalSearchPlaceholder}
									value={searchDraft}
									onChange={(e) => handleGlobalSearchInput(e.target.value)}
									onKeyDown={(e) => {
										e.stopPropagation();
										if (e.key === "Escape" && searchDraft) {
											e.preventDefault();
											handleClearGlobalSearch();
										}
									}}
								/>
								{searchDraft && (
									<button
										type="button"
										className="bf-global-search-clear"
										onClick={handleClearGlobalSearch}
										title={t.globalSearchClear}
										aria-label={t.globalSearchClear}
									>
										✕
									</button>
								)}
							</div>
						)}

						{!showBaseToolbar &&
							!(discovery.pendingProbe && hasActiveUnsupportedFormula) && (
							<span className="bf-results-badge">
								{t.resultsBadge(
									hasActiveUnsupportedFormula
										? discovery.rows.length
										: filteredRowCount,
									discovery.rows.length,
									totalActiveCount > 0 && !hasActiveUnsupportedFormula
								)}
							</span>
						)}

						{persistMode === "block" && hasUnsavedBlockState && onFlushBlockState && (
							<button
								type="button"
								className="bf-util-btn is-active"
								onClick={onFlushBlockState}
								title={t.saveTooltip}
							>
								{t.saveBtn}
							</button>
						)}

						{settings.showDiagnostics && (
							<button
								type="button"
								className={`bf-util-btn ${diagExpanded ? "is-active" : ""}`}
								onClick={() => setDiagExpanded((p) => !p)}
								title={t.diagToggleTooltip}
							>
								Debug: {diagnostics.engine === "bases-probe" ? "Probe" : "Scanner"} ·{" "}
								{diagnostics.discoveryMs}ms / {diagnostics.renderMs}ms
							</button>
						)}

						{showOpenBase && (
							<button
								type="button"
								className="bf-util-btn"
								onClick={onOpenBaseFile}
								title={t.openBaseTooltip(blockConfig.basePath)}
							>
								{t.openBaseBtn}
							</button>
						)}

						{showConfigure && onConfigureBlock && (
							<button
								type="button"
								className="bf-util-btn bf-cfg-trigger-btn"
								onClick={() =>
									onConfigureBlock(
										filterDefs,
										filterState,
										activeView,
										activeGlobalSearch
									)
								}
								title={t.configureTooltip}
								aria-label={t.configureTooltip}
							>
								{t.configureBtn}
							</button>
						)}
					</div>
				</div>
			)}

			{/* Filter bar (supports both `pills` and `inputs` layouts) */}
			<div className={`bf-bar bf-layout-${layout}`}>
				{filterDefs.map((def, idx) => {
					const rType = resolvedTypes.get(def.property) ?? "select";
					const isDraggingFilter = draggedFilterIdx === idx;
					const isDropBefore =
						filterDropTarget?.index === idx &&
						filterDropTarget.position === "before" &&
						draggedFilterIdx !== idx;
					const isDropAfter =
						filterDropTarget?.index === idx &&
						filterDropTarget.position === "after" &&
						draggedFilterIdx !== idx;
					const isSlotDraggable =
						canReorderFilters &&
						(layout === "pills" || armedFilterIdx === idx);

					return (
						<div
							key={def.property}
							className={`bf-filter-slot ${canReorderFilters ? "is-reorderable" : ""} ${isDraggingFilter ? "is-dragging" : ""} ${isDropBefore ? "is-drop-before" : ""} ${isDropAfter ? "is-drop-after" : ""}`}
							draggable={isSlotDraggable}
							onMouseOverCapture={(e) => {
								if (!canReorderFilters || layout !== "inputs" || draggedFilterIdx !== null) {
									return;
								}
								const target = e.target as HTMLElement | null;
								if (target?.closest(".bf-input-label")) {
									if (armedFilterIdx !== idx) setArmedFilterIdx(idx);
								} else if (armedFilterIdx === idx) {
									setArmedFilterIdx(null);
								}
							}}
							onMouseLeave={() => {
								if (armedFilterIdx === idx && draggedFilterIdx === null) {
									setArmedFilterIdx(null);
								}
							}}
							onMouseDownCapture={(e) => {
								if (!canReorderFilters || layout !== "inputs") return;
								const target = e.target as HTMLElement | null;
								if (target?.closest(".bf-input-label")) {
									setArmedFilterIdx(idx);
								} else if (armedFilterIdx !== null) {
									setArmedFilterIdx(null);
								}
							}}
							onClickCapture={(e) => {
								if (justDraggedFilterRef.current) {
									e.stopPropagation();
									e.preventDefault();
								}
							}}
							onDragStart={(e) => handleFilterDragStart(e, idx)}
							onDragOver={(e) => handleFilterDragOver(e, idx)}
							onDrop={(e) => handleFilterDrop(e, idx)}
							onDragEnd={handleFilterDragEnd}
						>
							<FilterControl
								blockUid={blockUid}
								def={def}
								resolvedType={rType}
								value={effectiveFilterState[def.property]}
								options={facetOptionsByProp.get(def.property) ?? []}
								layout={layout}
								showCounts={showCounts}
								textDebounceMs={settings.textDebounceMs}
								isUnsupportedFormula={
									!discovery.pendingProbe && unsupportedFormulaSet.has(def.property)
								}
								supportsAll={supportsAllByProp.get(def.property) ?? false}
								modeCaps={modeCapsByProp.get(def.property)}
								textCandidates={textCandidatesByProp.get(def.property)}
								reorderable={canReorderFilters}
								onChange={(next, isTyping) =>
									handleFilterChange(def.property, next, isTyping)
								}
							/>
						</div>
					);
				})}

				{showReset && totalActiveCount > 0 && (
					<button
						type="button"
						className="bf-reset-btn"
						onClick={handleReset}
						title={t.resetTooltip}
					>
						{t.reset(totalActiveCount)}
					</button>
				)}

				{canReorderFilters && (
					<InfoTooltip
						id={`bf-filters-help-${blockUid}`}
						className="bf-filters-info"
						text={
							layout === "inputs"
								? t.filtersReorderHelpInputs
								: t.filtersReorderHelpPills
						}
					/>
				)}
			</div>

			{/* Non-destructive zero-results banner (Option 1) */}
			{canEvaluateZeroResults &&
				totalActiveCount > 0 &&
				discovery.rows.length > 0 &&
				filteredRowCount === 0 && (
				<div className="bf-empty-banner" role="status">
					<span className="bf-empty-banner-text">
						ⓘ {t.noResultsWithFilters(activeView)}
					</span>
					<div className="bf-empty-banner-actions">
						{conflicting.properties.length > 0 &&
							conflicting.properties.length < activeCount && (
								<button
									type="button"
									className="bf-banner-btn is-primary"
									onClick={handleClearConflicting}
								>
									{t.clearConflicting(conflicting.labels.join(", "))}
								</button>
							)}
						<button
							type="button"
							className="bf-banner-btn"
							onClick={handleReset}
						>
							{t.clearAllFilters}
						</button>
					</div>
				</div>
			)}

			{/* Collapsible Diagnostics Panel */}
			{settings.showDiagnostics && diagExpanded && (
				<div className="bf-diagnostics">
					<div className="bf-diag-grid">
						<span>
							<strong>{t.diagBridge}</strong> {bridge.kind}
						</span>
						<span>
							<strong>{t.diagEngine}</strong> {diagnostics.engine} ({diagnostics.discoveryMs} ms)
						</span>
						<span>
							<strong>{t.diagBaseRender}</strong> {diagnostics.renderMs} ms
						</span>
						<span>
							<strong>{t.diagActiveView}</strong> {diagnostics.activeView}
						</span>
						<span>
							<strong>{t.diagFacetRows}</strong> {diagnostics.filteredRows} / {diagnostics.totalRows}
						</span>
						<span>
							<strong>{t.diagPersistence}</strong> {diagnostics.persistMode}
							{diagnostics.lastPersistAt ? ` (${diagnostics.lastPersistAt})` : ""}
						</span>
						{discovery.probeStatus && (
							<span>
								<strong>Probe:</strong> {discovery.probeStatus}
							</span>
						)}
						{colSyncDebug && (
							<span>
								<strong>Col sync:</strong> {colSyncDebug}
							</span>
						)}
					</div>
					{diagnostics.unsupportedFormulas.length > 0 && (
						<div className="bf-diag-warn">
							{t.diagUnsupportedFormulas}{" "}
							<code>{diagnostics.unsupportedFormulas.join(", ")}</code> — {t.diagEnableProbeHint}
						</div>
					)}
					<div className="bf-diag-exprs">
						<strong>{t.diagCompiledExprs}</strong>{" "}
						{diagnostics.compiledExpressions.length === 0 ? (
							<em>{t.diagNoneActive}</em>
						) : (
							<ul>
								{diagnostics.compiledExpressions.map((expr, i) => (
									<li key={i}>
										<code>{expr}</code>
									</li>
								))}
							</ul>
						)}
					</div>
				</div>
			)}
			</div>

			{/* Native Obsidian Base rendered directly below */}
			<div ref={baseContainerRef} className="bf-base-container" />
		</div>
	);
}
