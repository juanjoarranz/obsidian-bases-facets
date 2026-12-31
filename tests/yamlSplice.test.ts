import { describe, expect, it } from "vitest";
import { spliceFiltersIntoBlockLines } from "../src/persistence/yamlSplice";

const fakeYamlSerializer = (obj: unknown): string => {
	const rec = obj as { filters: Array<{ property: string; label?: string }> };
	return [
		"filters:",
		...rec.filters.flatMap((f) => [
			`  - property: ${f.property}`,
			...(f.label ? [`    label: ${f.label}`] : []),
		]),
	].join("\n");
};

describe("spliceFiltersIntoBlockLines", () => {
	it("replaces existing filters before state while preserving presets and comments", () => {
		const input = [
			"# custom comment",
			"base: Academy.base",
			"layout: pills",
			"presets:",
			"  - name: VIP",
			"    values:",
			"      status: active",
			"filters:",
			"  - property: author",
			"    label: Author",
			"  - property: status",
			"    label: Status",
			"state:",
			"  view: All",
		];

		const out = spliceFiltersIntoBlockLines(
			input,
			[
				{ property: "status", label: "Status" },
				{ property: "author", label: "Author" },
			],
			fakeYamlSerializer
		);

		expect(out).toEqual([
			"# custom comment",
			"base: Academy.base",
			"layout: pills",
			"presets:",
			"  - name: VIP",
			"    values:",
			"      status: active",
			"filters:",
			"  - property: status",
			"    label: Status",
			"  - property: author",
			"    label: Author",
			"state:",
			"  view: All",
		]);
	});

	it("strips autoFilters when materializing reordered filters", () => {
		const input = ["base: Academy.base", "autoFilters: true", "layout: inputs"];
		const out = spliceFiltersIntoBlockLines(
			input,
			[
				{ property: "type", label: "Type" },
				{ property: "author", label: "Author" },
			],
			fakeYamlSerializer,
			true
		);

		expect(out).toEqual([
			"base: Academy.base",
			"layout: inputs",
			"filters:",
			"  - property: type",
			"    label: Type",
			"  - property: author",
			"    label: Author",
		]);
	});
});
