import { PersistedBlockState } from "../types";

export type WorkspaceStateMap = Record<string, PersistedBlockState>;

/**
 * Migrate workspaceState keys when a markdown note is renamed or moved.
 */
export function renameWorkspaceStateKeys(
	state: WorkspaceStateMap,
	oldPath: string,
	newPath: string
): { next: WorkspaceStateMap; changed: boolean } {
	const oldPrefix = `${oldPath}::`;
	const newPrefix = `${newPath}::`;
	let changed = false;
	const next: WorkspaceStateMap = { ...state };

	for (const key of Object.keys(state)) {
		if (key.startsWith(oldPrefix)) {
			const suffix = key.slice(oldPrefix.length);
			next[`${newPrefix}${suffix}`] = state[key];
			delete next[key];
			changed = true;
		}
	}

	return { next, changed };
}

/**
 * Remove all workspaceState entries belonging to a deleted markdown note.
 */
export function deleteWorkspaceStateKeys(
	state: WorkspaceStateMap,
	deletedPath: string
): { next: WorkspaceStateMap; changed: boolean } {
	const prefix = `${deletedPath}::`;
	let changed = false;
	const next: WorkspaceStateMap = { ...state };

	for (const key of Object.keys(state)) {
		if (key.startsWith(prefix)) {
			delete next[key];
			changed = true;
		}
	}

	return { next, changed };
}

/**
 * Prune orphaned workspaceState entries whose source note no longer exists in the vault
 * (e.g. deleted or moved outside Obsidian via file explorer or Git).
 */
export function pruneOrphanWorkspaceStateKeys(
	state: WorkspaceStateMap,
	fileExists: (notePath: string) => boolean
): { next: WorkspaceStateMap; removedCount: number } {
	let removedCount = 0;
	const next: WorkspaceStateMap = { ...state };

	for (const key of Object.keys(state)) {
		const sepIdx = key.indexOf("::");
		if (sepIdx <= 0) {
			delete next[key];
			removedCount++;
			continue;
		}
		const notePath = key.slice(0, sepIdx);
		if (!fileExists(notePath)) {
			delete next[key];
			removedCount++;
		}
	}

	return { next, removedCount };
}
