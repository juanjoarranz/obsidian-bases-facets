import { describe, expect, it } from "vitest";
import { parseBlockConfig, parseMaxVisiblePresets } from "../src/parser/blockParser";
import { buildBlockYamlObject } from "../src/parser/blockSerializer";
import { DEFAULT_SETTINGS } from "../src/types";

describe("parseMaxVisiblePresets", () => {
	it("handles omitted, numeric, zero, and unlimited values", () => {
		expect(parseMaxVisiblePresets(undefined)).toBeUndefined();
		expect(parseMaxVisiblePresets("")).toBeUndefined();
		expect(parseMaxVisiblePresets(0)).toBe(0);
		expect(parseMaxVisiblePresets("0")).toBe(0);
		expect(parseMaxVisiblePresets(3)).toBe(3);
		expect(parseMaxVisiblePresets("7")).toBe(7);
		expect(parseMaxVisiblePresets("all")).toBeNull();
		expect(parseMaxVisiblePresets("unlimited")).toBeNull();
		expect(parseMaxVisiblePresets(null)).toBeNull();
		expect(parseMaxVisiblePresets(-1)).toBeNull();
	});

	it("round-trips through parseBlockConfig and buildBlockYamlObject", () => {
		const parsedZero = parseBlockConfig({
			base: "Demo.base",
			maxVisiblePresets: 0,
		});
		expect(parsedZero.config?.maxVisiblePresets).toBe(0);

		const parsedAll = parseBlockConfig({
			base: "Demo.base",
			maxVisiblePresets: "all",
		});
		expect(parsedAll.config?.maxVisiblePresets).toBeNull();

		const yamlZero = buildBlockYamlObject(
			{
				basePath: "Demo.base",
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: true,
				showSearch: false,
				maxVisiblePresets: 0,
				stickyHeader: false,
				filters: [],
			},
			DEFAULT_SETTINGS
		);
		expect(yamlZero.maxVisiblePresets).toBe(0);

		const yamlAll = buildBlockYamlObject(
			{
				basePath: "Demo.base",
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: true,
				showSearch: false,
				maxVisiblePresets: null,
				stickyHeader: false,
				filters: [],
			},
			DEFAULT_SETTINGS
		);
		expect(yamlAll.maxVisiblePresets).toBe("all");

		// Matching plugin default (5) is omitted from YAML to keep blocks clean
		const yamlDefault = buildBlockYamlObject(
			{
				basePath: "Demo.base",
				layout: "pills",
				rememberState: true,
				autoFilters: false,
				faceted: true,
				showCounts: true,
				showReset: true,
				showViewSwitcher: true,
				showOpenBase: true,
				showConfigure: true,
				showBaseToolbar: true,
				showSearch: false,
				maxVisiblePresets: 5,
				stickyHeader: false,
				filters: [],
			},
			DEFAULT_SETTINGS
		);
		expect("maxVisiblePresets" in yamlDefault).toBe(false);
	});
});
