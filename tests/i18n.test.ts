import { describe, expect, it } from "vitest";
import { DICTIONARIES, LANGUAGE_OPTIONS, resolveLocale } from "../src/i18n/resolve";

describe("i18n locale resolution & dictionaries", () => {
	it("resolves Obsidian language codes and regional variants accurately with English fallback", () => {
		expect(resolveLocale("en")).toBe("en");
		expect(resolveLocale("en-GB")).toBe("en");
		expect(resolveLocale("es")).toBe("es");
		expect(resolveLocale("es-MX")).toBe("es");
		expect(resolveLocale("fr")).toBe("fr");
		expect(resolveLocale("fr-CA")).toBe("fr");
		expect(resolveLocale("de")).toBe("de");
		expect(resolveLocale("de-AT")).toBe("de");
		expect(resolveLocale("pt")).toBe("pt");
		expect(resolveLocale("pt-BR")).toBe("pt");
		expect(resolveLocale("it")).toBe("it");
		expect(resolveLocale("it-CH")).toBe("it");

		// Unsupported languages fall back cleanly to English
		expect(resolveLocale("ja")).toBe("en");
		expect(resolveLocale("zh-CN")).toBe("en");
		expect(resolveLocale("")).toBe("en");
		expect(resolveLocale(undefined)).toBe("en");
	});

	it("respects manual language override over Obsidian locale", () => {
		expect(resolveLocale("en", "fr")).toBe("fr");
		expect(resolveLocale("es-ES", "de")).toBe("de");
		expect(resolveLocale("fr", "auto")).toBe("fr");
	});

	it("provides complete non-empty dictionaries for all 6 supported locales", () => {
		const enKeys = Object.keys(DICTIONARIES.en);
		expect(LANGUAGE_OPTIONS.map((o) => o.value)).toEqual([
			"en",
			"es",
			"fr",
			"de",
			"pt",
			"it",
		]);

		for (const { value } of LANGUAGE_OPTIONS) {
			const dict = DICTIONARIES[value];
			expect(Object.keys(dict).sort()).toEqual([...enKeys].sort());
			expect(dict.setLanguageName.length).toBeGreaterThan(0);
			expect(dict.resultsBadge(3, 10, true)).toContain("3 / 10");
		}
	});
});
