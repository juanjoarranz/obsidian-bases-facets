import { App, BasesConfigFile, TFile, getAllTags } from "obsidian";
import {
	DataDiscoveryResult,
	FilterDefinition,
	NormalizedPropertyValue,
	NormalizedRow,
} from "../types";
import { normalizeRawValue } from "./facetEngine";

interface SimplePropCheck {
	prop: string;
	op: "==" | "!=";
	expected: string | boolean | number;
}

function parseLiteral(raw: string): string | boolean | number {
	const t = raw.trim();
	if (t === "true") return true;
	if (t === "false") return false;
	if (
		(t.startsWith('"') && t.endsWith('"')) ||
		(t.startsWith("'") && t.endsWith("'"))
	) {
		return t.slice(1, -1);
	}
	if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
	return t;
}

/**
 * Extract simple folder, tag, and equality/inequality constraints from a Base's filters
 * so MetadataScanner stays fast and closely aligned with global & per-view Base filters.
 */
function extractSimpleConstraints(filters: unknown): {
	folders: string[];
	tags: string[];
	types: string[];
	propChecks: SimplePropCheck[];
} {
	const folders: string[] = [];
	const tags: string[] = [];
	const types: string[] = [];
	const propChecks: SimplePropCheck[] = [];

	const walk = (node: unknown, insideOr: boolean) => {
		if (!node) return;
		if (typeof node === "string") {
			const folderMatch = node.match(/file\.inFolder\(\s*["']([^"']+)["']\s*\)/);
			if (folderMatch && !insideOr) {
				folders.push(folderMatch[1].replace(/^\/+|\/+$/g, ""));
				return;
			}
			const tagMatch = node.match(/file\.hasTag\(\s*["']([^"']+)["']\s*\)/);
			if (tagMatch && !insideOr) {
				tags.push(tagMatch[1].replace(/^#/, ""));
				return;
			}
			const typeMatch = node.match(/^\s*(?:note\.)?type\s*==\s*["']([^"']+)["']\s*$/);
			if (typeMatch) {
				types.push(typeMatch[1]);
				return;
			}
			if (!insideOr) {
				const cmpMatch = node.match(
					/^\s*(?:note\.)?([A-Za-z_][A-Za-z0-9_-]*)\s*(==|!=)\s*(.+?)\s*$/
				);
				if (cmpMatch && !cmpMatch[1].startsWith("file") && !cmpMatch[1].startsWith("formula")) {
					propChecks.push({
						prop: cmpMatch[1],
						op: cmpMatch[2] as "==" | "!=",
						expected: parseLiteral(cmpMatch[3]),
					});
				}
			}
			return;
		}
		if (typeof node === "object") {
			const obj = node as Record<string, unknown>;
			if (Array.isArray(obj.and)) {
				for (const child of obj.and) walk(child, insideOr);
			}
			if (Array.isArray(obj.or)) {
				for (const child of obj.or) walk(child, true);
			}
		}
	};

	walk(filters, false);
	return { folders, tags, types, propChecks };
}

function getFilePropertyRaw(
	app: App,
	file: TFile,
	prop: string
): unknown {
	switch (prop) {
		case "file.name":
			return file.basename;
		case "file.basename":
			return file.basename;
		case "file.path":
			return file.path;
		case "file.folder":
			return file.parent?.path ?? "";
		case "file.ext":
			return file.extension;
		case "file.size":
			return file.stat.size;
		case "file.ctime":
			return new Date(file.stat.ctime);
		case "file.mtime":
			return new Date(file.stat.mtime);
		case "file.tags": {
			const cache = app.metadataCache.getFileCache(file);
			return cache ? (getAllTags(cache) ?? []) : [];
		}
		default:
			return undefined;
	}
}

/**
 * Default, zero-overhead vault scanner using Obsidian's metadataCache.
 * Evaluates note.* and file.* properties without registering any extra Bases view.
 */
export function scanVaultMetadata(
	app: App,
	baseConfig: BasesConfigFile,
	activeViewName: string | undefined,
	defs: FilterDefinition[]
): DataDiscoveryResult {
	const t0 = performance.now();

	const globalConstraints = extractSimpleConstraints(baseConfig.filters);
	const activeView =
		(activeViewName
			? baseConfig.views?.find((v) => v.name === activeViewName)
			: undefined) ?? baseConfig.views?.[0];
	const viewConstraints = extractSimpleConstraints(activeView?.filters);

	const requiredFolders = [...globalConstraints.folders, ...viewConstraints.folders];
	const requiredTags = [...globalConstraints.tags, ...viewConstraints.tags];
	const requiredPropChecks = [
		...globalConstraints.propChecks,
		...viewConstraints.propChecks,
	];
	const allowedTypes =
		globalConstraints.types.length > 0 ? new Set(globalConstraints.types) : null;

	const unsupportedFormulas: string[] = [];
	for (const def of defs) {
		if (def.property.startsWith("formula.") && (!def.options || def.options.length === 0)) {
			unsupportedFormulas.push(def.property);
		}
	}

	const rows: NormalizedRow[] = [];
	const files = app.vault.getMarkdownFiles();

	for (const file of files) {
		if (requiredFolders.length > 0) {
			const matchesFolder = requiredFolders.every(
				(folder) => file.path === folder || file.path.startsWith(`${folder}/`)
			);
			if (!matchesFolder) continue;
		}

		const cache = app.metadataCache.getFileCache(file);
		const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;

		if (allowedTypes && !allowedTypes.has(String(fm.type ?? ""))) {
			continue;
		}

		if (requiredPropChecks.length > 0) {
			const matchesChecks = requiredPropChecks.every((chk) => {
				const actual = fm[chk.prop];
				if (typeof chk.expected === "boolean") {
					const actualBool = actual === true;
					return chk.op === "==" ? actualBool === chk.expected : actualBool !== chk.expected;
				}
				if (typeof chk.expected === "number") {
					const actualNum = actual == null ? NaN : Number(actual);
					return chk.op === "==" ? actualNum === chk.expected : actualNum !== chk.expected;
				}
				const actualStr = actual == null ? "" : String(actual);
				return chk.op === "==" ? actualStr === chk.expected : actualStr !== chk.expected;
			});
			if (!matchesChecks) continue;
		}

		if (requiredTags.length > 0) {
			const allFileTags = (cache ? (getAllTags(cache) ?? []) : []).map((t) =>
				t.replace(/^#/, "").toLowerCase()
			);
			const matchesAllTags = requiredTags.every((req) => {
				const lowerReq = req.toLowerCase();
				return allFileTags.some(
					(t) => t === lowerReq || t.startsWith(`${lowerReq}/`)
				);
			});
			if (!matchesAllTags) continue;
		}

		const values: Record<string, NormalizedPropertyValue> = {};

		for (const def of defs) {
			const prop = def.property;
			if (prop.startsWith("formula.")) {
				// Formula values cannot be evaluated by MetadataScanner alone
				continue;
			}

			let raw: unknown;
			if (prop.startsWith("file.")) {
				raw = getFilePropertyRaw(app, file, prop);
			} else if (prop === "tags") {
				// Combine frontmatter tags + inline tags cleanly via getAllTags
				raw = cache ? (getAllTags(cache) ?? []) : fm.tags;
			} else {
				raw = fm[prop];
			}

			values[prop] = normalizeRawValue(raw, {
				delimiter: def.delimiter,
				isTagProperty: def.type === "tags" || prop === "tags" || prop === "file.tags",
				hierarchical: def.hierarchical !== false,
			});
		}

		rows.push({ path: file.path, values });
	}

	const durationMs = Math.round((performance.now() - t0) * 100) / 100;
	return {
		engine: "metadata-scanner",
		rows,
		durationMs,
		unsupportedFormulas,
	};
}
