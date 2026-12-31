import { PersistedBlockState, PresetDefinition } from "../types";

/**
 * Remove a top-level YAML key block (key at column 0 + its indented children) from lines.
 */
function stripTopLevelYamlKey(lines: string[], key: string): string[] {
	const keyRe = new RegExp(`^${key}\\s*:`);
	const out: string[] = [];
	let skipping = false;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!skipping) {
			if (keyRe.test(line)) {
				skipping = true;
				continue;
			}
			out.push(line);
		} else {
			if (line.trim() === "" || /^[ \t]+/.test(line)) {
				continue;
			}
			skipping = false;
			out.push(line);
		}
	}

	while (out.length > 0 && out[out.length - 1].trim() === "") {
		out.pop();
	}

	return out;
}

/**
 * Replace or append the `state:` YAML section inside a fenced code block's inner lines,
 * preserving all user-authored keys, comments, and formatting above it.
 */
export function spliceStateIntoBlockLines(
	innerLines: string[],
	state: PersistedBlockState | null,
	yamlSerializer: (obj: unknown) => string
): string[] {
	const cleaned = stripTopLevelYamlKey(innerLines, "state");

	const hasView = Boolean(state?.view);
	const hasSearch = Boolean(state?.search && state.search.trim());
	const hasFilters = Boolean(
		state?.filters && Object.keys(state.filters).length > 0
	);

	if (!state || (!hasView && !hasSearch && !hasFilters)) {
		return cleaned;
	}

	const stateObj: Record<string, unknown> = {};
	if (hasView) stateObj.view = state.view;
	if (hasSearch) stateObj.search = state.search?.trim();
	if (hasFilters) stateObj.filters = state.filters;

	const yamlSnippet = yamlSerializer({ state: stateObj }).trimEnd();
	const stateLines = yamlSnippet.split(/\r?\n/);

	return [...cleaned, ...stateLines];
}

/**
 * Replace or insert the `presets:` YAML section inside a fenced code block's inner lines,
 * placing it cleanly before `filters:` (or before `state:` / at end) while preserving comments.
 */
export function splicePresetsIntoBlockLines(
	innerLines: string[],
	presets: PresetDefinition[],
	yamlSerializer: (obj: unknown) => string
): string[] {
	const cleaned = stripTopLevelYamlKey(innerLines, "presets");

	if (!presets || presets.length === 0) {
		return cleaned;
	}

	const serializedPresets = presets.map((p) => ({
		name: p.name,
		...(p.view ? { view: p.view } : {}),
		...(p.search ? { search: p.search } : {}),
		...(Object.keys(p.values).length > 0 ? { values: p.values } : {}),
	}));

	const presetLines = yamlSerializer({ presets: serializedPresets })
		.trimEnd()
		.split(/\r?\n/);

	const insertIdx = cleaned.findIndex(
		(l) => /^filters\s*:/.test(l) || /^state\s*:/.test(l)
	);
	if (insertIdx >= 0) {
		return [
			...cleaned.slice(0, insertIdx),
			...presetLines,
			...cleaned.slice(insertIdx),
		];
	}

	return [...cleaned, ...presetLines];
}

/**
 * Replace or insert the `filters:` YAML section inside a fenced code block's inner lines,
 * placing it cleanly before `state:` (or at the end) while preserving comments and presets.
 */
export function spliceFiltersIntoBlockLines(
	innerLines: string[],
	serializedFilters: Record<string, unknown>[],
	yamlSerializer: (obj: unknown) => string,
	stripAutoFilters = false
): string[] {
	let cleaned = stripTopLevelYamlKey(innerLines, "filters");
	if (stripAutoFilters) {
		cleaned = stripTopLevelYamlKey(cleaned, "autoFilters");
	}

	if (!serializedFilters || serializedFilters.length === 0) {
		return cleaned;
	}

	const filterLines = yamlSerializer({ filters: serializedFilters })
		.trimEnd()
		.split(/\r?\n/);

	const stateIdx = cleaned.findIndex((l) => /^state\s*:/.test(l));
	if (stateIdx >= 0) {
		return [
			...cleaned.slice(0, stateIdx),
			...filterLines,
			...cleaned.slice(stateIdx),
		];
	}

	return [...cleaned, ...filterLines];
}
