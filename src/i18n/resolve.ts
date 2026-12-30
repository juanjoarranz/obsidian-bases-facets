import type { LanguageSetting, Messages, SupportedLocale } from "./types";
import { EN } from "./locales/en";
import { ES } from "./locales/es";
import { FR } from "./locales/fr";
import { DE } from "./locales/de";
import { PT } from "./locales/pt";
import { IT } from "./locales/it";

export const LANGUAGE_OPTIONS: ReadonlyArray<{
	value: SupportedLocale;
	label: string;
}> = [
	{ value: "en", label: "English" },
	{ value: "es", label: "Español" },
	{ value: "fr", label: "Français" },
	{ value: "de", label: "Deutsch" },
	{ value: "pt", label: "Português" },
	{ value: "it", label: "Italiano" },
];

const SUPPORTED_SET = new Set<SupportedLocale>(
	LANGUAGE_OPTIONS.map((o) => o.value)
);

/**
 * Pre-merged dictionaries with key-by-key fallback to English so a missing key
 * in any translation can never break the UI.
 */
export const DICTIONARIES: Record<SupportedLocale, Messages> = {
	en: EN,
	es: { ...EN, ...ES },
	fr: { ...EN, ...FR },
	de: { ...EN, ...DE },
	pt: { ...EN, ...PT },
	it: { ...EN, ...IT },
};

/**
 * Resolve a supported locale from an optional user override and raw Obsidian language code.
 * Regional variants (e.g. `fr-CA`, `pt-BR`, `es-MX`, `de-AT`, `it-CH`) map to their base locale;
 * any unsupported language falls back safely to English (`en`).
 */
export function resolveLocale(
	rawObsidianLang: string | null | undefined,
	override: LanguageSetting = "auto"
): SupportedLocale {
	if (override && override !== "auto" && SUPPORTED_SET.has(override)) {
		return override;
	}
	const norm = String(rawObsidianLang || "en").trim().toLowerCase();
	const base = norm.split(/[-_]/)[0] as SupportedLocale;
	if (SUPPORTED_SET.has(base)) {
		return base;
	}
	return "en";
}
