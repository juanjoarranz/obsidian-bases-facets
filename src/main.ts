import { Editor, Plugin, TFile } from "obsidian";
import { BasesFacetsSettings, DEFAULT_SETTINGS } from "./types";
import { BasesFacetsSettingTab } from "./settings";
import { createBasesFacetsProcessor } from "./processor/basesFacetsProcessor";
import {
	BASES_PROBE_VIEW_TYPE,
	BasesFacetsProbeView,
} from "./data/basesProbeView";
import { BasesFacetsConfigModal } from "./modals/BasesFacetsConfigModal";
import { getMessages, setLanguageOverride } from "./i18n";
import {
	deleteWorkspaceStateKeys,
	pruneOrphanWorkspaceStateKeys,
	renameWorkspaceStateKeys,
} from "./persistence/workspaceState";

export default class BasesFacetsPlugin extends Plugin {
	settings: BasesFacetsSettings = { ...DEFAULT_SETTINGS };
	isProbeRegistered = false;
	private settingsListeners = new Set<() => void>();

	onSettingsChanged(listener: () => void): () => void {
		this.settingsListeners.add(listener);
		return () => {
			this.settingsListeners.delete(listener);
		};
	}

	ensureProbeRegistered(): boolean {
		if (this.isProbeRegistered) return true;
		if (!this.settings.enableBasesProbe) return false;
		if (typeof this.registerBasesView !== "function") return false;
		try {
			this.isProbeRegistered = this.registerBasesView(BASES_PROBE_VIEW_TYPE, {
				name: "Bases Facets Probe",
				icon: "filter",
				factory: (controller, containerEl) =>
					new BasesFacetsProbeView(controller, containerEl),
			});
		} catch (err) {
			console.warn("Bases Facets: registerBasesView failed", err);
			this.isProbeRegistered = false;
		}
		return this.isProbeRegistered;
	}

	async onload(): Promise<void> {
		await this.loadSettings();
		const t = getMessages();

		// Register opt-in BasesView Probe ONLY when explicitly enabled in Settings
		this.ensureProbeRegistered();

		// Register primary code block processor: ```bases-facets```
		this.registerMarkdownCodeBlockProcessor(
			"bases-facets",
			createBasesFacetsProcessor(this)
		);

		// Command Palette: Insert a new filtered Base block via Visual Configurator
		this.addCommand({
			id: "insert-filtered-base-block",
			name: t.cmdInsertBlock,
			editorCallback: (editor: Editor) => {
				this.openInsertModal(editor);
			},
		});

		// Editor right-click context menu shortcut
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor) => {
				menu.addItem((item) => {
					item
						.setTitle(getMessages().editorMenuInsert)
						.setIcon("filter")
						.onClick(() => {
							this.openInsertModal(editor);
						});
				});
			})
		);

		// Migrate workspaceState keys automatically when notes are renamed or moved
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				const { next, changed } = renameWorkspaceStateKeys(
					this.settings.workspaceState,
					oldPath,
					file.path
				);
				if (changed) {
					this.settings.workspaceState = next;
					void this.saveSettings();
				}
			})
		);

		// Remove workspaceState keys automatically when notes are deleted inside Obsidian
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				const { next, changed } = deleteWorkspaceStateKeys(
					this.settings.workspaceState,
					file.path
				);
				if (changed) {
					this.settings.workspaceState = next;
					void this.saveSettings();
				}
			})
		);

		// Once Obsidian's layout/core plugins are ready:
		// 1. Retry opt-in probe registration if core Bases wasn't ready during early onload
		// 2. Prune orphaned workspaceState entries
		this.app.workspace.onLayoutReady(() => {
			if (this.settings.enableBasesProbe && !this.isProbeRegistered) {
				if (this.ensureProbeRegistered()) {
					for (const listener of this.settingsListeners) {
						try {
							listener();
						} catch {
							// ignore
						}
					}
				}
			}
			const { next, removedCount } = pruneOrphanWorkspaceStateKeys(
				this.settings.workspaceState,
				(notePath) => this.app.vault.getAbstractFileByPath(notePath) instanceof TFile
			);
			if (removedCount > 0) {
				this.settings.workspaceState = next;
				void this.saveSettings();
			}
		});

		this.addSettingTab(new BasesFacetsSettingTab(this.app, this));
	}

	private openInsertModal(editor: Editor): void {
		const modal = new BasesFacetsConfigModal(this.app, {
			mode: "insert",
			settings: this.settings,
			onSubmit: (innerYaml) => {
				const snippet = `\`\`\`bases-facets\n${innerYaml}\n\`\`\`\n`;
				editor.replaceSelection(snippet);
			},
		});
		modal.open();
	}

	onunload(): void {
		this.isProbeRegistered = false;
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<BasesFacetsSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(loaded ?? {}),
			workspaceState: {
				...(loaded?.workspaceState ?? {}),
			},
		};
		setLanguageOverride(this.settings.language);
	}

	async saveSettings(): Promise<void> {
		setLanguageOverride(this.settings.language);
		await this.saveData(this.settings);
		for (const listener of this.settingsListeners) {
			try {
				listener();
			} catch (err) {
				console.warn("Bases Facets: settings listener error", err);
			}
		}
	}
}
