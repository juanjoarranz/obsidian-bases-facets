import {
	App,
	BasesConfigFile,
	Component,
	MarkdownRenderChild,
	MarkdownRenderer,
	stringifyYaml,
} from "obsidian";
import { BaseBridge, BasesFilterNode } from "../types";
import { mergeCompiledFiltersIntoBase } from "../compiler/filterCompiler";
import { inferDisplayLabel } from "../parser/blockParser";

/**
 * Wait briefly for Obsidian Bases to mount its inner view DOM inside an attached hidden buffer
 * so swapping old -> new does not collapse height or flash an empty container.
 */
function waitForBasesPaint(hostEl: HTMLElement, maxWaitMs = 140): Promise<void> {
	return new Promise((resolve) => {
		const isPainted = () =>
			Boolean(
				hostEl.querySelector(
					".bases-table-container, .bases-cards-container, .bases-list-container, .bases-kanban-container, .bases-view, .bases-header"
				)
			);

		if (isPainted()) {
			window.requestAnimationFrame(() => resolve());
			return;
		}

		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			observer.disconnect();
			window.clearTimeout(timer);
			window.requestAnimationFrame(() => resolve());
		};

		const observer = new MutationObserver(() => {
			if (isPainted()) finish();
		});
		observer.observe(hostEl, { subtree: true, childList: true });
		const timer = window.setTimeout(finish, maxWaitMs);
	});
}

/**
 * Option A implementation behind the BaseBridge interface:
 * Compiles active filters in-memory into native Bases YAML and renders an inline ```base``` block.
 * Uses YAML deduplication + DOM double-buffering + min-height locking to prevent flicker.
 */
export class DynamicInlineBridge implements BaseBridge {
	readonly kind = "dynamic-inline" as const;

	private currentHost: HTMLElement | null = null;
	private currentChild: MarkdownRenderChild | null = null;
	private currentParent: Component | null = null;
	private observer: MutationObserver | null = null;
	private cleanupResizeListener: (() => void) | null = null;
	private lastRenderedYaml: string | null = null;
	private lastCompiledFilters: BasesFilterNode[] = [];
	private lastActiveViewName = "";
	private lastAllowedViews?: string[];
	private renderSeq = 0;

	constructor(private app: App) {}

	/**
	 * Update `lastRenderedYaml` when `baseConfig.views[].columnSize` was synced from the live DOM,
	 * so passing the updated `baseConfig` back into React does NOT trigger a redundant Base re-render.
	 */
	syncUpdatedBaseConfig(updatedBaseConfig: BasesConfigFile): void {
		if (!this.lastRenderedYaml || !this.lastActiveViewName) return;
		const merged = mergeCompiledFiltersIntoBase(
			updatedBaseConfig,
			this.lastCompiledFilters,
			this.lastActiveViewName,
			this.lastAllowedViews
		);
		this.lastRenderedYaml = stringifyYaml(merged).trim();
	}

	async renderBase(params: {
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
	}): Promise<{ renderMs: number }> {
		const {
			containerEl,
			baseConfig,
			activeViewName,
			allowedViews,
			compiledFilters,
			sourcePath,
			parentComponent,
			onNativeViewChange,
			onColumnSizeChanged,
			onColumnSyncDebug,
		} = params;

		const merged = mergeCompiledFiltersIntoBase(
			baseConfig,
			compiledFilters,
			activeViewName,
			allowedViews
		);

		const yaml = stringifyYaml(merged).trim();

		// Deduplicate: skip tearing down & re-rendering if compiled Base YAML is identical
		if (yaml === this.lastRenderedYaml && this.currentHost?.isConnected) {
			return { renderMs: 0 };
		}

		const seq = ++this.renderSeq;
		const t0 = performance.now();

		// Capture previous height & scroll position to prevent layout jumps
		const prevHeight = this.currentHost?.offsetHeight ?? containerEl.offsetHeight;
		const prevScroller = this.currentHost?.querySelector<HTMLElement>(
			".bases-view, .bases-table-container"
		);
		const prevScrollLeft = prevScroller?.scrollLeft ?? 0;
		const prevScrollTop = prevScroller?.scrollTop ?? 0;

		if (prevHeight > 0) {
			containerEl.style.minHeight = `${prevHeight}px`;
		}

		const markdown = `\`\`\`base\n${yaml}\n\`\`\``;

		// Double-buffer: mount nextHost inside containerEl hidden (attached to live DOM so Bases paints)
		const nextHost = document.createElement("div");
		nextHost.className = "bf-base-render-host bf-base-staging";
		containerEl.appendChild(nextHost);

		const nextChild = new MarkdownRenderChild(nextHost);
		parentComponent.addChild(nextChild);

		await MarkdownRenderer.render(
			this.app,
			markdown,
			nextHost,
			sourcePath,
			nextChild
		);

		// Wait briefly for Obsidian Bases to populate its inner view before revealing
		await waitForBasesPaint(nextHost, 140);

		// If a newer render started while awaiting, discard this stale render
		if (seq !== this.renderSeq) {
			parentComponent.removeChild(nextChild);
			nextChild.unload();
			nextHost.remove();
			return { renderMs: 0 };
		}

		// Atomic visual swap: reveal new host, then dispose old host
		nextHost.classList.remove("bf-base-staging");
		this.cleanupActive();

		this.currentHost = nextHost;
		this.currentChild = nextChild;
		this.currentParent = parentComponent;
		this.lastRenderedYaml = yaml;
		this.lastCompiledFilters = compiledFilters;
		this.lastActiveViewName = activeViewName;
		this.lastAllowedViews = allowedViews;

		// Restore scroll position & release locked min-height after paint
		window.requestAnimationFrame(() => {
			if (prevScrollLeft > 0 || prevScrollTop > 0) {
				const nextScroller = nextHost.querySelector<HTMLElement>(
					".bases-view, .bases-table-container"
				);
				if (nextScroller) {
					nextScroller.scrollLeft = prevScrollLeft;
					nextScroller.scrollTop = prevScrollTop;
				}
			}
			containerEl.style.minHeight = "";
		});

		// Observe native Bases view switcher button label for view changes
		const knownViewNames = (merged.views ?? [])
			.map((v) => v.name)
			.filter((n): n is string => Boolean(n));

		if (onNativeViewChange && knownViewNames.length > 1) {
			this.attachNativeViewObserver(
				nextHost,
				activeViewName,
				knownViewNames,
				onNativeViewChange
			);
		}

		// Observe table column resize drags so resized widths persist back to the source .base file
		if (onColumnSizeChanged) {
			const activeView =
				baseConfig.views?.find((v) => v.name === activeViewName) ??
				baseConfig.views?.[0];
			const isTableView = !activeView?.type || activeView.type === "table";
			if (isTableView) {
				const columnOrder = activeView?.order ?? [];
				const labelToProp = new Map<string, string>();
				for (const prop of columnOrder) {
					labelToProp.set(inferDisplayLabel(prop, baseConfig).toLowerCase(), prop);
				}
				this.attachColumnResizeObserver(
					nextHost,
					columnOrder,
					labelToProp,
					onColumnSizeChanged,
					onColumnSyncDebug
				);
			}
		}

		const renderMs = Math.round((performance.now() - t0) * 100) / 100;
		return { renderMs };
	}

	/**
	 * Measure rendered table column widths from Obsidian's Bases table header DOM.
	 * Prioritizes header cells (`thead` / `.bases-thead` / `[role="columnheader"]`) so
	 * full-width wrappers or virtualized body rows cannot report bogus container widths.
	 */
	private measureColumnWidths(
		hostEl: HTMLElement,
		columnOrder: string[],
		labelToProp: Map<string, string>
	): { widths: Record<string, number>; strategy: string } {
		const widths: Record<string, number> = {};
		const hostW = Math.round(hostEl.getBoundingClientRect().width);
		const isSaneWidth = (w: number) =>
			w >= 36 && w <= 1200 && !(columnOrder.length > 1 && hostW > 0 && w >= hostW - 12);

		// Strategy 1a: Header elements with explicit `data-property`
		const headerPropEls = hostEl.querySelectorAll<HTMLElement>(
			'.bases-thead [data-property], thead [data-property], [role="columnheader"][data-property], .bases-th[data-property], .bases-table-header [data-property]'
		);
		if (headerPropEls.length > 0) {
			for (const el of Array.from(headerPropEls)) {
				const prop = el.getAttribute("data-property")?.trim();
				if (!prop || prop in widths) continue;
				const rectW = Math.round(el.getBoundingClientRect().width);
				if (isSaneWidth(rectW)) widths[prop] = rectW;
			}
			if (Object.keys(widths).length > 0) {
				return { widths, strategy: "header-data-property" };
			}
		}

		// Strategy 1b: ARIA columnheader / table header classes matched by label or column order
		const headerCells = hostEl.querySelectorAll<HTMLElement>(
			'[role="columnheader"], .bases-th, .bases-table-header-cell, .bases-thead > div, thead th'
		);
		if (headerCells.length > 0) {
			for (let i = 0; i < headerCells.length; i++) {
				const cell = headerCells[i];
				const propAttr = cell.getAttribute("data-property")?.trim();
				const text = cell.textContent?.trim().toLowerCase() ?? "";
				const prop = propAttr || labelToProp.get(text) || columnOrder[i];
				if (!prop || prop in widths) continue;
				const rectW = Math.round(cell.getBoundingClientRect().width);
				if (isSaneWidth(rectW)) widths[prop] = rectW;
			}
			if (Object.keys(widths).length > 0) {
				return { widths, strategy: "columnheader" };
			}
		}

		// Strategy 2: Any `[data-property]` inside `.bases-view` (filtered by sane column width)
		const viewRoot = hostEl.querySelector<HTMLElement>(".bases-view") ?? hostEl;
		const propEls = viewRoot.querySelectorAll<HTMLElement>("[data-property]");
		if (propEls.length > 0) {
			for (const el of Array.from(propEls)) {
				const prop = el.getAttribute("data-property")?.trim();
				if (!prop || prop in widths) continue;
				const rectW = Math.round(el.getBoundingClientRect().width);
				if (isSaneWidth(rectW)) widths[prop] = rectW;
			}
			if (Object.keys(widths).length > 0) {
				return { widths, strategy: "data-property" };
			}
		}

		// Strategy 3: Visible column label elements walking up to the sized column container
		const allEls = viewRoot.querySelectorAll<HTMLElement>("div, span, th");
		for (const el of Array.from(allEls)) {
			if (el.children.length > 2) continue;
			const text = el.textContent?.trim().toLowerCase() ?? "";
			const prop = labelToProp.get(text);
			if (!prop || prop in widths) continue;

			let cur: HTMLElement | null = el;
			let best: HTMLElement = el;
			for (let depth = 0; depth < 4 && cur && cur !== viewRoot; depth++) {
				if (cur.style.width && cur.style.width.endsWith("px")) {
					best = cur;
					break;
				}
				const w = cur.getBoundingClientRect().width;
				if (w >= 40 && (hostW <= 0 || w < hostW * 0.9)) {
					best = cur;
				}
				cur = cur.parentElement;
			}
			const rectW = Math.round(best.getBoundingClientRect().width);
			if (isSaneWidth(rectW)) widths[prop] = rectW;
		}
		if (Object.keys(widths).length > 0) {
			return { widths, strategy: "label-match" };
		}

		return { widths, strategy: "none" };
	}

	private attachColumnResizeObserver(
		hostEl: HTMLElement,
		columnOrder: string[],
		labelToProp: Map<string, string>,
		onColumnSizeChanged: (changedSizes: Record<string, number>) => void,
		onColumnSyncDebug?: (info: string) => void
	): void {
		let baselineWidths: Record<string, number> | null = null;
		let dragStartBaseline: Record<string, number> | null = null;
		let lastHostWidth = Math.round(hostEl.getBoundingClientRect().width);
		let strategyUsed = "";
		let debounceTimer: number | null = null;
		let initTimer: number | null = null;
		let resizeObserver: ResizeObserver | null = null;
		let mutationObserver: MutationObserver | null = null;
		const observedEls = new Set<Element>();

		// Capture-phase user pointer interaction gate:
		// Prevents scroll/virtualization/offscreen-reload reflows from EVER writing bogus widths.
		let isPointerDragging = false;
		let dragStartX = 0;
		let dragMaxDeltaX = 0;
		let startedInHeader = false;
		let lastResizeInteractionEndAt = 0;

		const observeHeaderCells = () => {
			if (!resizeObserver) return;
			const cells = hostEl.querySelectorAll<HTMLElement>(
				'.bases-thead [data-property], thead [data-property], [role="columnheader"], .bases-th, .bases-table-header-cell, thead th'
			);
			for (const el of Array.from(cells)) {
				if (!observedEls.has(el)) {
					observedEls.add(el);
					resizeObserver.observe(el);
				}
			}
		};

		const scheduleCheck = (delayMs = 180) => {
			if (isPointerDragging) return; // Wait until mouse release
			if (debounceTimer !== null) window.clearTimeout(debounceTimer);
			debounceTimer = window.setTimeout(() => {
				debounceTimer = null;
				if (!hostEl.isConnected) return;

				const currentHostW = Math.round(hostEl.getBoundingClientRect().width);
				const hostResized = Math.abs(currentHostW - lastHostWidth) >= 4;
				if (hostResized) {
					lastHostWidth = currentHostW;
				}

				const { widths: afterWidths, strategy } = this.measureColumnWidths(
					hostEl,
					columnOrder,
					labelToProp
				);
				if (Object.keys(afterWidths).length === 0) return;

				const withinUserResizeWindow =
					Date.now() - lastResizeInteractionEndAt <= 1200;

				// Only persist column widths when a real user resize interaction just ended
				// and the host container itself did not resize.
				if (!withinUserResizeWindow || hostResized) {
					baselineWidths = afterWidths;
					strategyUsed = strategy || strategyUsed;
					return;
				}

				const refBaseline = dragStartBaseline ?? baselineWidths;
				if (!refBaseline) {
					baselineWidths = afterWidths;
					strategyUsed = strategy || strategyUsed;
					return;
				}

				const changed: Record<string, number> = {};
				for (const [prop, nextW] of Object.entries(afterWidths)) {
					const prevW = refBaseline[prop];
					if (prevW === undefined) continue;
					const delta = Math.abs(nextW - prevW);
					if (delta < 2) continue;
					// Guard against impossible jumps that far exceed actual pointer movement
					// (allow auto-fit double-click in header when startedInHeader is true, up to sane width)
					if (!startedInHeader && delta > dragMaxDeltaX + 80) continue;
					changed[prop] = nextW;
				}

				baselineWidths = { ...refBaseline, ...afterWidths };
				strategyUsed = strategy || strategyUsed;

				if (Object.keys(changed).length > 0) {
					// Consume this interaction so it only persists once per drag
					dragStartBaseline = null;
					lastResizeInteractionEndAt = 0;
					const summary = Object.entries(changed)
						.map(([k, v]) => `${k}=${v}px`)
						.join(", ");
					onColumnSyncDebug?.(`synced [${strategyUsed}]: ${summary}`);
					onColumnSizeChanged(changed);
				}
			}, delayMs);
		};

		const onPointerStart = (e: MouseEvent | PointerEvent) => {
			if (e.button !== 0) return;
			const target = e.target as HTMLElement | null;
			if (!target) return;
			// Ignore clicks in the Bases top toolbar (Sort/Group/Filter/View switcher)
			if (target.closest(".bases-header")) return;
			// Ignore scrollbar gutter drags on the far right edge of the host
			const hostRect = hostEl.getBoundingClientRect();
			if (e.clientX >= hostRect.right - 16) return;

			isPointerDragging = true;
			dragStartX = e.clientX;
			dragMaxDeltaX = 0;
			startedInHeader = Boolean(
				target.closest(
					'.bases-thead, .bases-th, .bases-table-header, .bases-table-header-cell, [role="columnheader"], thead, [class*="resiz"]'
				)
			);
			const snap = this.measureColumnWidths(hostEl, columnOrder, labelToProp);
			if (Object.keys(snap.widths).length > 0) {
				dragStartBaseline = snap.widths;
				baselineWidths = snap.widths;
				strategyUsed = snap.strategy;
			}
		};

		const onPointerMove = (e: MouseEvent | PointerEvent) => {
			if (!isPointerDragging) return;
			const dx = Math.abs(e.clientX - dragStartX);
			if (dx > dragMaxDeltaX) dragMaxDeltaX = dx;
		};

		const onPointerEnd = () => {
			if (!isPointerDragging) return;
			isPointerDragging = false;
			if (dragMaxDeltaX >= 2 || startedInHeader) {
				lastResizeInteractionEndAt = Date.now();
				scheduleCheck(100);
			} else {
				dragStartBaseline = null;
			}
		};

		// Capture phase ensures Obsidian Bases' internal stopPropagation() cannot block tracking
		hostEl.addEventListener("pointerdown", onPointerStart, true);
		hostEl.addEventListener("mousedown", onPointerStart, true);
		window.addEventListener("pointermove", onPointerMove, true);
		window.addEventListener("mousemove", onPointerMove, true);
		window.addEventListener("pointerup", onPointerEnd, true);
		window.addEventListener("mouseup", onPointerEnd, true);
		window.addEventListener("pointercancel", onPointerEnd, true);

		// Wait briefly after mount for Bases to finish initial column layout before taking baseline
		initTimer = window.setTimeout(() => {
			initTimer = null;
			if (!hostEl.isConnected) return;
			lastHostWidth = Math.round(hostEl.getBoundingClientRect().width);
			const initial = this.measureColumnWidths(hostEl, columnOrder, labelToProp);
			if (Object.keys(initial.widths).length > 0) {
				baselineWidths = initial.widths;
				strategyUsed = initial.strategy;
			}

			resizeObserver = new ResizeObserver(() => {
				scheduleCheck(180);
			});
			observeHeaderCells();

			// Watch style mutations on header cells only (not virtualized body rows on scroll)
			const headerRoot =
				hostEl.querySelector<HTMLElement>(".bases-thead, thead") ??
				hostEl.querySelector<HTMLElement>(".bases-view") ??
				hostEl;
			mutationObserver = new MutationObserver(() => {
				observeHeaderCells();
				scheduleCheck(180);
			});
			mutationObserver.observe(headerRoot, {
				subtree: true,
				attributes: true,
				attributeFilter: ["style"],
			});
		}, 250);

		this.cleanupResizeListener = () => {
			if (initTimer !== null) window.clearTimeout(initTimer);
			if (debounceTimer !== null) window.clearTimeout(debounceTimer);
			hostEl.removeEventListener("pointerdown", onPointerStart, true);
			hostEl.removeEventListener("mousedown", onPointerStart, true);
			window.removeEventListener("pointermove", onPointerMove, true);
			window.removeEventListener("mousemove", onPointerMove, true);
			window.removeEventListener("pointerup", onPointerEnd, true);
			window.removeEventListener("mouseup", onPointerEnd, true);
			window.removeEventListener("pointercancel", onPointerEnd, true);
			resizeObserver?.disconnect();
			mutationObserver?.disconnect();
			observedEls.clear();
		};
	}

	private attachNativeViewObserver(
		hostEl: HTMLElement,
		initialViewName: string,
		knownViewNames: string[],
		onNativeViewChange: (viewName: string) => void
	): void {
		let lastSeen = initialViewName;

		const inspect = () => {
			const candidates = hostEl.querySelectorAll<HTMLElement>(
				".bases-toolbar-views-menu .text-button-label, .bases-toolbar-views-menu, .bases-header button"
			);
			for (const el of Array.from(candidates)) {
				const text = el.textContent?.trim();
				if (text && text !== lastSeen && knownViewNames.includes(text)) {
					lastSeen = text;
					onNativeViewChange(text);
					return;
				}
			}
		};

		this.observer = new MutationObserver(() => {
			inspect();
		});
		this.observer.observe(hostEl, {
			subtree: true,
			childList: true,
			characterData: true,
		});
	}

	private cleanupActive(): void {
		if (this.cleanupResizeListener) {
			this.cleanupResizeListener();
			this.cleanupResizeListener = null;
		}
		if (this.observer) {
			this.observer.disconnect();
			this.observer = null;
		}
		if (this.currentChild) {
			if (this.currentParent) {
				this.currentParent.removeChild(this.currentChild);
			}
			this.currentChild.unload();
			this.currentChild = null;
			this.currentParent = null;
		}
		if (this.currentHost) {
			this.currentHost.remove();
			this.currentHost = null;
		}
	}

	destroy(): void {
		this.renderSeq++;
		this.lastRenderedYaml = null;
		this.cleanupActive();
	}
}
