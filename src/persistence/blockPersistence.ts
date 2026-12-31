import { App, TFile, stringifyYaml } from "obsidian";
import { PersistedBlockState, PresetDefinition } from "../types";
import {
	spliceFiltersIntoBlockLines,
	splicePresetsIntoBlockLines,
	spliceStateIntoBlockLines,
} from "./yamlSplice";

const recentSelfWrites = new Map<string, number>();

export function isRecentSelfWrite(sourcePath: string, windowMs = 2000): boolean {
	const ts = recentSelfWrites.get(sourcePath);
	if (!ts) return false;
	return Date.now() - ts < windowMs;
}

async function modifyCodeBlockLines(
	app: App,
	sourcePath: string,
	anchorLine: number,
	blockFence: string,
	transform: (currentInner: string[]) => string[]
): Promise<boolean> {
	const file = app.vault.getAbstractFileByPath(sourcePath);
	if (!(file instanceof TFile)) return false;

	let foundBlock = false;
	let didModify = false;

	await app.vault.process(file, (text) => {
		const eol = text.includes("\r\n") ? "\r\n" : "\n";
		const lines = text.split(/\r?\n/);

		const openFenceRe = new RegExp(`^\\s*\`\`\`\\s*${blockFence}\\s*$`, "i");
		const blocks: Array<{ start: number; end: number }> = [];

		for (let i = 0; i < lines.length; i++) {
			if (!openFenceRe.test(lines[i])) continue;
			for (let j = i + 1; j < lines.length; j++) {
				if (/^\s*```\s*$/.test(lines[j])) {
					blocks.push({ start: i, end: j });
					i = j;
					break;
				}
			}
		}

		if (blocks.length === 0) return text;
		foundBlock = true;

		const anchor = Math.max(0, Math.min(anchorLine, lines.length - 1));
		let chosen = blocks.find((b) => b.start <= anchor && anchor <= b.end);
		if (!chosen) {
			chosen = blocks.reduce((best, cand) => {
				const bestDist = Math.min(
					Math.abs(anchor - best.start),
					Math.abs(anchor - best.end)
				);
				const candDist = Math.min(
					Math.abs(anchor - cand.start),
					Math.abs(anchor - cand.end)
				);
				return candDist < bestDist ? cand : best;
			}, blocks[0]);
		}

		const currentInner = lines.slice(chosen.start + 1, chosen.end);
		const nextInner = transform(currentInner);

		const nextLines = [
			...lines.slice(0, chosen.start + 1),
			...nextInner,
			...lines.slice(chosen.end),
		];
		const nextText = nextLines.join(eol);

		if (nextText === text) return text;

		didModify = true;
		recentSelfWrites.set(sourcePath, Date.now());
		return nextText;
	});

	return foundBlock || didModify;
}

/**
 * Persist filter/view state into the specific ```bases-facets``` code block in a markdown note.
 */
export async function persistStateIntoCodeBlock(
	app: App,
	sourcePath: string,
	anchorLine: number,
	state: PersistedBlockState | null,
	blockFence = "bases-facets"
): Promise<boolean> {
	return modifyCodeBlockLines(app, sourcePath, anchorLine, blockFence, (inner) =>
		spliceStateIntoBlockLines(inner, state, stringifyYaml)
	);
}

/**
 * Replace the entire inner YAML content of a specific ```bases-facets``` code block
 * (used by the visual Configurator Modal).
 */
export async function replaceCodeBlockContent(
	app: App,
	sourcePath: string,
	anchorLine: number,
	newInnerYaml: string,
	blockFence = "bases-facets"
): Promise<boolean> {
	const nextInner = newInnerYaml.trimEnd().split(/\r?\n/);
	return modifyCodeBlockLines(app, sourcePath, anchorLine, blockFence, () => nextInner);
}

/**
 * Persist presets (and optionally flush pending `state:` atomically in the same write)
 * into the specific ```bases-facets``` code block YAML.
 */
export async function persistPresetsIntoCodeBlock(
	app: App,
	sourcePath: string,
	anchorLine: number,
	presets: PresetDefinition[],
	stateToAlsoFlush?: { shouldFlush: boolean; state: PersistedBlockState | null },
	blockFence = "bases-facets"
): Promise<boolean> {
	return modifyCodeBlockLines(app, sourcePath, anchorLine, blockFence, (inner) => {
		let next = splicePresetsIntoBlockLines(inner, presets, stringifyYaml);
		if (stateToAlsoFlush?.shouldFlush) {
			next = spliceStateIntoBlockLines(next, stateToAlsoFlush.state, stringifyYaml);
		}
		return next;
	});
}

/**
 * Persist reordered `filters:` (and optionally flush pending `state:` atomically in the same write)
 * into the specific ```bases-facets``` code block YAML.
 */
export async function persistFiltersIntoCodeBlock(
	app: App,
	sourcePath: string,
	anchorLine: number,
	serializedFilters: Record<string, unknown>[],
	options?: {
		stripAutoFilters?: boolean;
		stateToAlsoFlush?: { shouldFlush: boolean; state: PersistedBlockState | null };
	},
	blockFence = "bases-facets"
): Promise<boolean> {
	return modifyCodeBlockLines(app, sourcePath, anchorLine, blockFence, (inner) => {
		let next = spliceFiltersIntoBlockLines(
			inner,
			serializedFilters,
			stringifyYaml,
			Boolean(options?.stripAutoFilters)
		);
		if (options?.stateToAlsoFlush?.shouldFlush) {
			next = spliceStateIntoBlockLines(
				next,
				options.stateToAlsoFlush.state,
				stringifyYaml
			);
		}
		return next;
	});
}
