import { getLanguage } from "obsidian";
import type { LanguageSetting, Messages, SupportedLocale } from "./types";
import { DICTIONARIES, LANGUAGE_OPTIONS, resolveLocale } from "./resolve";

export type { LanguageSetting, Messages, SupportedLocale };
export { LANGUAGE_OPTIONS, resolveLocale };

let languageOverride: LanguageSetting = "auto";

/**
 * Set the active language preference from plugin settings (`"auto"` follows Obsidian).
 */
export function setLanguageOverride(lang: LanguageSetting | undefined): void {
	languageOverride = lang ?? "auto";
}

/**
 * Resolve the current effective display language (respecting the Settings override,
 * then Obsidian's language setting, falling back safely to English).
 */
export function getObsidianLocale(): SupportedLocale {
	if (languageOverride !== "auto") {
		return resolveLocale(undefined, languageOverride);
	}
	try {
		const raw =
			typeof getLanguage === "function"
				? getLanguage()
				: typeof window !== "undefined"
					? window.localStorage?.getItem("language") ?? "en"
					: "en";
		return resolveLocale(raw, "auto");
	} catch {
		return "en";
	}
}

export function getMessages(locale?: SupportedLocale): Messages {
	return DICTIONARIES[locale ?? getObsidianLocale()];
}
