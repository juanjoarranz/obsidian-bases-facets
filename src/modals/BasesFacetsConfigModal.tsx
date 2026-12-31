import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import { App, BasesConfigFile, Modal, TFile, parseYaml, stringifyYaml } from "obsidian";
import {
	BasesFacetsSettings,
	BlockConfig,
	FilterDefinition,
	FilterType,
	LayoutMode,
	MatchMode,
	PersistedBlockState,
	PresetDefinition,
	TextOperator,
} from "../types";
import {
	BlockDraftInput,
	blockConfigToDraft,
	buildBlockYamlObject,
} from "../parser/blockSerializer";
import { parseMaxVisiblePresets } from "../parser/blockParser";
import {
	DiscoveredProperty,
	discoverAvailableProperties,
} from "../data/propertyDiscovery";
import { getMessages } from "../i18n";
import { InfoTooltip } from "../ui/InfoTooltip";

const FALLBACK_FILTER_TYPES: Exclude<FilterType, "auto">[] = [
	"select",
	"multiselect",
	"text",
	"boolean",
	"range",
	"date-range",
	"datetime-range",
];

export interface BasesFacetsConfigModalOptions {
	mode: "insert" | "edit";
	settings: BasesFacetsSettings;
	initialConfig?: BlockConfig;
	existingPresets?: PresetDefinition[];
	existingState?: PersistedBlockState | null;
	onSubmit: (innerYaml: string) => void;
}

interface LoadedBaseInfo {
	file: TFile;
	config: BasesConfigFile;
	viewNames: string[];
}

function ConfigModalBody({
	app,
	options,
	onClose,
}: {
	app: App;
	options: BasesFacetsConfigModalOptions;
	onClose: () => void;
}) {
	const t = getMessages();
	const { mode, settings, initialConfig, existingPresets, existingState, onSubmit } =
		options;

	const baseFiles = useMemo(() => {
		return app.vault
			.getFiles()
			.filter((f) => f.extension.toLowerCase() === "base")
			.sort((a, b) => a.path.localeCompare(b.path));
	}, [app]);

	const [draft, setDraft] = useState<BlockDraftInput>(() => {
		if (initialConfig) {
			return blockConfigToDraft(initialConfig, settings);
		}
		return {
			basePath: baseFiles[0]?.path ?? "",
			view: undefined,
			layout: settings.defaultLayout,
			rememberState: settings.defaultRememberState,
			autoFilters: false,
			faceted: settings.defaultFaceted,
			showCounts: settings.defaultShowCounts,
			showReset: true,
			showViewSwitcher: true,
			showOpenBase: true,
			showConfigure: true,
			showBaseToolbar: true,
			showSearch: false,
			stickyHeader: false,
			maxHeight: undefined,
			filters: [],
		};
	});

	const [loadedBase, setLoadedBase] = useState<LoadedBaseInfo | null>(null);
	const [discovered, setDiscovered] = useState<DiscoveredProperty[]>([]);
	const [fieldSearch, setFieldSearch] = useState("");
	const [maxVisiblePresetsInput, setMaxVisiblePresetsInput] = useState<string>(
		() => {
			if (initialConfig?.maxVisiblePresets === undefined) return "";
			if (initialConfig.maxVisiblePresets === null) return "all";
			return String(initialConfig.maxVisiblePresets);
		}
	);
	const defaultPresetsLabel =
		settings.defaultMaxVisiblePresets === null ||
		settings.defaultMaxVisiblePresets === undefined
			? t.cfgMaxVisiblePresetsUnlimited
			: String(settings.defaultMaxVisiblePresets);
	const [expandedAdvProp, setExpandedAdvProp] = useState<string | null>(null);
	const [showYamlPreview, setShowYamlPreview] = useState(false);
	const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
	const [dropTarget, setDropTarget] = useState<{
		index: number;
		position: "before" | "after";
	} | null>(null);
	const [armedDragIdx, setArmedDragIdx] = useState<number | null>(null);
	// Populate Selected filters from the loaded base's active view columns on initial insert
	// and whenever the user switches to a different Base file in the dropdown.
	const shouldPopulateFiltersRef = useRef<boolean>(mode === "insert");
	const hasChangedBaseRef = useRef<boolean>(false);

	// Load selected .base file whenever `draft.basePath` changes
	useEffect(() => {
		let cancelled = false;
		if (!draft.basePath) {
			setLoadedBase(null);
			setDiscovered([]);
			return;
		}

		const target =
			baseFiles.find((f) => f.path === draft.basePath) ??
			app.vault.getAbstractFileByPath(draft.basePath) ??
			app.metadataCache.getFirstLinkpathDest(
				draft.basePath,
				app.workspace.getActiveFile()?.path ?? ""
			) ??
			baseFiles.find(
				(f) =>
					f.name.toLowerCase() === draft.basePath.toLowerCase() ||
					f.basename.toLowerCase() === draft.basePath.toLowerCase()
			);

		if (!(target instanceof TFile)) {
			setLoadedBase(null);
			setDiscovered([]);
			return;
		}

		void app.vault.cachedRead(target).then((raw) => {
			if (cancelled) return;
			try {
				const parsed = parseYaml(raw) as BasesConfigFile;
				if (!parsed || typeof parsed !== "object") {
					setLoadedBase(null);
					return;
				}
				const viewNames = (parsed.views ?? [])
					.map((v) => v.name)
					.filter((n): n is string => Boolean(n));

				setLoadedBase({ file: target, config: parsed, viewNames });

				setDraft((prev) => {
					const existingSet = new Set(viewNames);
					const cleanedViews =
						prev.views && prev.views.length > 0
							? prev.views.filter((v) => existingSet.has(v))
							: undefined;
					const effectiveViews =
						cleanedViews && cleanedViews.length > 0 ? cleanedViews : viewNames;
					const validView =
						prev.view && effectiveViews.includes(prev.view)
							? prev.view
							: effectiveViews[0];
					const nextViews =
						cleanedViews &&
						cleanedViews.length > 0 &&
						cleanedViews.length < viewNames.length
							? cleanedViews
							: undefined;
					if (
						validView === prev.view &&
						JSON.stringify(nextViews) === JSON.stringify(prev.views)
					) {
						return prev;
					}
					return { ...prev, view: validView, views: nextViews };
				});
			} catch {
				setLoadedBase(null);
			}
		});

		return () => {
			cancelled = true;
		};
	}, [app, baseFiles, draft.basePath]);

	// Re-discover available properties whenever base or selected view changes
	useEffect(() => {
		if (!loadedBase) {
			setDiscovered([]);
			return;
		}
		const effectiveView =
			draft.view && loadedBase.viewNames.includes(draft.view)
				? draft.view
				: loadedBase.viewNames[0];
		const props = discoverAvailableProperties(
			app,
			loadedBase.config,
			effectiveView,
			hasChangedBaseRef.current
				? undefined
				: initialConfig?.filters.map((f) => f.property)
		);
		setDiscovered(props);

		// Populate Selected filters with the active view's columns on initial insert
		// or right after switching Base file in the dropdown.
		if (shouldPopulateFiltersRef.current) {
			shouldPopulateFiltersRef.current = false;
			setDraft((prev) => {
				if (prev.autoFilters) return prev;
				const viewCols = props
					.filter((p) => p.inActiveView)
					.map<FilterDefinition>((p) => ({
						property: p.property,
						label: p.label,
						type: p.suggestedType,
						...(p.suggestedDelimiter ? { delimiter: p.suggestedDelimiter } : {}),
						...(p.suggestedType === "boolean" ? { treatNullAsFalse: true } : {}),
						...(p.suggestedType === "tags"
							? { multi: true, hierarchical: true }
							: {}),
					}));
				return { ...prev, filters: viewCols };
			});
		}
	}, [app, loadedBase, draft.view, initialConfig]);

	const selectedViews = useMemo(() => {
		const all = loadedBase?.viewNames ?? [];
		if (!draft.views || draft.views.length === 0) return all;
		const allowed = new Set(draft.views);
		const filtered = all.filter((v) => allowed.has(v));
		return filtered.length > 0 ? filtered : all;
	}, [loadedBase, draft.views]);

	const toggleVisibleView = (viewName: string) => {
		const all = loadedBase?.viewNames ?? [];
		if (all.length <= 1) return;
		const currentSet = new Set(selectedViews);
		if (currentSet.has(viewName)) {
			// Enforce at least one selected view
			if (currentSet.size <= 1) return;
			currentSet.delete(viewName);
		} else {
			currentSet.add(viewName);
		}
		const nextSelected = all.filter((v) => currentSet.has(v));
		const nextViews =
			nextSelected.length === all.length ? undefined : nextSelected;
		setDraft((prev) => ({
			...prev,
			views: nextViews,
			view:
				prev.view && currentSet.has(prev.view)
					? prev.view
					: nextSelected[0],
		}));
	};

	const selectedPropSet = useMemo(
		() => new Set(draft.filters.map((f) => f.property)),
		[draft.filters]
	);

	const discoveredByProp = useMemo(
		() => new Map(discovered.map((d) => [d.property, d])),
		[discovered]
	);

	const filteredDiscovered = useMemo(() => {
		const q = fieldSearch.trim().toLowerCase();
		if (!q) return discovered;
		return discovered.filter(
			(d) =>
				d.property.toLowerCase().includes(q) ||
				d.label.toLowerCase().includes(q)
		);
	}, [discovered, fieldSearch]);

	const toggleField = (item: DiscoveredProperty) => {
		setDraft((prev) => {
			const exists = prev.filters.some((f) => f.property === item.property);
			if (exists) {
				return {
					...prev,
					filters: prev.filters.filter((f) => f.property !== item.property),
				};
			}
			const nextDef: FilterDefinition = {
				property: item.property,
				label: item.label,
				type: item.suggestedType,
				...(item.suggestedDelimiter
					? { delimiter: item.suggestedDelimiter }
					: {}),
				...(item.suggestedType === "boolean" ? { treatNullAsFalse: true } : {}),
				...(item.suggestedType === "tags"
					? { multi: true, hierarchical: true }
					: {}),
			};
			return { ...prev, filters: [...prev.filters, nextDef] };
		});
	};

	const handleUseViewColumns = () => {
		const viewCols = discovered
			.filter((p) => p.inActiveView)
			.map<FilterDefinition>((p) => {
				const existing = draft.filters.find((f) => f.property === p.property);
				if (existing) return existing;
				return {
					property: p.property,
					label: p.label,
					type: p.suggestedType,
					...(p.suggestedDelimiter ? { delimiter: p.suggestedDelimiter } : {}),
					...(p.suggestedType === "boolean" ? { treatNullAsFalse: true } : {}),
					...(p.suggestedType === "tags"
						? { multi: true, hierarchical: true }
						: {}),
				};
			});
		setDraft((prev) => ({ ...prev, filters: viewCols }));
	};

	const updateFilterAt = (
		index: number,
		patch: Partial<FilterDefinition>
	) => {
		setDraft((prev) => {
			const next = [...prev.filters];
			next[index] = { ...next[index], ...patch };
			return { ...prev, filters: next };
		});
	};

	const moveFilterTo = (fromIndex: number, toIndex: number) => {
		setDraft((prev) => {
			if (
				fromIndex < 0 ||
				fromIndex >= prev.filters.length ||
				toIndex < 0 ||
				toIndex > prev.filters.length
			) {
				return prev;
			}
			const next = [...prev.filters];
			const [item] = next.splice(fromIndex, 1);
			const adjustedTarget = fromIndex < toIndex ? toIndex - 1 : toIndex;
			if (adjustedTarget === fromIndex) return prev;
			next.splice(adjustedTarget, 0, item);
			return { ...prev, filters: next };
		});
	};

	const moveFilterBy = (index: number, delta: -1 | 1) => {
		const target = index + delta;
		if (target < 0 || target >= draft.filters.length) return;
		moveFilterTo(index, delta > 0 ? target + 1 : target);
	};

	const handleDragStart = (e: React.DragEvent, idx: number) => {
		setDraggedIdx(idx);
		e.dataTransfer.effectAllowed = "move";
		e.dataTransfer.setData("text/plain", String(idx));
	};

	const handleDragOverCard = (e: React.DragEvent, idx: number) => {
		if (draggedIdx === null) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = "move";
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const position: "before" | "after" =
			e.clientY < rect.top + rect.height / 2 ? "before" : "after";
		setDropTarget((prev) =>
			prev && prev.index === idx && prev.position === position
				? prev
				: { index: idx, position }
		);
	};

	const handleDropOnCard = (e: React.DragEvent, idx: number) => {
		e.preventDefault();
		if (draggedIdx === null) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const position: "before" | "after" =
			e.clientY < rect.top + rect.height / 2 ? "before" : "after";
		const insertAt = position === "before" ? idx : idx + 1;
		moveFilterTo(draggedIdx, insertAt);
		setDraggedIdx(null);
		setDropTarget(null);
		setArmedDragIdx(null);
	};

	const handleDragEnd = () => {
		setDraggedIdx(null);
		setDropTarget(null);
		setArmedDragIdx(null);
	};

	const removeFilter = (index: number) => {
		setDraft((prev) => ({
			...prev,
			filters: prev.filters.filter((_, i) => i !== index),
		}));
	};

	const previewYaml = useMemo(() => {
		if (!draft.basePath) return "";
		const obj = buildBlockYamlObject(draft, settings, {
			baseConfig: loadedBase?.config,
			presets: existingPresets,
			state: existingState,
		});
		return stringifyYaml(obj).trim();
	}, [draft, settings, loadedBase, existingPresets, existingState]);

	const handleSubmit = () => {
		if (!draft.basePath || !previewYaml) return;
		onSubmit(previewYaml);
		onClose();
	};

	return (
		<div className="bf-cfg">
			<div className="bf-cfg-header">
				<h2>{mode === "insert" ? t.cfgTitleInsert : t.cfgTitleEdit}</h2>
			</div>

			{baseFiles.length === 0 ? (
				<div className="bf-error">{t.cfgNoBaseFiles}</div>
			) : (
				<>
					{/* Row 1: Source Base, View, Layout, Persist */}
					<div className="bf-cfg-top-grid">
						<label className="bf-cfg-field bf-cfg-field-wide">
							<span>{t.cfgBaseLabel}</span>
							<select
								value={loadedBase?.file.path ?? draft.basePath}
								onChange={(e) => {
									const nextPath = e.target.value;
									if (nextPath === draft.basePath) return;
									shouldPopulateFiltersRef.current = true;
									hasChangedBaseRef.current = true;
									setLoadedBase(null);
									setDiscovered([]);
									setFieldSearch("");
									setExpandedAdvProp(null);
									setDraft((prev) => ({
										...prev,
										basePath: nextPath,
										view: undefined,
										views: undefined,
										filters: [],
									}));
								}}
							>
								{baseFiles.map((f) => (
									<option key={f.path} value={f.path}>
										{f.path}
									</option>
								))}
							</select>
						</label>

						<label className="bf-cfg-field">
							<span>{t.cfgViewLabel}</span>
							<select
								value={draft.view ?? ""}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										view: e.target.value || undefined,
									}))
								}
							>
								{selectedViews.map((vn) => (
									<option key={vn} value={vn}>
										{vn}
									</option>
								))}
							</select>
						</label>

						<label className="bf-cfg-field">
							<span>{t.cfgLayoutLabel}</span>
							<select
								value={draft.layout}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										layout: e.target.value as LayoutMode,
									}))
								}
							>
								<option value="pills">pills</option>
								<option value="inputs">inputs</option>
							</select>
						</label>
					</div>

					{/* Optional visible views selector (when .base defines 2+ views) */}
					{loadedBase && loadedBase.viewNames.length > 1 && (
						<div className="bf-cfg-views-row">
							<span className="bf-cfg-views-label">{t.cfgViewsLabel}</span>
							<div className="bf-cfg-views-list">
								{loadedBase.viewNames.map((vn) => {
									const isChecked = selectedViews.includes(vn);
									const isLastSelected = isChecked && selectedViews.length <= 1;
									return (
										<label
											key={vn}
											className={`bf-cfg-view-chip ${isChecked ? "is-checked" : ""} ${isLastSelected ? "is-locked" : ""}`}
											title={isLastSelected ? t.cfgViewsMinOneTooltip : undefined}
										>
											<input
												type="checkbox"
												checked={isChecked}
												disabled={isLastSelected}
												onChange={() => toggleVisibleView(vn)}
											/>
											<span>{vn}</span>
										</label>
									);
								})}
							</div>
						</div>
					)}

					{/* Row 2: Toggles */}
					<div className="bf-cfg-toggles">
						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.rememberState}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										rememberState: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgRememberState}</span>
							<InfoTooltip
								id="bf-remember-tooltip"
								text={t.cfgRememberStateTooltip(
									settings.persistenceStorage === "block"
										? "Block YAML"
										: "Workspace"
								)}
							/>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.autoFilters}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										autoFilters: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgAutoFilters}</span>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.faceted}
								onChange={(e) =>
									setDraft((prev) => ({ ...prev, faceted: e.target.checked }))
								}
							/>
							<span>{t.cfgFaceted}</span>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.showCounts}
								onChange={(e) =>
									setDraft((prev) => ({ ...prev, showCounts: e.target.checked }))
								}
							/>
							<span>{t.cfgShowCounts}</span>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.showViewSwitcher}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										showViewSwitcher: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgShowViewSwitcher}</span>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.showOpenBase}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										showOpenBase: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgShowOpenBase}</span>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.showReset}
								onChange={(e) =>
									setDraft((prev) => ({ ...prev, showReset: e.target.checked }))
								}
							/>
							<span>{t.cfgShowReset}</span>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.showBaseToolbar}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										showBaseToolbar: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgShowBaseToolbar}</span>
							<InfoTooltip
								id="bf-toolbar-tooltip"
								text={t.cfgShowBaseToolbarTooltip}
							/>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.showSearch}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										showSearch: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgShowSearch}</span>
							<InfoTooltip
								id="bf-search-tooltip"
								text={t.cfgShowSearchTooltip}
							/>
						</label>

						<label className="bf-cfg-check">
							<input
								type="checkbox"
								checked={draft.stickyHeader}
								onChange={(e) =>
									setDraft((prev) => ({
										...prev,
										stickyHeader: e.target.checked,
									}))
								}
							/>
							<span>{t.cfgStickyHeader}</span>
							<InfoTooltip
								id="bf-sticky-tooltip"
								text={t.cfgStickyHeaderTooltip}
							/>
						</label>

						{draft.stickyHeader && (
							<label className="bf-cfg-inline-input">
								<span>{t.cfgMaxHeight}</span>
								<input
									type="text"
									value={draft.maxHeight ?? ""}
									placeholder="84vh"
									onChange={(e) =>
										setDraft((prev) => ({
											...prev,
											maxHeight: e.target.value.trim() || undefined,
										}))
									}
								/>
							</label>
						)}

						<label className="bf-cfg-inline-input">
							<span>{t.cfgMaxVisiblePresets}</span>
							<input
								type="text"
								value={maxVisiblePresetsInput}
								placeholder={defaultPresetsLabel}
								onChange={(e) => {
									const val = e.target.value;
									setMaxVisiblePresetsInput(val);
									setDraft((prev) => ({
										...prev,
										maxVisiblePresets: parseMaxVisiblePresets(val),
									}));
								}}
							/>
							<InfoTooltip
								id="bf-max-presets-tooltip"
								text={t.cfgMaxVisiblePresetsTooltip(defaultPresetsLabel)}
							/>
						</label>
					</div>

					{/* Section 3: Visual Field Picker + Ordered Filter Builder */}
					{draft.autoFilters ? (
						<div className="bf-cfg-auto-hint">{t.cfgAutoFiltersHint}</div>
					) : (
						<div className="bf-cfg-columns">
							{/* Left: Available properties */}
							<div className="bf-cfg-panel">
								<div className="bf-cfg-panel-head">
									<strong>{t.cfgAvailableFields}</strong>
									<div className="bf-cfg-panel-actions">
										<button type="button" onClick={handleUseViewColumns}>
											{t.cfgUseViewCols}
										</button>
										<button
											type="button"
											onClick={() =>
												setDraft((prev) => ({ ...prev, filters: [] }))
											}
										>
											{t.cfgClearSelection}
										</button>
									</div>
								</div>

								<input
									type="text"
									className="bf-cfg-search"
									placeholder={t.cfgSearchFields}
									value={fieldSearch}
									onChange={(e) => setFieldSearch(e.target.value)}
								/>

								<div className="bf-cfg-field-list">
									{filteredDiscovered.map((item) => {
										const checked = selectedPropSet.has(item.property);
										return (
											<label
												key={item.property}
												className={`bf-cfg-field-row ${checked ? "is-checked" : ""}`}
											>
												<input
													type="checkbox"
													checked={checked}
													onChange={() => toggleField(item)}
												/>
												<span className="bf-cfg-field-name">
													{item.label}
													<small>{item.property}</small>
												</span>
												<span className={`bf-origin-badge bf-origin-${item.origin}`}>
													{item.origin === "formula"
														? "ƒ"
														: item.inActiveView
															? "view"
															: item.origin}
												</span>
											</label>
										);
									})}
								</div>
							</div>

							{/* Right: Selected filters with reorder & inline config */}
							<div className="bf-cfg-panel">
								<div className="bf-cfg-panel-head">
									<strong>{t.cfgSelectedFilters(draft.filters.length)}</strong>
								</div>

								{draft.filters.length === 0 ? (
									<div className="bf-cfg-empty">{t.cfgNoFiltersSelected}</div>
								) : (
									<div className="bf-cfg-selected-list">
										{draft.filters.map((f, idx) => {
											const advOpen = expandedAdvProp === f.property;
											const isDiscrete =
												f.type === "select" ||
												f.type === "multiselect" ||
												f.type === "tags" ||
												f.type === "auto";
											const isDragging = draggedIdx === idx;
											const isDropBefore =
												dropTarget?.index === idx &&
												dropTarget.position === "before" &&
												draggedIdx !== idx;
											const isDropAfter =
												dropTarget?.index === idx &&
												dropTarget.position === "after" &&
												draggedIdx !== idx;
											return (
												<div
													key={f.property}
													className={`bf-cfg-sel-card ${isDragging ? "is-dragging" : ""} ${isDropBefore ? "bf-drop-before" : ""} ${isDropAfter ? "bf-drop-after" : ""}`}
													draggable={armedDragIdx === idx}
													onDragStart={(e) => handleDragStart(e, idx)}
													onDragOver={(e) => handleDragOverCard(e, idx)}
													onDrop={(e) => handleDropOnCard(e, idx)}
													onDragEnd={handleDragEnd}
												>
													<div className="bf-cfg-sel-main">
														<span
															className="bf-drag-handle"
															role="button"
															tabIndex={0}
															title="Drag to reorder (or ↑/↓ keys)"
															aria-label={`Reorder ${f.label}`}
															onMouseDown={() => setArmedDragIdx(idx)}
															onMouseUp={() => setArmedDragIdx(null)}
															onKeyDown={(e) => {
																if (e.key === "ArrowUp") {
																	e.preventDefault();
																	moveFilterBy(idx, -1);
																} else if (e.key === "ArrowDown") {
																	e.preventDefault();
																	moveFilterBy(idx, 1);
																}
															}}
														>
															<svg
																width="14"
																height="14"
																viewBox="0 0 16 16"
																fill="currentColor"
																aria-hidden="true"
															>
																<circle cx="5.5" cy="3.5" r="1.3" />
																<circle cx="10.5" cy="3.5" r="1.3" />
																<circle cx="5.5" cy="8" r="1.3" />
																<circle cx="10.5" cy="8" r="1.3" />
																<circle cx="5.5" cy="12.5" r="1.3" />
																<circle cx="10.5" cy="12.5" r="1.3" />
															</svg>
														</span>

														<div className="bf-cfg-sel-inputs">
															<input
																type="text"
																className="bf-cfg-label-input"
																value={f.label}
																placeholder={t.cfgLabelPlaceholder}
																onChange={(e) =>
																	updateFilterAt(idx, { label: e.target.value })
																}
															/>
															<code className="bf-cfg-prop-tag">{f.property}</code>
														</div>

														{(() => {
															const meta = discoveredByProp.get(f.property);
															const allowed = meta?.allowedTypes ?? FALLBACK_FILTER_TYPES;
															const isSingleType = allowed.length === 1;

															if (isSingleType) {
																const fixedType = allowed[0];
																return (
																	<span
																		className="bf-cfg-type-fixed"
																		title={`Fixed type for ${f.property}`}
																	>
																		{fixedType}
																	</span>
																);
															}

															const optionsList: FilterType[] =
																f.type === "auto"
																	? ["auto", ...allowed]
																	: allowed.includes(f.type)
																		? [...allowed, "auto"]
																		: [f.type, ...allowed, "auto"];

															return (
																<select
																	className="bf-cfg-type-select"
																	value={f.type}
																	onChange={(e) =>
																		updateFilterAt(idx, {
																			type: e.target.value as FilterType,
																		})
																	}
																>
																	{optionsList.map((ft) => (
																		<option key={ft} value={ft}>
																			{ft}
																		</option>
																	))}
																</select>
															);
														})()}

														<button
															type="button"
															className={`bf-cfg-icon-btn ${advOpen ? "is-active" : ""}`}
															onClick={() =>
																setExpandedAdvProp(advOpen ? null : f.property)
															}
															title="Advanced options"
														>
															⋯
														</button>

														<button
															type="button"
															className="bf-cfg-icon-btn is-danger"
															onClick={() => removeFilter(idx)}
															title="Remove"
														>
															✕
														</button>
													</div>

													{advOpen && (
														<div className="bf-cfg-sel-adv">
															{(f.type === "multiselect" || f.type === "tags") &&
																(Boolean(f.delimiter) ||
																	f.type === "tags" ||
																	(discoveredByProp.get(f.property)?.supportsAll ??
																		false)) && (
																<label className="bf-cfg-adv-row">
																	<span>{t.cfgAdvMatch}</span>
																	<select
																		value={f.match ?? "any"}
																		onChange={(e) =>
																			updateFilterAt(idx, {
																				match: e.target.value as MatchMode,
																			})
																		}
																	>
																		<option value="any">ANY (OR)</option>
																		<option value="all">ALL (AND)</option>
																	</select>
																</label>
															)}

															{f.type === "text" && (
																<label className="bf-cfg-adv-row">
																	<span>{t.operatorLabel}</span>
																	<select
																		value={f.operator ?? "contains"}
																		onChange={(e) =>
																			updateFilterAt(idx, {
																				operator: e.target.value as TextOperator,
																			})
																		}
																	>
																		<option value="contains">{t.opContains}</option>
																		<option value="startsWith">{t.opStartsWith}</option>
																		<option value="endsWith">{t.opEndsWith}</option>
																		<option value="equals">{t.opEquals}</option>
																	</select>
																</label>
															)}

															{isDiscrete && (
																<label className="bf-cfg-adv-row">
																	<span>{t.cfgAdvDelimiter}</span>
																	<input
																		type="text"
																		value={f.delimiter ?? ""}
																		placeholder='e.g. ", "'
																		onChange={(e) =>
																			updateFilterAt(idx, {
																				delimiter: e.target.value || undefined,
																			})
																		}
																	/>
																</label>
															)}

															{f.type === "tags" && (
																<label className="bf-cfg-check">
																	<input
																		type="checkbox"
																		checked={f.hierarchical !== false}
																		onChange={(e) =>
																			updateFilterAt(idx, {
																				hierarchical: e.target.checked,
																			})
																		}
																	/>
																	<span>{t.cfgAdvHierarchical}</span>
																</label>
															)}

															{f.type === "boolean" && (
																<label className="bf-cfg-check">
																	<input
																		type="checkbox"
																		checked={Boolean(f.treatNullAsFalse)}
																		onChange={(e) =>
																			updateFilterAt(idx, {
																				treatNullAsFalse: e.target.checked,
																			})
																		}
																	/>
																	<span>{t.cfgAdvTreatNullAsFalse}</span>
																</label>
															)}

															{isDiscrete && (
																<>
																	<label className="bf-cfg-check">
																		<input
																			type="checkbox"
																			checked={Boolean(f.includeEmpty)}
																			onChange={(e) =>
																				updateFilterAt(idx, {
																					includeEmpty: e.target.checked,
																				})
																			}
																		/>
																		<span>{t.cfgAdvIncludeEmpty}</span>
																	</label>

																	<label className="bf-cfg-adv-row bf-cfg-adv-full">
																		<span>{t.cfgAdvOptions}</span>
																		<input
																			type="text"
																			value={(f.options ?? []).join(", ")}
																			placeholder={t.cfgAdvOptionsPlaceholder}
																			onChange={(e) => {
																				const vals = e.target.value
																					.split(",")
																					.map((s) => s.trim())
																					.filter(Boolean);
																				updateFilterAt(idx, {
																					options: vals.length > 0 ? vals : undefined,
																				});
																			}}
																		/>
																	</label>
																</>
															)}
														</div>
													)}
												</div>
											);
										})}
									</div>
								)}
							</div>
						</div>
					)}

					{/* Collapsible YAML Preview */}
					<div className="bf-cfg-preview-wrap">
						<button
							type="button"
							className="bf-cfg-preview-toggle"
							onClick={() => setShowYamlPreview((p) => !p)}
						>
							{showYamlPreview ? "▾" : "▸"} {t.cfgPreviewYaml}
						</button>
						{showYamlPreview && (
							<pre className="bf-cfg-yaml-pre">
								<code>{`\`\`\`bases-facets\n${previewYaml}\n\`\`\``}</code>
							</pre>
						)}
					</div>

					{/* Footer */}
					<div className="bf-cfg-footer">
						<button type="button" onClick={onClose}>
							{t.cfgCancel}
						</button>
						<button
							type="button"
							className="mod-cta"
							disabled={!draft.basePath}
							onClick={handleSubmit}
						>
							{mode === "insert" ? t.cfgInsertBtn : t.cfgApplyBtn}
						</button>
					</div>
				</>
			)}
		</div>
	);
}

export class BasesFacetsConfigModal extends Modal {
	private reactRoot: Root | null = null;

	constructor(
		app: App,
		private options: BasesFacetsConfigModalOptions
	) {
		super(app);
	}

	override onOpen(): void {
		this.modalEl.addClass("bf-config-modal");
		this.contentEl.empty();
		this.reactRoot = createRoot(this.contentEl);
		this.reactRoot.render(
			<ConfigModalBody
				app={this.app}
				options={this.options}
				onClose={() => this.close()}
			/>
		);
	}

	override onClose(): void {
		if (this.reactRoot) {
			this.reactRoot.unmount();
			this.reactRoot = null;
		}
		this.contentEl.empty();
	}
}
