import {
	App,
	BasesConfigFile,
	BasesEntry,
	BasesPropertyId,
	BasesView,
	Component,
	MarkdownRenderChild,
	MarkdownRenderer,
	QueryController,
	stringifyYaml,
} from "obsidian";
import {
	FilterDefinition,
	NormalizedPropertyValue,
	NormalizedRow,
} from "../types";
import { normalizeRawValue } from "./facetEngine";
import { getMessages } from "../i18n";

export const BASES_PROBE_VIEW_TYPE = "bases-facets-probe";

interface ProbeRegistration {
	defs: FilterDefinition[];
	startedAt: number;
	onResult: (rows: NormalizedRow[], durationMs: number) => void;
	onStatus?: (status: string) => void;
}

const activeProbes = new Map<string, ProbeRegistration>();

function toBasesPropertyId(prop: string): BasesPropertyId {
	if (
		prop.startsWith("file.") ||
		prop.startsWith("formula.") ||
		prop.startsWith("note.")
	) {
		return prop as BasesPropertyId;
	}
	return `note.${prop}` as BasesPropertyId;
}

/**
 * Safely unwrap an Obsidian Bases `Value` object into plain JS primitives/arrays.
 */
function unwrapBasesValue(val: unknown): unknown {
	if (val === null || val === undefined) return null;
	if (typeof val !== "object") return val;

	const v = val as Record<string, unknown>;
	const ctorName = v.constructor?.name ?? "";

	if (ctorName === "NullValue" || ctorName === "ErrorValue") {
		return null;
	}

	if ("data" in v) {
		const inner = v.data;
		if (Array.isArray(inner)) {
			return inner
				.map((item) => unwrapBasesValue(item))
				.filter((x) => x !== null && x !== undefined);
		}
		if (
			inner instanceof Date ||
			typeof inner === "boolean" ||
			typeof inner === "number" ||
			typeof inner === "string"
		) {
			return inner;
		}
	}

	if (typeof v.toString === "function") {
		const s = v.toString();
		if (s === "" || s === "null" || s === "undefined") return null;
		return s;
	}

	return null;
}

function entryToNormalizedRow(
	entry: BasesEntry,
	defs: FilterDefinition[]
): NormalizedRow {
	const values: Record<string, NormalizedPropertyValue> = {};

	for (const def of defs) {
		const prop = def.property;
		const propId = toBasesPropertyId(prop);
		let raw: unknown = null;

		try {
			const val = entry.getValue(propId);
			raw = unwrapBasesValue(val);
		} catch {
			raw = null;
		}

		// Fallback for file.name / file.basename directly from entry.file
		if (raw === null && (prop === "file.name" || prop === "file.basename")) {
			raw = entry.file.basename;
		}

		values[prop] = normalizeRawValue(raw, {
			delimiter: def.delimiter,
			isTagProperty:
				def.type === "tags" || prop === "tags" || prop === "file.tags",
			hierarchical: def.hierarchical !== false,
		});
	}

	return {
		path: entry.file.path,
		values,
	};
}

/**
 * Opt-in hidden BasesView registered via `plugin.registerBasesView`.
 * Evaluates native Bases filters, `this.*`, and `formula.*` with 100% fidelity.
 */
export class BasesFacetsProbeView extends BasesView {
	type = BASES_PROBE_VIEW_TYPE;
	private probeEl: HTMLElement;
	private updateCalls = 0;

	constructor(controller: QueryController, containerEl: HTMLElement) {
		super(controller);
		this.probeEl = containerEl.createDiv({ cls: "bf-probe-view-inner" });

		const isInternalHost = Boolean(
			this.probeEl.closest("[data-bf-probe-key]")
		);
		if (!isInternalHost) {
			const t = getMessages();
			const noticeEl = this.probeEl.createDiv({
				cls: "bf-probe-manual-notice",
			});
			noticeEl.createEl("strong", { text: t.probeManualViewTitle });
			noticeEl.createEl("p", { text: t.probeManualViewBody });
			return;
		}

		const reg = this.resolveRegistration();
		reg?.onStatus?.("factory invoked, waiting for onDataUpdated()…");
	}

	private resolveRegistration(): ProbeRegistration | undefined {
		const domKey = this.probeEl
			?.closest<HTMLElement>("[data-bf-probe-key]")
			?.getAttribute("data-bf-probe-key");
		if (domKey && activeProbes.has(domKey)) {
			return activeProbes.get(domKey);
		}
		const viewName = this.config?.name ?? "";
		if (viewName && activeProbes.has(viewName)) {
			return activeProbes.get(viewName);
		}
		return undefined;
	}

	override onload(): void {
		super.onload();
		const reg = this.resolveRegistration();
		const initialLen = this.data?.data?.length ?? 0;
		reg?.onStatus?.(`view onload (initial data=${initialLen}), waiting for onDataUpdated()…`);
		// Only emit on onload if Obsidian already populated entries; otherwise wait for onDataUpdated()
		if (initialLen > 0) {
			this.emitSnapshot();
		}
	}

	override onDataUpdated(): void {
		this.updateCalls++;
		this.emitSnapshot();
	}

	private emitSnapshot(): void {
		const reg = this.resolveRegistration();
		if (!reg) {
			// Probe registration was already cleaned up (e.g. tab closed or re-rendered)
			return;
		}

		try {
			const t0 = performance.now();
			const directEntries = this.data?.data ?? [];
			const groupedEntries = (this.data?.groupedData ?? []).flatMap(
				(g) => g.entries ?? []
			);
			const entries = directEntries.length > 0 ? directEntries : groupedEntries;

			const rows = entries.map((entry) => entryToNormalizedRow(entry, reg.defs));
			const elapsed =
				Math.round((performance.now() - Math.min(reg.startedAt, t0)) * 100) / 100;
			reg.startedAt = performance.now();

			if (entries.length === 0) {
				const dataKeys = this.data ? Object.keys(this.data as any).join(",") : "null";
				const hostText = (this.probeEl?.closest(".bf-probe-host")?.textContent ?? "")
					.replace(/\s+/g, " ")
					.trim()
					.slice(0, 90);
				reg.onStatus?.(
					`empty (updates=${this.updateCalls}, dataKeys=[${dataKeys}], allProps=${this.allProperties?.length ?? -1}, host="${hostText}")`
				);
				return;
			}

			reg.onStatus?.(
				`active (updates=${this.updateCalls}, data=${directEntries.length}, grouped=${groupedEntries.length})`
			);
			reg.onResult(rows, elapsed);
		} catch (err) {
			console.warn("Bases Facets Probe: error extracting rows", err);
			reg.onStatus?.(`extract error: ${String(err)}`);
		}
	}
}

/**
 * Mounts an offscreen ```base``` block using our opt-in BasesFacetsProbeView
 * so Obsidian's native Bases engine evaluates base-level filters + active view filters + formulas.
 */
export class BasesProbeHost {
	private probeKey: string;
	private hostEl: HTMLElement;
	private renderChild: MarkdownRenderChild | null = null;
	private diagTimer: number | null = null;
	private gotResult = false;

	constructor(
		private app: App,
		parentEl: HTMLElement,
		private parentComponent: Component
	) {
		this.probeKey = `bf-probe-${Math.random().toString(36).slice(2, 10)}`;
		this.hostEl = parentEl.createDiv({ cls: "bf-probe-host" });
		this.hostEl.setAttribute("data-bf-probe-key", this.probeKey);
	}

	async start(params: {
		baseConfig: BasesConfigFile;
		activeViewName?: string;
		defs: FilterDefinition[];
		sourcePath: string;
		onResult: (rows: NormalizedRow[], durationMs: number) => void;
		onStatus?: (status: string) => void;
		onTimeout?: () => void;
	}): Promise<void> {
		this.stopRenderChild();
		this.gotResult = false;
		params.onStatus?.("starting probe…");

		const clonedBase: BasesConfigFile = JSON.parse(
			JSON.stringify(params.baseConfig ?? {})
		);
		const activeView =
			(params.activeViewName
				? clonedBase.views?.find((v) => v.name === params.activeViewName)
				: undefined) ?? clonedBase.views?.[0];

		const probeBaseConfig: BasesConfigFile = {
			...clonedBase,
			views: [
				{
					...(activeView ?? {}),
					type: BASES_PROBE_VIEW_TYPE,
					name: this.probeKey,
				},
			],
		};

		activeProbes.set(this.probeKey, {
			defs: params.defs,
			startedAt: performance.now(),
			onResult: (rows, ms) => {
				this.gotResult = true;
				if (this.diagTimer) {
					window.clearTimeout(this.diagTimer);
					this.diagTimer = null;
				}
				params.onResult(rows, ms);
			},
			onStatus: params.onStatus,
		});

		const yaml = stringifyYaml(probeBaseConfig).trim();
		const markdown = `\`\`\`base\n${yaml}\n\`\`\``;

		// Ensure hostEl is connected to live DOM before rendering inline base
		await new Promise<void>((resolve) =>
			window.requestAnimationFrame(() => resolve())
		);

		this.hostEl.empty();
		this.renderChild = new MarkdownRenderChild(this.hostEl);
		this.parentComponent.addChild(this.renderChild);

		let lastStatus = "mounted, waiting…";
		const trackedStatus = (s: string) => {
			lastStatus = s;
			params.onStatus?.(s);
		};
		const existing = activeProbes.get(this.probeKey);
		if (existing) existing.onStatus = trackedStatus;

		try {
			await MarkdownRenderer.render(
				this.app,
				markdown,
				this.hostEl,
				params.sourcePath,
				this.renderChild
			);
			if (!this.gotResult) {
				trackedStatus(lastStatus);
				this.diagTimer = window.setTimeout(() => {
					if (this.gotResult) return;
					const renderedText = (this.hostEl.textContent ?? "")
						.replace(/\s+/g, " ")
						.trim()
						.slice(0, 90);
					params.onStatus?.(`${lastStatus} · host="${renderedText || "(empty)"}"`);
					params.onTimeout?.();
				}, 800);
			}
		} catch (err) {
			console.warn("Bases Facets Probe: MarkdownRenderer.render failed", err);
			params.onStatus?.(`render error: ${String(err)}`);
		}
	}

	private stopRenderChild(): void {
		if (this.diagTimer) {
			window.clearTimeout(this.diagTimer);
			this.diagTimer = null;
		}
		if (this.renderChild) {
			this.parentComponent.removeChild(this.renderChild);
			this.renderChild.unload();
			this.renderChild = null;
		}
	}

	destroy(): void {
		activeProbes.delete(this.probeKey);
		this.stopRenderChild();
		this.hostEl.remove();
	}
}
