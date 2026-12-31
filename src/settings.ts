import { App, Notice, PluginSettingTab, setIcon, Setting } from "obsidian";
import type BasesFacetsPlugin from "./main";
import { LanguageSetting, LayoutMode, PersistenceStorage } from "./types";
import { getMessages, LANGUAGE_OPTIONS, setLanguageOverride } from "./i18n";

export class BasesFacetsSettingTab extends PluginSettingTab {
	plugin: BasesFacetsPlugin;

	constructor(app: App, plugin: BasesFacetsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		const t = getMessages();
		containerEl.empty();

		new Setting(containerEl)
			.setName(t.setLanguageName)
			.setDesc(t.setLanguageDesc)
			.addDropdown((dd) => {
				dd.addOption("auto", t.setLanguageAuto);
				for (const opt of LANGUAGE_OPTIONS) {
					dd.addOption(opt.value, opt.label);
				}
				dd.setValue(this.plugin.settings.language ?? "auto").onChange(
					async (val) => {
						this.plugin.settings.language = val as LanguageSetting;
						setLanguageOverride(this.plugin.settings.language);
						await this.plugin.saveSettings();
						this.display();
					}
				);
			});

		new Setting(containerEl)
			.setName(t.setDefaultLayoutName)
			.setDesc(t.setDefaultLayoutDesc)
			.addDropdown((dd) =>
				dd
					.addOption("pills", t.setLayoutPills)
					.addOption("inputs", t.setLayoutInputs)
					.setValue(this.plugin.settings.defaultLayout)
					.onChange(async (val) => {
						this.plugin.settings.defaultLayout = val as LayoutMode;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName(t.setStorageName)
			.setDesc(t.setStorageDesc)
			.addDropdown((dd) =>
				dd
					.addOption("workspace", t.setStorageWorkspace)
					.addOption("block", t.setStorageBlock)
					.setValue(this.plugin.settings.persistenceStorage)
					.onChange(async (val) => {
						this.plugin.settings.persistenceStorage = val as PersistenceStorage;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName(t.setDefaultRememberName)
			.setDesc(t.setDefaultRememberDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.defaultRememberState)
					.onChange(async (val) => {
						this.plugin.settings.defaultRememberState = val;
						await this.plugin.saveSettings();
					})
			);

		const savedCount = Object.keys(this.plugin.settings.workspaceState ?? {}).length;
		new Setting(containerEl)
			.setName(t.setClearWorkspaceName)
			.setDesc(t.setClearWorkspaceDesc(savedCount))
			.addButton((btn) =>
				btn
					.setButtonText(t.setClearWorkspaceBtn)
					.setClass("mod-warning")
					.setDisabled(savedCount === 0)
					.onClick(async () => {
						this.plugin.settings.workspaceState = {};
						await this.plugin.saveSettings();
						new Notice(t.setClearWorkspaceNotice);
						this.display();
					})
			);

		new Setting(containerEl)
			.setName(t.setProbeName)
			.setDesc(t.setProbeDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableBasesProbe)
					.onChange(async (val) => {
						this.plugin.settings.enableBasesProbe = val;
						if (val) {
							this.plugin.ensureProbeRegistered();
						}
						await this.plugin.saveSettings();
						if (!val) {
							new Notice(t.setProbeReloadNotice);
						}
					})
			);

		new Setting(containerEl)
			.setName(t.setFacetedName)
			.setDesc(t.setFacetedDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.defaultFaceted)
					.onChange(async (val) => {
						this.plugin.settings.defaultFaceted = val;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName(t.setShowCountsName)
			.setDesc(t.setShowCountsDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.defaultShowCounts)
					.onChange(async (val) => {
						this.plugin.settings.defaultShowCounts = val;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName(t.setMaxVisiblePresetsName)
			.setDesc(t.setMaxVisiblePresetsDesc)
			.addText((text) =>
				text
					.setPlaceholder(t.cfgMaxVisiblePresetsUnlimited)
					.setValue(
						this.plugin.settings.defaultMaxVisiblePresets === null ||
							this.plugin.settings.defaultMaxVisiblePresets === undefined
							? ""
							: String(this.plugin.settings.defaultMaxVisiblePresets)
					)
					.onChange(async (val) => {
						const trimmed = val.trim().toLowerCase();
						if (!trimmed || trimmed === "all" || trimmed === "unlimited") {
							this.plugin.settings.defaultMaxVisiblePresets = null;
							await this.plugin.saveSettings();
							return;
						}
						if (/^\d+$/.test(trimmed)) {
							const num = parseInt(trimmed, 10);
							if (num >= 0 && num <= 99) {
								this.plugin.settings.defaultMaxVisiblePresets = num;
								await this.plugin.saveSettings();
							}
						}
					})
			);

		new Setting(containerEl)
			.setName(t.setTextDebounceName)
			.setDesc(t.setTextDebounceDesc)
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.textDebounceMs))
					.onChange(async (val) => {
						const num = parseInt(val, 10);
						if (!Number.isNaN(num) && num >= 100 && num <= 3000) {
							this.plugin.settings.textDebounceMs = num;
							await this.plugin.saveSettings();
						}
					})
			);

		new Setting(containerEl)
			.setName(t.setDiagnosticsName)
			.setDesc(t.setDiagnosticsDesc)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showDiagnostics)
					.onChange(async (val) => {
						this.plugin.settings.showDiagnostics = val;
						await this.plugin.saveSettings();
					})
			);

		// Support / Ko-fi section
		const KOFI_URL = "https://ko-fi.com/F1F6H4TAR";
		const supportCard = containerEl.createDiv({ cls: "bf-support-card" });
		supportCard.createDiv({
			text: t.setSupportTitle,
			cls: "bf-support-title",
		});
		const descEl = supportCard.createEl("p", { cls: "bf-support-desc" });
		descEl.appendText(t.setSupportDescPrefix);
		descEl.createEl("a", {
			text: "Ko-fi",
			href: KOFI_URL,
			cls: "external-link",
		});
		descEl.appendText(".");

		const kofiBtn = supportCard.createEl("a", {
			href: KOFI_URL,
			cls: "bf-kofi-btn",
		});
		const iconEl = kofiBtn.createSpan({ cls: "bf-kofi-icon" });
		setIcon(iconEl, "coffee");
		kofiBtn.createSpan({ text: t.setSupportBtn });
	}
}
