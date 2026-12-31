import React from "react";
import { createRoot, Root } from "react-dom/client";
import {
	App,
	BasesConfigFile,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	TFile,
	parseYaml,
	stringifyYaml,
} from "obsidian";
import type BasesFacetsPlugin from "../main";
import { mergeColumnSizesIntoBaseConfig } from "../compiler/filterCompiler";
import {
	BlockConfig,
	DataDiscoveryResult,
	FilterDefinition,
	FilterStateMap,
	PersistedBlockState,
	PersistMode,
	PresetDefinition,
} from "../types";
import {
	buildAutoFiltersFromView,
	coerceRawToFilterValue,
	parseBlockConfig,
	serializeFilterStateForPersistence,
} from "../parser/blockParser";
import { serializeFilterDefinition } from "../parser/blockSerializer";
import { DynamicInlineBridge } from "../bridge/dynamicInlineBridge";
import { scanVaultMetadata } from "../data/metadataScanner";
import { resolveFilterType } from "../data/facetEngine";
import { BasesProbeHost } from "../data/basesProbeView";
import {
	isRecentSelfWrite,
	persistFiltersIntoCodeBlock,
	persistPresetsIntoCodeBlock,
	persistStateIntoCodeBlock,
	replaceCodeBlockContent,
} from "../persistence/blockPersistence";
import { BasesFacetsConfigModal } from "../modals/BasesFacetsConfigModal";
import { BasesFacetsApp } from "../ui/BasesFacetsApp";
import { getMessages } from "../i18n";

function resolveBaseFile(
	app: App,
	basePath: string,
	sourcePath: string
): TFile | null {
	const direct = app.vault.getAbstractFileByPath(basePath);
	if (direct instanceof TFile) return direct;

	const withExt = basePath.endsWith(".base") ? basePath : `${basePath}.base`;
	const directExt = app.vault.getAbstractFileByPath(withExt);
	if (directExt instanceof TFile) return directExt;

	const linked = app.metadataCache.getFirstLinkpathDest(basePath, sourcePath);
	if (linked instanceof TFile) return linked;

	return app.metadataCache.getFirstLinkpathDest(withExt, sourcePath);
}

function buildInitialFilterState(
	defs: FilterDefinition[],
	persisted: PersistedBlockState | undefined,
	rows: DataDiscoveryResult["rows"]
): FilterStateMap {
	const state: FilterStateMap = {};
	const persistedMap = persisted?.filters;

	for (const def of defs) {
		const raw =
			persistedMap && def.property in persistedMap
				? persistedMap[def.property]
				: def.default;
		const resolvedDef: FilterDefinition =
			def.type === "auto"
				? { ...def, type: resolveFilterType(def, rows) }
				: def;
		const coerced = coerceRawToFilterValue(resolvedDef, raw);
		if (coerced) {
			state[def.property] = coerced;
		}
	}
	return state;
}

class BasesFacetsRenderChild extends MarkdownRenderChild {
	private reactRoot: Root | null = null;
	private bridge: DynamicInlineBridge;
	private probeHost: BasesProbeHost | null = null;
	private vaultRefreshTimer: number | null = null;
	private unsubscribeSettings: (() => void) | null = null;
	private lastBaseSelfWriteAt = 0;
	private lastWrittenSnapshot: string | null = null;
	private pendingBlockPayload: PersistedBlockState | null | undefined = undefined;
	private pendingBlockSnapshot: string | null = null;
	private hasUnsavedBlockState = false;
	private destroyed = false;

	private baseFile: TFile;
	private baseConfig: BasesConfigFile;
	private viewNames: string[];
	private activeView: string;
	private discovery: DataDiscoveryResult;
	private lastPersistAt?: string;

	constructor(
		containerEl: HTMLElement,
		private plugin: BasesFacetsPlugin,
		private blockConfig: BlockConfig,
		baseFile: TFile,
		baseConfig: BasesConfigFile,
		private sourcePath: string,
		private anchorLine: number
	) {
		super(containerEl);
		this.baseFile = baseFile;
		this.baseConfig = baseConfig;
		this.viewNames = this.resolveVisibleViewNames(baseConfig);
		this.bridge = new DynamicInlineBridge(plugin.app);

		const persisted = this.loadPersistedState();
		this.activeView = this.pickValidView(
			persisted?.view ?? blockConfig.view
		);

		const activeDefs = this.getDiscoveryDefs(this.activeView);
		this.discovery = {
			...scanVaultMetadata(
				plugin.app,
				this.baseConfig,
				this.activeView,
				activeDefs
			),
			forView: this.activeView,
		};
	}

	private resolveVisibleViewNames(baseConfig: BasesConfigFile): string[] {
		const allNames = (baseConfig.views ?? [])
			.map((v) => v.name)
			.filter((n): n is string => Boolean(n));
		const configured = this.blockConfig.views;
		if (!configured || configured.length === 0) return allNames;
		const existingSet = new Set(allNames);
		const filtered = configured.filter((n) => existingSet.has(n));
		return filtered.length > 0 ? filtered : allNames;
	}

	private getPersistMode(): PersistMode {
		const remember =
			this.blockConfig.rememberState ??
			this.plugin.settings.defaultRememberState;
		if (!remember) return "none";
		return this.plugin.settings.persistenceStorage;
	}

	private getWorkspaceKey(): string {
		const idPart =
			this.blockConfig.id ?? `${this.blockConfig.basePath}#${this.blockConfig.view ?? "default"}`;
		return `${this.sourcePath}::${idPart}`;
	}

	private loadPersistedState(): PersistedBlockState | undefined {
		const mode = this.getPersistMode();
		if (mode === "none") return undefined;
		if (mode === "block") return this.blockConfig.persistedState;
		if (mode === "workspace") {
			return this.plugin.settings.workspaceState[this.getWorkspaceKey()];
		}
		return undefined;
	}

	private pickValidView(candidate?: string): string {
		if (candidate && this.viewNames.includes(candidate)) {
			return candidate;
		}
		return this.viewNames[0] ?? "Table";
	}

	private getActiveFilterDefs(viewName: string): FilterDefinition[] {
		if (this.blockConfig.autoFilters || this.blockConfig.filters.length === 0) {
			return buildAutoFiltersFromView(this.baseConfig, viewName);
		}
		return this.blockConfig.filters;
	}

	/**
	 * Definitions passed to MetadataScanner / BasesProbeHost.
	 * When `showSearch` is enabled, also includes all active view columns so global
	 * search counts and faceted options stay 100% in sync with Obsidian Bases.
	 */
	private getDiscoveryDefs(viewName: string): FilterDefinition[] {
		const activeDefs = this.getActiveFilterDefs(viewName);
		if (!this.blockConfig.showSearch) return activeDefs;
		const viewDefs = buildAutoFiltersFromView(this.baseConfig, viewName);
		const seen = new Set(activeDefs.map((d) => d.property));
		const merged = [...activeDefs];
		for (const vd of viewDefs) {
			if (!seen.has(vd.property)) {
				seen.add(vd.property);
				merged.push(vd);
			}
		}
		if (!seen.has("file.name")) {
			merged.push({ property: "file.name", label: "Name", type: "text" });
		}
		return merged;
	}

	override onload(): void {
		const mountEl = this.containerEl.createDiv({ cls: "bf-react-mount" });
		this.reactRoot = createRoot(mountEl);

		const persisted = this.loadPersistedState();
		const initialDefs = this.getActiveFilterDefs(this.activeView);
		const initialFilters = buildInitialFilterState(
			initialDefs,
			persisted,
			this.discovery.rows
		);
		const initialSearch = this.blockConfig.showSearch
			? persisted?.search ?? ""
			: "";
		this.cachedInitialSearch = initialSearch;
		this.lastWrittenSnapshot = JSON.stringify(
			this.buildStatePayload(
				initialDefs,
				initialFilters,
				this.activeView,
				initialSearch
			)
		);

		// Mark pendingProbe before first render if Probe is enabled so formula pills & zero-results banner don't flash
		const willRunProbeOnLoad =
			this.plugin.settings.enableBasesProbe && this.plugin.ensureProbeRegistered();
		if (willRunProbeOnLoad) {
			this.discovery = { ...this.discovery, pendingProbe: true };
		}

		this.renderReact(initialFilters);

		// Re-render live whenever plugin Settings change (e.g. toggling Diagnostics, Probe, layout, counts, storage)
		this.unsubscribeSettings = this.plugin.onSettingsChanged(() => {
			if (this.destroyed) return;
			if (this.plugin.settings.enableBasesProbe && this.plugin.ensureProbeRegistered()) {
				if (!this.probeHost) {
					this.startProbe(this.activeView);
				}
			} else if (!this.plugin.settings.enableBasesProbe && this.probeHost) {
				this.probeHost.destroy();
				this.probeHost = null;
				this.refreshMetadataScan();
				return;
			}
			this.renderReact();
		});

		// Start opt-in BasesView Probe if enabled in Settings
		if (willRunProbeOnLoad) {
			this.startProbe(this.activeView);
		} else if (this.plugin.settings.enableBasesProbe) {
			this.discovery = {
				...this.discovery,
				pendingProbe: false,
				probeStatus: "enabled in Settings, but registerBasesView returned false",
			};
			this.renderReact();
		}

		// Watch referenced .base file for live structural edits
		this.registerEvent(
			this.plugin.app.vault.on("modify", (file) => {
				if (file instanceof TFile && file.path === this.baseFile.path) {
					if (Date.now() - this.lastBaseSelfWriteAt < 1500) {
						return; // Ignore our own columnSize sync writes so we don't flicker
					}
					void this.reloadBaseFile();
				}
			})
		);

		// Watch metadata cache changes for live facet refreshes when using MetadataScanner
		this.registerEvent(
			this.plugin.app.metadataCache.on("resolved", () => {
				if (this.plugin.settings.enableBasesProbe && this.plugin.isProbeRegistered) {
					return; // Probe updates reactively via BasesView.onDataUpdated()
				}
				if (isRecentSelfWrite(this.sourcePath)) {
					return;
				}
				if (this.vaultRefreshTimer) window.clearTimeout(this.vaultRefreshTimer);
				this.vaultRefreshTimer = window.setTimeout(() => {
					if (this.destroyed) return;
					this.refreshMetadataScan();
				}, 600);
			})
		);
	}

	private startProbe(viewName: string): void {
		if (!this.probeHost) {
			this.probeHost = new BasesProbeHost(
				this.plugin.app,
				this.containerEl,
				this
			);
		}
		const defs = this.getDiscoveryDefs(viewName);
		void this.probeHost.start({
			baseConfig: this.baseConfig,
			activeViewName: viewName,
			defs,
			sourcePath: this.sourcePath,
			onStatus: (status) => {
				if (this.destroyed) return;
				this.discovery = { ...this.discovery, probeStatus: status };
				this.renderReact();
			},
			onResult: (rows, durationMs) => {
				if (this.destroyed || viewName !== this.activeView) return;
				this.discovery = {
					engine: "bases-probe",
					rows,
					durationMs,
					forView: viewName,
					pendingProbe: false,
					unsupportedFormulas: [],
					probeStatus: this.discovery.probeStatus ?? `active (${rows.length} rows)`,
				};
				this.renderReact();
			},
			onTimeout: () => {
				if (this.destroyed || viewName !== this.activeView) return;
				if (this.discovery.pendingProbe) {
					this.discovery = { ...this.discovery, pendingProbe: false };
					this.renderReact();
				}
			},
		});
	}

	private refreshMetadataScan(): void {
		const defs = this.getDiscoveryDefs(this.activeView);
		this.discovery = {
			...scanVaultMetadata(
				this.plugin.app,
				this.baseConfig,
				this.activeView,
				defs
			),
			forView: this.activeView,
		};
		this.renderReact();
	}

	private async reloadBaseFile(): Promise<void> {
		try {
			const raw = await this.plugin.app.vault.cachedRead(this.baseFile);
			const parsed = parseYaml(raw) as BasesConfigFile;
			if (!parsed || typeof parsed !== "object") return;

			// Detect if only visual view layout props (e.g. columnSize / rowHeight) changed
			// so sibling blocks on the same note update smoothly without restarting the BasesProbe.
			const stripVisualLayout = (cfg: BasesConfigFile) => ({
				filters: cfg.filters,
				formulas: cfg.formulas,
				properties: cfg.properties,
				views: (cfg.views ?? []).map((v) => ({
					type: v.type,
					name: v.name,
					filters: v.filters,
					order: v.order,
					groupBy: v.groupBy,
				})),
			});
			const dataStructureChanged =
				JSON.stringify(stripVisualLayout(this.baseConfig)) !==
				JSON.stringify(stripVisualLayout(parsed));

			this.baseConfig = parsed;
			this.viewNames = this.resolveVisibleViewNames(parsed);
			this.activeView = this.pickValidView(this.activeView);

			if (!dataStructureChanged) {
				this.renderReact();
				return;
			}

			if (this.plugin.settings.enableBasesProbe && this.plugin.isProbeRegistered) {
				this.startProbe(this.activeView);
			} else {
				this.refreshMetadataScan();
			}
		} catch (err) {
			console.warn("Bases Facets: failed to reload .base file", err);
		}
	}

	private handleViewChanged = (nextView: string) => {
		this.activeView = this.pickValidView(nextView);
		const willRunProbe =
			this.plugin.settings.enableBasesProbe && this.plugin.ensureProbeRegistered();
		// Immediately populate non-formula fields for the new view (~0.3ms), tagging `pendingProbe`
		// when BasesProbe is about to evaluate formulas/complex filters so neither the `[ƒ]` badge
		// nor the zero-results banner flashes during the ~35ms async Probe refresh.
		const defs = this.getDiscoveryDefs(this.activeView);
		this.discovery = {
			...scanVaultMetadata(
				this.plugin.app,
				this.baseConfig,
				this.activeView,
				defs
			),
			forView: this.activeView,
			pendingProbe: willRunProbe,
		};
		this.renderReact();

		if (willRunProbe) {
			this.startProbe(this.activeView);
		}
	};

	private handleOpenBaseFile = () => {
		void this.plugin.app.workspace.getLeaf(false).openFile(this.baseFile);
	};

	private handleColumnSizeChanged = (
		viewName: string,
		changedSizes: Record<string, number>
	) => {
		// 1. Update in-memory baseConfig AND keep bridge's lastRenderedYaml synced
		//    so pushing the fresh baseConfig to React does NOT flicker/re-render the Base,
		//    while guaranteeing future filter clicks & view switches keep the new widths!
		const { nextConfig: memConfig, changed: memChanged } =
			mergeColumnSizesIntoBaseConfig(this.baseConfig, viewName, changedSizes);
		if (memChanged) {
			this.baseConfig = memConfig;
			this.bridge.syncUpdatedBaseConfig(memConfig);
			this.renderReact();
		}

		// 2. Persist ONLY the updated `columnSize` back into the source `.base` file atomically
		void (async () => {
			try {
				await this.plugin.app.vault.process(this.baseFile, (raw) => {
					const parsed = parseYaml(raw) as BasesConfigFile;
					if (!parsed || typeof parsed !== "object") return raw;
					const { nextConfig, changed } = mergeColumnSizesIntoBaseConfig(
						parsed,
						viewName,
						changedSizes
					);
					if (!changed) return raw;
					this.lastBaseSelfWriteAt = Date.now();
					return stringifyYaml(nextConfig);
				});
			} catch (err) {
				console.warn("Bases Facets: failed to sync columnSize to .base file", err);
			}
		})();
	};

	private buildStatePayload(
		defs: FilterDefinition[],
		filters: FilterStateMap,
		viewName: string,
		searchQuery = ""
	): PersistedBlockState | null {
		const serializedFilters = serializeFilterStateForPersistence(defs, filters);
		const defaultView = this.pickValidView(this.blockConfig.view);
		const viewChangedFromConfig = viewName !== defaultView;
		const trimmedSearch = searchQuery.trim();

		return Object.keys(serializedFilters).length > 0 ||
			viewChangedFromConfig ||
			trimmedSearch.length > 0
			? {
					...(viewChangedFromConfig ? { view: viewName } : {}),
					...(trimmedSearch ? { search: trimmedSearch } : {}),
					...(Object.keys(serializedFilters).length > 0
						? { filters: serializedFilters }
						: {}),
				}
			: null;
	}

	private handlePersistState = (
		defs: FilterDefinition[],
		nextFilters: FilterStateMap,
		nextView: string,
		isTyping: boolean,
		immediate = false,
		nextSearch = ""
	) => {
		const mode = this.getPersistMode();
		if (mode === "none") return;

		const payload = this.buildStatePayload(defs, nextFilters, nextView, nextSearch);
		const snapshot = JSON.stringify(payload);
		if (snapshot === this.lastWrittenSnapshot) {
			if (this.hasUnsavedBlockState) {
				this.hasUnsavedBlockState = false;
				this.pendingBlockPayload = undefined;
				this.pendingBlockSnapshot = null;
				this.renderReact();
			}
			return;
		}

		if (mode === "workspace") {
			const key = this.getWorkspaceKey();
			if (payload) {
				this.plugin.settings.workspaceState[key] = payload;
			} else {
				delete this.plugin.settings.workspaceState[key];
			}
			this.lastWrittenSnapshot = snapshot;
			this.lastPersistAt = new Date().toLocaleTimeString();
			void this.plugin.saveSettings();
			return;
		}

		// mode === "block":
		if (!this.sourcePath || this.anchorLine < 0) return;

		// Explicit 1-click preset apply/toggle: flush immediately into `state:` so `Save state` never lingers
		if (immediate) {
			this.hasUnsavedBlockState = false;
			this.pendingBlockPayload = undefined;
			this.pendingBlockSnapshot = null;
			this.lastWrittenSnapshot = snapshot;
			this.renderReact();
			void persistStateIntoCodeBlock(
				this.plugin.app,
				this.sourcePath,
				this.anchorLine,
				payload,
				"bases-facets"
			).then((ok) => {
				if (ok && !this.destroyed) {
					this.lastPersistAt = new Date().toLocaleTimeString();
					this.renderReact();
				}
			});
			return;
		}

		// Manual filter changes: defer writing into the markdown file until explicit Save state or onunload()
		// so Obsidian does NOT destroy & remount the code block mid-interaction!
		this.pendingBlockPayload = payload;
		this.pendingBlockSnapshot = snapshot;
		if (!this.hasUnsavedBlockState) {
			this.hasUnsavedBlockState = true;
			this.renderReact();
		}
	};

	private handleSavePresets = (
		nextPresets: PresetDefinition[],
		defs: FilterDefinition[],
		currentFilters: FilterStateMap,
		currentView: string,
		currentSearch = ""
	) => {
		if (!this.sourcePath || this.anchorLine < 0) return;

		this.blockConfig = { ...this.blockConfig, presets: nextPresets };

		// If this block uses `persist: block`, flush `state:` atomically in the same write
		// so Obsidian's code-block reload preserves the active filters & highlights the new preset.
		const shouldFlushState = this.getPersistMode() === "block";
		const statePayload = shouldFlushState
			? this.buildStatePayload(defs, currentFilters, currentView, currentSearch)
			: null;

		if (shouldFlushState) {
			this.hasUnsavedBlockState = false;
			this.pendingBlockPayload = undefined;
			this.pendingBlockSnapshot = null;
			this.lastWrittenSnapshot = JSON.stringify(statePayload);
			this.renderReact();
		}

		void persistPresetsIntoCodeBlock(
			this.plugin.app,
			this.sourcePath,
			this.anchorLine,
			nextPresets,
			{ shouldFlush: shouldFlushState, state: statePayload },
			"bases-facets"
		).then((ok) => {
			if (ok && shouldFlushState && !this.destroyed) {
				this.lastPersistAt = new Date().toLocaleTimeString();
				this.renderReact();
			}
		});
	};

	private handleReorderFilters = (
		nextFilters: FilterDefinition[],
		currentFilters: FilterStateMap,
		currentView: string,
		currentSearch = ""
	) => {
		if (!this.sourcePath || this.anchorLine < 0) return;

		const wasAuto = Boolean(this.blockConfig.autoFilters);
		this.blockConfig = {
			...this.blockConfig,
			autoFilters: false,
			filters: nextFilters,
		};

		const serializedFilters = nextFilters.map((f) =>
			serializeFilterDefinition(f, this.baseConfig)
		);

		const shouldFlushState = this.getPersistMode() === "block";
		const statePayload = shouldFlushState
			? this.buildStatePayload(
					nextFilters,
					currentFilters,
					currentView,
					currentSearch
				)
			: null;

		if (shouldFlushState) {
			this.hasUnsavedBlockState = false;
			this.pendingBlockPayload = undefined;
			this.pendingBlockSnapshot = null;
			this.lastWrittenSnapshot = JSON.stringify(statePayload);
			this.renderReact();
		}

		void persistFiltersIntoCodeBlock(
			this.plugin.app,
			this.sourcePath,
			this.anchorLine,
			serializedFilters,
			{
				stripAutoFilters: wasAuto,
				stateToAlsoFlush: { shouldFlush: shouldFlushState, state: statePayload },
			},
			"bases-facets"
		).then((ok) => {
			if (ok && shouldFlushState && !this.destroyed) {
				this.lastPersistAt = new Date().toLocaleTimeString();
				this.renderReact();
			}
		});
	};

	private handleConfigureBlock = (
		defs: FilterDefinition[],
		currentFilters: FilterStateMap,
		currentView: string,
		currentSearch = ""
	) => {
		if (!this.sourcePath || this.anchorLine < 0) return;

		const currentState =
			this.getPersistMode() === "block"
				? this.buildStatePayload(defs, currentFilters, currentView, currentSearch)
				: null;

		const modal = new BasesFacetsConfigModal(this.plugin.app, {
			mode: "edit",
			settings: this.plugin.settings,
			initialConfig: this.blockConfig,
			existingPresets: this.blockConfig.presets,
			existingState: currentState,
			onSubmit: (newInnerYaml) => {
				this.hasUnsavedBlockState = false;
				this.pendingBlockPayload = undefined;
				this.pendingBlockSnapshot = null;
				void replaceCodeBlockContent(
					this.plugin.app,
					this.sourcePath,
					this.anchorLine,
					newInnerYaml,
					"bases-facets"
				);
			},
		});
		modal.open();
	};

	private handleFlushBlockState = () => {
		if (!this.hasUnsavedBlockState) return;
		if (!this.sourcePath || this.anchorLine < 0) return;
		const payload = this.pendingBlockPayload ?? null;
		const snapshot = this.pendingBlockSnapshot;
		this.hasUnsavedBlockState = false;
		this.pendingBlockPayload = undefined;
		this.pendingBlockSnapshot = null;
		if (snapshot !== null) {
			this.lastWrittenSnapshot = snapshot;
		}
		this.renderReact();
		void persistStateIntoCodeBlock(
			this.plugin.app,
			this.sourcePath,
			this.anchorLine,
			payload,
			"bases-facets"
		).then((ok) => {
			if (ok && !this.destroyed) {
				this.lastPersistAt = new Date().toLocaleTimeString();
				this.renderReact();
			}
		});
	};

	private cachedInitialFilters: FilterStateMap = {};
	private cachedInitialSearch = "";

	private renderReact(initialFiltersOverride?: FilterStateMap): void {
		if (!this.reactRoot || this.destroyed) return;
		if (initialFiltersOverride) {
			this.cachedInitialFilters = initialFiltersOverride;
		}

		const blockUid = `${this.sourcePath}::${this.anchorLine}::${this.blockConfig.basePath}`;

		// Look up Obsidian's declared property types (.obsidian/types.json) for multi/single cardinality checks
		const declaredPropertyTypes: Record<string, string> = {};
		const typeManager = (
			this.plugin.app as unknown as {
				metadataTypeManager?: { getAssignedType?: (prop: string) => unknown };
			}
		).metadataTypeManager;
		if (typeof typeManager?.getAssignedType === "function") {
			for (const def of this.getActiveFilterDefs(this.activeView)) {
				const prop = def.property;
				if (!prop.includes(".")) {
					const assigned = typeManager.getAssignedType(prop);
					if (typeof assigned === "string" && assigned) {
						declaredPropertyTypes[prop] = assigned;
					}
				}
			}
		}

		this.reactRoot.render(
			<BasesFacetsApp
				blockUid={blockUid}
				blockConfig={this.blockConfig}
				baseConfig={this.baseConfig}
				viewNames={this.viewNames}
				sourcePath={this.sourcePath}
				settings={{ ...this.plugin.settings }}
				discovery={this.discovery}
				declaredPropertyTypes={declaredPropertyTypes}
				bridge={this.bridge}
				parentComponent={this}
				initialView={this.activeView}
				initialFilters={this.cachedInitialFilters}
				initialSearch={this.cachedInitialSearch}
				onOpenBaseFile={this.handleOpenBaseFile}
				onViewChanged={this.handleViewChanged}
				onColumnSizeChanged={this.handleColumnSizeChanged}
				onPersistState={this.handlePersistState}
				onSavePresets={this.handleSavePresets}
				onReorderFilters={this.handleReorderFilters}
				onConfigureBlock={this.handleConfigureBlock}
				hasUnsavedBlockState={this.hasUnsavedBlockState}
				onFlushBlockState={this.handleFlushBlockState}
				lastPersistAt={this.lastPersistAt}
			/>
		);
	}

	override onunload(): void {
		this.destroyed = true;
		if (this.unsubscribeSettings) {
			this.unsubscribeSettings();
			this.unsubscribeSettings = null;
		}
		// Flush deferred `persist: block` state cleanly when leaving/closing the note
		if (
			this.getPersistMode() === "block" &&
			this.hasUnsavedBlockState &&
			this.sourcePath &&
			this.anchorLine >= 0
		) {
			const payload = this.pendingBlockPayload ?? null;
			this.hasUnsavedBlockState = false;
			void persistStateIntoCodeBlock(
				this.plugin.app,
				this.sourcePath,
				this.anchorLine,
				payload,
				"bases-facets"
			);
		}
		if (this.vaultRefreshTimer) {
			window.clearTimeout(this.vaultRefreshTimer);
			this.vaultRefreshTimer = null;
		}
		this.probeHost?.destroy();
		this.probeHost = null;
		this.bridge.destroy();
		if (this.reactRoot) {
			this.reactRoot.unmount();
			this.reactRoot = null;
		}
	}
}

export function createBasesFacetsProcessor(plugin: BasesFacetsPlugin) {
	return async (
		source: string,
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext
	): Promise<void> => {
		el.empty();
		const wrapper = el.createDiv({ cls: "bf-container" });
		const t = getMessages();

		let rawObj: unknown;
		try {
			rawObj = parseYaml(source);
		} catch (err) {
			wrapper.createDiv({
				cls: "bf-error",
				text: t.errYamlSyntax(String(err)),
			});
			return;
		}

		const { config, error } = parseBlockConfig(rawObj);
		if (error || !config) {
			wrapper.createDiv({
				cls: "bf-error",
				text: `Bases Facets — ${error ?? t.errInvalidConfig}`,
			});
			return;
		}

		const baseFile = resolveBaseFile(plugin.app, config.basePath, ctx.sourcePath);
		if (!baseFile) {
			wrapper.createDiv({
				cls: "bf-error",
				text: t.errBaseNotFound(config.basePath),
			});
			return;
		}

		let baseConfig: BasesConfigFile;
		try {
			const baseText = await plugin.app.vault.cachedRead(baseFile);
			baseConfig = parseYaml(baseText) as BasesConfigFile;
			if (!baseConfig || typeof baseConfig !== "object") {
				throw new Error(t.errBaseEmpty);
			}
		} catch (err) {
			wrapper.createDiv({
				cls: "bf-error",
				text: t.errBaseRead(baseFile.path, String(err)),
			});
			return;
		}

		const sectionInfo = ctx.getSectionInfo(el);
		const anchorLine = sectionInfo?.lineStart ?? -1;

		const child = new BasesFacetsRenderChild(
			wrapper,
			plugin,
			config,
			baseFile,
			baseConfig,
			ctx.sourcePath,
			anchorLine
		);
		ctx.addChild(child);
	};
}
