import { describe, expect, it } from "vitest";
import {
	deleteWorkspaceStateKeys,
	pruneOrphanWorkspaceStateKeys,
	renameWorkspaceStateKeys,
	WorkspaceStateMap,
} from "../src/persistence/workspaceState";

describe("workspaceState lifecycle", () => {
	const sample: WorkspaceStateMap = {
		"Notes/A.md::SKILLS.base#All": { filters: { state: "active" } },
		"Notes/A.md::SKILLS.base#My": { view: "Gallery" },
		"Notes/B.md::SKILLS.base#All": { filters: { global: "yes" } },
	};

	it("migrates all keys belonging to a renamed note without touching others", () => {
		const { next, changed } = renameWorkspaceStateKeys(
			sample,
			"Notes/A.md",
			"Archive/A-renamed.md"
		);
		expect(changed).toBe(true);
		expect(Object.keys(next).sort()).toEqual([
			"Archive/A-renamed.md::SKILLS.base#All",
			"Archive/A-renamed.md::SKILLS.base#My",
			"Notes/B.md::SKILLS.base#All",
		]);
		expect(next["Archive/A-renamed.md::SKILLS.base#All"]).toEqual({
			filters: { state: "active" },
		});
	});

	it("removes all keys belonging to a deleted note", () => {
		const { next, changed } = deleteWorkspaceStateKeys(sample, "Notes/A.md");
		expect(changed).toBe(true);
		expect(Object.keys(next)).toEqual(["Notes/B.md::SKILLS.base#All"]);
	});

	it("prunes orphaned entries whose notes no longer exist in vault", () => {
		const existing = new Set(["Notes/B.md"]);
		const { next, removedCount } = pruneOrphanWorkspaceStateKeys(
			sample,
			(p) => existing.has(p)
		);
		expect(removedCount).toBe(2);
		expect(Object.keys(next)).toEqual(["Notes/B.md::SKILLS.base#All"]);
	});
});
