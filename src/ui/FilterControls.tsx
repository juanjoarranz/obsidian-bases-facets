import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	EMPTY_TOKEN,
	FacetOption,
	FilterDefinition,
	FilterType,
	FilterValue,
	LayoutMode,
	MatchMode,
	NOT_EMPTY_TOKEN,
	TextOperator,
} from "../types";
import {
	computeTextSuggestionsFromCandidates,
	DiscreteModeCapabilities,
	TextCandidate,
} from "../data/facetEngine";
import { getMessages } from "../i18n";
import { Popover } from "./Popover";

// Cross-remount focus restoration (guards against Live Preview remounts after block persistence)
let lastFocusedFieldId: string | null = null;
let lastFocusTimestamp = 0;
let lastSelectionStart: number | null = null;
let lastSelectionEnd: number | null = null;

interface FilterControlProps {
	blockUid: string;
	def: FilterDefinition;
	resolvedType: Exclude<FilterType, "auto">;
	value: FilterValue | undefined;
	options: FacetOption[];
	layout: LayoutMode;
	showCounts: boolean;
	textDebounceMs: number;
	isUnsupportedFormula: boolean;
	supportsAll?: boolean;
	modeCaps?: DiscreteModeCapabilities;
	textCandidates?: TextCandidate[];
	reorderable?: boolean;
	onChange: (next: FilterValue | undefined, isTyping?: boolean) => void;
}

function summarizeDiscreteValue(
	value: FilterValue | undefined,
	allLabel: string,
	emptyLabel: string,
	notEmptyLabel: string
): string {
	const vals = value?.values ?? [];
	if (vals.length === 0) return allLabel;
	const formatVal = (v: string) =>
		v === EMPTY_TOKEN
			? emptyLabel
			: v === NOT_EMPTY_TOKEN
				? notEmptyLabel
				: v;
	const prefix = value?.exclude ? "≠ " : "";
	if (vals.length === 1) {
		const v = formatVal(vals[0]);
		return prefix + (v.length > 26 ? `${v.slice(0, 26)}…` : v);
	}
	const firstRaw = formatVal(vals[0]);
	const first = firstRaw.length > 16 ? `${firstRaw.slice(0, 16)}…` : firstRaw;
	return `${prefix}${first} +${vals.length - 1}`;
}

export function FilterControl(props: FilterControlProps) {
	switch (props.resolvedType) {
		case "boolean":
			return <BooleanFilterControl {...props} />;
		case "text":
			return <TextFilterControl {...props} />;
		case "range":
			return <RangeFilterControl {...props} />;
		case "date-range":
			return <DateRangeFilterControl {...props} includeTime={false} />;
		case "datetime-range":
			return <DateRangeFilterControl {...props} includeTime={true} />;
		case "select":
		case "multiselect":
		case "tags":
		default:
			return <DiscreteFilterControl {...props} />;
	}
}

/* -------------------------------------------------------------------------- */
/* 1. Discrete (select / multiselect / tags)                                  */
/* -------------------------------------------------------------------------- */
function DiscreteFilterControl({
	def,
	resolvedType,
	value,
	options,
	layout,
	showCounts,
	isUnsupportedFormula,
	supportsAll = false,
	modeCaps,
	reorderable = false,
	onChange,
}: FilterControlProps) {
	const t = getMessages();
	const isMulti =
		resolvedType === "multiselect" ||
		(resolvedType === "tags" && def.multi !== false);
	const showAll = modeCaps ? modeCaps.showAll : options.length > 1;
	const allDisabled = modeCaps ? modeCaps.allWouldYieldZero : false;
	const showNot = modeCaps ? modeCaps.showNot : true;
	const notWouldYieldZero = modeCaps ? modeCaps.notWouldYieldZero : false;
	const canUseAll = isMulti && supportsAll && (showAll || value?.match === "all");
	const [isOpen, setIsOpen] = useState(false);
	const [search, setSearch] = useState("");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);

	const selectedValues = value?.values ?? [];
	const isActive = selectedValues.length > 0;
	const matchMode: MatchMode = canUseAll ? (value?.match ?? def.match ?? "any") : "any";
	const exclude = Boolean(value?.exclude);

	useEffect(() => {
		if (isOpen) {
			window.requestAnimationFrame(() => searchRef.current?.focus());
		} else {
			setSearch("");
		}
	}, [isOpen]);

	const filteredOptions = useMemo(() => {
		const q = search.trim().toLowerCase();
		const base = q
			? options.filter((o) => o.label.toLowerCase().includes(q))
			: options;
		if (!isMulti) return base;
		// Pin selected options to the top while preserving alphabetical / custom order within each group
		const selected: FacetOption[] = [];
		const unselected: FacetOption[] = [];
		for (const opt of base) {
			if (opt.selected) selected.push(opt);
			else unselected.push(opt);
		}
		return [...selected, ...unselected];
	}, [options, search, isMulti]);

	const selectedGroupCount = useMemo(
		() => (isMulti ? filteredOptions.filter((o) => o.selected).length : 0),
		[filteredOptions, isMulti]
	);

	const toggleOption = (optVal: string) => {
		if (!isMulti) {
			if (selectedValues.length === 1 && selectedValues[0] === optVal) {
				onChange(undefined);
			} else {
				onChange({ values: [optVal], match: "any", exclude });
			}
			setIsOpen(false);
			return;
		}

		const nextSet = new Set(selectedValues);
		if (nextSet.has(optVal)) {
			nextSet.delete(optVal);
		} else {
			nextSet.add(optVal);
		}
		const nextArr = Array.from(nextSet);
		if (nextArr.length === 0) {
			onChange(undefined);
		} else {
			onChange({ values: nextArr, match: matchMode, exclude });
		}
	};

	const setMatchMode = (nextMatch: MatchMode) => {
		if (selectedValues.length === 0) return;
		onChange({ values: selectedValues, match: nextMatch, exclude });
	};

	const toggleExclude = () => {
		if (selectedValues.length === 0) return;
		onChange({ values: selectedValues, match: matchMode, exclude: !exclude });
	};

	const handleClear = (e: React.MouseEvent) => {
		e.stopPropagation();
		onChange(undefined);
	};

	const summaryText = summarizeDiscreteValue(
		value,
		t.all,
		t.emptyOption,
		t.notEmptyOption
	);

	return (
		<div
			className={`bf-filter-item ${layout === "inputs" ? "bf-item-input" : "bf-item-pill"} ${isActive ? "bf-is-active" : ""} ${exclude && isActive ? "bf-is-exclude" : ""}`}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			{layout === "inputs" && (
				<span
					className="bf-input-label"
					title={reorderable ? t.dragFilterTooltip : undefined}
				>
					{def.label}:
				</span>
			)}
			<button
				ref={triggerRef}
				type="button"
				className={layout === "inputs" ? "bf-select-trigger" : "bf-pill-btn"}
				onClick={() => setIsOpen((prev) => !prev)}
				title={
					isUnsupportedFormula
						? t.formulaUnsupportedTitle
						: `${def.label}: ${summaryText}`
				}
			>
				{layout === "pills" ? (
					<span className="bf-pill-text">
						<span className="bf-pill-label">{def.label}:</span>{" "}
						<span className="bf-pill-value">{summaryText}</span>
					</span>
				) : (
					<span className="bf-select-value">{summaryText}</span>
				)}
				{isUnsupportedFormula && (
					<span className="bf-formula-badge" title={t.formulaBadgeTooltip}>
						ƒ
					</span>
				)}
				<span className="bf-caret" aria-hidden="true">
					▾
				</span>
			</button>

			{isActive && (
				<button
					type="button"
					className="bf-clear-btn"
					onClick={handleClear}
					aria-label={t.clearLabel(def.label)}
					title={t.clearLabel(def.label)}
				>
					✕
				</button>
			)}

			<Popover
				anchorEl={triggerRef.current}
				isOpen={isOpen}
				onClose={() => setIsOpen(false)}
				minWidth={240}
			>
				<div className="bf-popover-header">
					<input
						ref={searchRef}
						type="text"
						className="bf-popover-search"
						placeholder={t.searchPlaceholder(def.label)}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
					{(canUseAll || showNot || isActive) && (
						<div className="bf-popover-modes">
							{canUseAll && (
								<div className="bf-segmented-mini" title={t.matchLogicTooltip}>
									<button
										type="button"
										className={matchMode === "any" ? "is-selected" : ""}
										onClick={() => setMatchMode("any")}
									>
										ANY
									</button>
									<button
										type="button"
										className={matchMode === "all" ? "is-selected" : ""}
										disabled={allDisabled}
										title={allDisabled ? t.allZeroTooltip : undefined}
										onClick={() => setMatchMode("all")}
									>
										ALL
									</button>
								</div>
							)}
							{showNot && (
								<button
									type="button"
									className={`bf-mode-toggle ${exclude ? "is-exclude" : ""}`}
									onClick={toggleExclude}
									disabled={!isActive || (!exclude && notWouldYieldZero)}
									title={
										!exclude && notWouldYieldZero
											? t.excludeZeroTooltip
											: t.excludeTooltip
									}
								>
									NOT
								</button>
							)}
							{isActive && (
								<button
									type="button"
									className="bf-link-clear"
									onClick={() => onChange(undefined)}
								>
									{t.clear}
								</button>
							)}
						</div>
					)}
				</div>

				{isUnsupportedFormula && filteredOptions.length === 0 ? (
					<div className="bf-popover-notice">
						<strong>{def.property}</strong> {t.formulaNoticePrefix}
						<br />
						<em>{t.formulaNoticeBody}</em> {t.formulaNoticeOr}{" "}
						<code>options: [...]</code> {t.formulaNoticeSuffix}
					</div>
				) : filteredOptions.length === 0 ? (
					<div className="bf-popover-empty">{t.noMatchingOptions}</div>
				) : (
					<div className="bf-popover-list" role="listbox">
						{filteredOptions.map((opt, idx) => {
							const isDisabledZero =
								opt.count === 0 && !opt.selected && !isUnsupportedFormula;
							const showDividerBefore =
								isMulti &&
								selectedGroupCount > 0 &&
								idx === selectedGroupCount;
							return (
								<React.Fragment key={opt.value}>
									{showDividerBefore && (
										<div className="bf-option-divider" role="separator" />
									)}
									<button
										type="button"
										role="option"
										aria-selected={opt.selected}
										disabled={isDisabledZero}
										className={`bf-option-row ${opt.selected ? "is-selected" : ""} ${isDisabledZero ? "is-zero" : ""}`}
										onClick={() => toggleOption(opt.value)}
									>
										{isMulti && (
											<span className={`bf-checkbox ${opt.selected ? "is-checked" : ""}`}>
												{opt.selected ? "✓" : ""}
											</span>
										)}
										<span className="bf-option-label">{opt.label}</span>
										{showCounts && (
											<span className="bf-option-count">{opt.count}</span>
										)}
									</button>
								</React.Fragment>
							);
						})}
					</div>
				)}
			</Popover>
		</div>
	);
}

/* -------------------------------------------------------------------------- */
/* 2. Text (Type-ahead with debounce, focus restoration & hybrid suggestions) */
/* -------------------------------------------------------------------------- */
function renderHighlightedText(
	text: string,
	ranges: Array<[number, number]>
): React.ReactNode {
	if (!ranges || ranges.length === 0) return text;
	const parts: React.ReactNode[] = [];
	let cursor = 0;
	for (let i = 0; i < ranges.length; i++) {
		const [start, end] = ranges[i];
		if (start > cursor) {
			parts.push(text.slice(cursor, start));
		}
		parts.push(
			<mark key={i} className="bf-match-hl">
				{text.slice(start, end)}
			</mark>
		);
		cursor = end;
	}
	if (cursor < text.length) {
		parts.push(text.slice(cursor));
	}
	return parts;
}

function TextFilterControl({
	blockUid,
	def,
	value,
	layout,
	showCounts,
	textDebounceMs,
	textCandidates = [],
	reorderable = false,
	onChange,
}: FilterControlProps) {
	const t = getMessages();
	const fieldId = `${blockUid}::${def.property}`;
	const [draft, setDraft] = useState(value?.query ?? "");
	const [operator, setOperator] = useState<TextOperator>(
		value?.operator ?? def.operator ?? "contains"
	);
	const [isOpen, setIsOpen] = useState(false);
	const [showInputPopover, setShowInputPopover] = useState(false);
	const [highlightedIdx, setHighlightedIdx] = useState(-1);

	const triggerRef = useRef<HTMLButtonElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const debounceRef = useRef<number | null>(null);
	const isFocusedRef = useRef(false);
	const isComposingRef = useRef(false);
	const draftRef = useRef(draft);
	draftRef.current = draft;

	const suggestions = useMemo(
		() => computeTextSuggestionsFromCandidates(textCandidates, draft, operator, 25),
		[textCandidates, draft, operator]
	);

	// Reset keyboard highlight whenever typed query or operator changes
	useEffect(() => {
		setHighlightedIdx(-1);
	}, [draft, operator]);

	// Sync external value (e.g. Reset or Preset) when not actively typing
	useEffect(() => {
		if (isFocusedRef.current || isComposingRef.current || debounceRef.current) return;
		const next = value?.query ?? "";
		if (next !== draftRef.current) {
			setDraft(next);
		}
		setOperator(value?.operator ?? def.operator ?? "contains");
	}, [value?.query, value?.operator, def.operator]);

	// Restore focus + caret after Live Preview remounts from block persistence
	useEffect(() => {
		if (layout !== "inputs") return;
		if (lastFocusedFieldId !== fieldId) return;
		if (Date.now() - lastFocusTimestamp > 2500) return;
		const input = inputRef.current;
		if (!input) return;

		const restore = () => {
			if (document.activeElement !== input) {
				try {
					input.focus({ preventScroll: true });
				} catch {
					input.focus();
				}
				if (lastSelectionStart !== null && lastSelectionEnd !== null) {
					try {
						input.setSelectionRange(lastSelectionStart, lastSelectionEnd);
					} catch {
						// ignore
					}
				}
			}
		};
		restore();
		const t1 = window.setTimeout(restore, 40);
		const t2 = window.setTimeout(restore, 140);
		return () => {
			window.clearTimeout(t1);
			window.clearTimeout(t2);
		};
	}, [fieldId, layout]);

	useEffect(() => {
		if (isOpen && layout === "pills") {
			window.requestAnimationFrame(() => inputRef.current?.focus());
		}
	}, [isOpen, layout]);

	useEffect(() => {
		return () => {
			if (debounceRef.current) window.clearTimeout(debounceRef.current);
		};
	}, []);

	const commit = useCallback(
		(nextText: string, nextOp: TextOperator, isTyping: boolean) => {
			const trimmed = nextText.trim();
			if (!trimmed) {
				onChange(undefined, isTyping);
			} else {
				onChange({ query: trimmed, operator: nextOp }, isTyping);
			}
		},
		[onChange]
	);

	const scheduleCommit = useCallback(
		(nextText: string, nextOp: TextOperator) => {
			if (debounceRef.current) window.clearTimeout(debounceRef.current);
			debounceRef.current = window.setTimeout(() => {
				debounceRef.current = null;
				commit(nextText, nextOp, true);
			}, textDebounceMs);
		},
		[commit, textDebounceMs]
	);

	const selectSuggestion = useCallback(
		(exactValue: string) => {
			if (debounceRef.current) {
				window.clearTimeout(debounceRef.current);
				debounceRef.current = null;
			}
			setDraft(exactValue);
			setOperator("equals");
			setHighlightedIdx(-1);
			commit(exactValue, "equals", false);
			setIsOpen(false);
			setShowInputPopover(false);
		},
		[commit]
	);

	const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const next = e.target.value;
		setDraft(next);
		if (layout === "inputs") {
			setShowInputPopover(next.trim().length > 0);
		}
		lastFocusedFieldId = fieldId;
		lastFocusTimestamp = Date.now();
		lastSelectionStart = e.target.selectionStart;
		lastSelectionEnd = e.target.selectionEnd;
		if (!isComposingRef.current) {
			scheduleCommit(next, operator);
		}
	};

	const handleBlur = () => {
		isFocusedRef.current = false;
		if (layout === "inputs") {
			setShowInputPopover(false);
		}
		if (debounceRef.current) {
			window.clearTimeout(debounceRef.current);
			debounceRef.current = null;
			commit(draftRef.current, operator, false);
		}
	};

	const handleClear = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (debounceRef.current) {
			window.clearTimeout(debounceRef.current);
			debounceRef.current = null;
		}
		setDraft("");
		setOperator(def.operator ?? "contains");
		setShowInputPopover(false);
		onChange(undefined, false);
	};

	const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		e.stopPropagation();
		const len = suggestions.items.length;

		if (e.key === "ArrowDown" && len > 0) {
			e.preventDefault();
			if (layout === "inputs" && !showInputPopover) setShowInputPopover(true);
			setHighlightedIdx((prev) => (prev < len - 1 ? prev + 1 : 0));
			return;
		}
		if (e.key === "ArrowUp" && len > 0) {
			e.preventDefault();
			setHighlightedIdx((prev) => (prev > 0 ? prev - 1 : -1));
			return;
		}
		if (e.key === "Enter") {
			e.preventDefault();
			if (highlightedIdx >= 0 && suggestions.items[highlightedIdx]) {
				selectSuggestion(suggestions.items[highlightedIdx].value);
				return;
			}
			if (debounceRef.current) {
				window.clearTimeout(debounceRef.current);
				debounceRef.current = null;
			}
			commit(draftRef.current, operator, false);
			setIsOpen(false);
			setShowInputPopover(false);
			return;
		}
		if (e.key === "Escape") {
			if (layout === "inputs") {
				if (showInputPopover) {
					setShowInputPopover(false);
				} else {
					setDraft("");
					setOperator(def.operator ?? "contains");
					commit("", def.operator ?? "contains", false);
				}
			} else {
				setIsOpen(false);
			}
		}
	};

	const hasAnyRepeatedCount = useMemo(
		() => suggestions.items.some((it) => it.count > 1),
		[suggestions.items]
	);

	const renderSuggestionsList = () => {
		if (!draft.trim()) return null;
		if (suggestions.items.length === 0) {
			return (
				<div className="bf-text-suggestions">
					<div className="bf-popover-empty">{t.noMatchingOptions}</div>
				</div>
			);
		}
		return (
			<div className="bf-text-suggestions" role="listbox">
				{suggestions.isFuzzyFallback && (
					<div className="bf-text-suggestions-header">
						{t.textSuggestionsFuzzyHeader}
					</div>
				)}
				<div className="bf-text-suggestions-list">
					{suggestions.items.map((item, idx) => (
						<button
							key={item.value}
							type="button"
							role="option"
							aria-selected={idx === highlightedIdx}
							className={`bf-option-row bf-text-suggestion-row ${idx === highlightedIdx ? "is-highlighted" : ""}`}
							onMouseDown={(e) => e.preventDefault()}
							onMouseEnter={() => setHighlightedIdx(idx)}
							onClick={() => selectSuggestion(item.value)}
						>
							<span className="bf-option-label">
								{renderHighlightedText(item.value, item.matchRanges)}
							</span>
							{showCounts && hasAnyRepeatedCount && (
								<span className="bf-option-count">{item.count}</span>
							)}
						</button>
					))}
				</div>
				{suggestions.totalMatches > suggestions.items.length && (
					<div className="bf-text-suggestions-footer">
						{t.textSuggestionsMore(
							suggestions.items.length,
							suggestions.totalMatches
						)}
					</div>
				)}
			</div>
		);
	};

	const isActive = Boolean(draft.trim());

	if (layout === "inputs") {
		return (
			<div
				className={`bf-filter-item bf-item-input ${isActive ? "bf-is-active" : ""}`}
				onMouseDown={(e) => e.stopPropagation()}
				onClick={(e) => e.stopPropagation()}
			>
				<span
					className="bf-input-label"
					title={reorderable ? t.dragFilterTooltip : undefined}
				>
					{def.label}:
				</span>
				<input
					ref={inputRef}
					type="text"
					className="bf-text-input"
					value={draft}
					placeholder={def.placeholder ?? t.searchPlaceholder(def.label)}
					onChange={handleInputChange}
					onFocus={() => {
						isFocusedRef.current = true;
						lastFocusedFieldId = fieldId;
						lastFocusTimestamp = Date.now();
						if (draft.trim()) setShowInputPopover(true);
					}}
					onBlur={handleBlur}
					onCompositionStart={() => {
						isComposingRef.current = true;
					}}
					onCompositionEnd={(e) => {
						isComposingRef.current = false;
						const next = (e.target as HTMLInputElement).value;
						setDraft(next);
						scheduleCommit(next, operator);
					}}
					onKeyDown={handleKeyDown}
				/>
				{isActive && (
					<button
						type="button"
						className="bf-clear-btn"
						onClick={handleClear}
						title={t.clearLabel(def.label)}
					>
						✕
					</button>
				)}
				<Popover
					anchorEl={inputRef.current}
					isOpen={showInputPopover && isActive && textCandidates.length > 0}
					onClose={() => setShowInputPopover(false)}
					minWidth={240}
				>
					{renderSuggestionsList()}
				</Popover>
			</div>
		);
	}

	// Pills layout: compact pill opening a quick text popover with live hybrid suggestions
	const displayVal = isActive
		? draft.trim().length > 22
			? `${draft.trim().slice(0, 22)}…`
			: draft.trim()
		: t.all;

	return (
		<div
			className={`bf-filter-item bf-item-pill ${isActive ? "bf-is-active" : ""}`}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			<button
				ref={triggerRef}
				type="button"
				className="bf-pill-btn"
				onClick={() => setIsOpen((p) => !p)}
			>
				<span className="bf-pill-text">
					<span className="bf-pill-label">{def.label}:</span>{" "}
					<span className="bf-pill-value">{displayVal}</span>
				</span>
				<span className="bf-caret" aria-hidden="true">
					▾
				</span>
			</button>
			{isActive && (
				<button
					type="button"
					className="bf-clear-btn"
					onClick={handleClear}
					title={t.clearLabel(def.label)}
				>
					✕
				</button>
			)}
			<Popover
				anchorEl={triggerRef.current}
				isOpen={isOpen}
				onClose={() => setIsOpen(false)}
				minWidth={260}
			>
				<div className="bf-popover-body">
					<input
						ref={inputRef}
						type="text"
						className="bf-popover-search"
						placeholder={def.placeholder ?? t.filterPlaceholder(def.label)}
						value={draft}
						onChange={handleInputChange}
						onFocus={() => {
							isFocusedRef.current = true;
						}}
						onBlur={handleBlur}
						onKeyDown={handleKeyDown}
					/>
					<div className="bf-popover-row-inline">
						<span className="bf-micro-label">{t.operatorLabel}</span>
						<select
							className="bf-mini-select"
							value={operator}
							onChange={(e) => {
								const nextOp = e.target.value as TextOperator;
								setOperator(nextOp);
								if (draft.trim()) commit(draft, nextOp, false);
							}}
						>
							<option value="contains">{t.opContains}</option>
							<option value="startsWith">{t.opStartsWith}</option>
							<option value="endsWith">{t.opEndsWith}</option>
							<option value="equals">{t.opEquals}</option>
						</select>
					</div>
					{textCandidates.length > 0 && renderSuggestionsList()}
				</div>
			</Popover>
		</div>
	);
}

/* -------------------------------------------------------------------------- */
/* 3. Boolean tri-state (All / Yes / No)                                      */
/* -------------------------------------------------------------------------- */
function BooleanFilterControl({
	def,
	value,
	layout,
	reorderable = false,
	onChange,
}: FilterControlProps) {
	const t = getMessages();
	const current = value?.bool ?? "all";
	const isActive = current !== "all";
	const labelFor = (opt: "all" | "yes" | "no") =>
		opt === "all" ? t.all : opt === "yes" ? t.yes : t.no;

	const cycle = () => {
		if (current === "all") onChange({ bool: "yes" });
		else if (current === "yes") onChange({ bool: "no" });
		else onChange(undefined);
	};

	if (layout === "inputs") {
		return (
			<div
				className={`bf-filter-item bf-item-input ${isActive ? "bf-is-active" : ""}`}
				onMouseDown={(e) => e.stopPropagation()}
				onClick={(e) => e.stopPropagation()}
			>
				<span
					className="bf-input-label"
					title={reorderable ? t.dragFilterTooltip : undefined}
				>
					{def.label}:
				</span>
				<div className="bf-segmented">
					{(["all", "yes", "no"] as const).map((opt) => (
						<button
							key={opt}
							type="button"
							className={current === opt ? "is-selected" : ""}
							onClick={() =>
								onChange(opt === "all" ? undefined : { bool: opt })
							}
						>
							{opt === "all"
								? t.all.charAt(0).toUpperCase() + t.all.slice(1)
								: opt === "yes"
									? t.yes
									: t.no}
						</button>
					))}
				</div>
			</div>
		);
	}

	return (
		<div
			className={`bf-filter-item bf-item-pill ${isActive ? "bf-is-active" : ""}`}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			<button
				type="button"
				className="bf-pill-btn"
				onClick={cycle}
				title={t.booleanCycleTooltip}
			>
				<span className="bf-pill-text">
					<span className="bf-pill-label">{def.label}:</span>{" "}
					<span className="bf-pill-value">{labelFor(current)}</span>
				</span>
			</button>
			{isActive && (
				<button
					type="button"
					className="bf-clear-btn"
					onClick={(e) => {
						e.stopPropagation();
						onChange(undefined);
					}}
					title={t.clearLabel(def.label)}
				>
					✕
				</button>
			)}
		</div>
	);
}

/* -------------------------------------------------------------------------- */
/* 4. Numeric Range                                                           */
/* -------------------------------------------------------------------------- */
function RangeFilterControl({
	def,
	value,
	layout,
	reorderable = false,
	onChange,
}: FilterControlProps) {
	const t = getMessages();
	const [isOpen, setIsOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const minVal = value?.min;
	const maxVal = value?.max;
	const isActive = minVal !== undefined || maxVal !== undefined;

	const updateBounds = (nextMinStr: string, nextMaxStr: string) => {
		const nextMin = nextMinStr.trim() === "" ? undefined : Number(nextMinStr);
		const nextMax = nextMaxStr.trim() === "" ? undefined : Number(nextMaxStr);
		const validMin = nextMin !== undefined && !Number.isNaN(nextMin) ? nextMin : undefined;
		const validMax = nextMax !== undefined && !Number.isNaN(nextMax) ? nextMax : undefined;
		if (validMin === undefined && validMax === undefined) {
			onChange(undefined);
		} else {
			onChange({ min: validMin, max: validMax });
		}
	};

	const summary = !isActive
		? t.all
		: minVal !== undefined && maxVal !== undefined
			? `${minVal}–${maxVal}`
			: minVal !== undefined
				? `≥ ${minVal}`
				: `≤ ${maxVal}`;

	if (layout === "inputs") {
		return (
			<div
				className={`bf-filter-item bf-item-input ${isActive ? "bf-is-active" : ""}`}
				onMouseDown={(e) => e.stopPropagation()}
				onClick={(e) => e.stopPropagation()}
			>
				<span
					className="bf-input-label"
					title={reorderable ? t.dragFilterTooltip : undefined}
				>
					{def.label}:
				</span>
				<input
					type="number"
					className="bf-num-input"
					placeholder={t.minPlaceholder}
					value={minVal ?? ""}
					onChange={(e) => updateBounds(e.target.value, maxVal !== undefined ? String(maxVal) : "")}
					onKeyDown={(e) => e.stopPropagation()}
				/>
				<span className="bf-range-sep">–</span>
				<input
					type="number"
					className="bf-num-input"
					placeholder={t.maxPlaceholder}
					value={maxVal ?? ""}
					onChange={(e) => updateBounds(minVal !== undefined ? String(minVal) : "", e.target.value)}
					onKeyDown={(e) => e.stopPropagation()}
				/>
				{isActive && (
					<button
						type="button"
						className="bf-clear-btn"
						onClick={() => onChange(undefined)}
						title={t.clearLabel(def.label)}
					>
						✕
					</button>
				)}
			</div>
		);
	}

	return (
		<div
			className={`bf-filter-item bf-item-pill ${isActive ? "bf-is-active" : ""}`}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			<button
				ref={triggerRef}
				type="button"
				className="bf-pill-btn"
				onClick={() => setIsOpen((p) => !p)}
			>
				<span className="bf-pill-text">
					<span className="bf-pill-label">{def.label}:</span>{" "}
					<span className="bf-pill-value">{summary}</span>
				</span>
				<span className="bf-caret" aria-hidden="true">
					▾
				</span>
			</button>
			{isActive && (
				<button
					type="button"
					className="bf-clear-btn"
					onClick={(e) => {
						e.stopPropagation();
						onChange(undefined);
					}}
					title={t.clearLabel(def.label)}
				>
					✕
				</button>
			)}
			<Popover
				anchorEl={triggerRef.current}
				isOpen={isOpen}
				onClose={() => setIsOpen(false)}
				minWidth={210}
			>
				<div className="bf-popover-body">
					<div className="bf-popover-row-inline">
						<label className="bf-micro-label">{t.minLabel}</label>
						<input
							type="number"
							className="bf-num-input bf-num-full"
							value={minVal ?? ""}
							onChange={(e) =>
								updateBounds(e.target.value, maxVal !== undefined ? String(maxVal) : "")
							}
						/>
					</div>
					<div className="bf-popover-row-inline">
						<label className="bf-micro-label">{t.maxLabel}</label>
						<input
							type="number"
							className="bf-num-input bf-num-full"
							value={maxVal ?? ""}
							onChange={(e) =>
								updateBounds(minVal !== undefined ? String(minVal) : "", e.target.value)
							}
						/>
					</div>
				</div>
			</Popover>
		</div>
	);
}

/* -------------------------------------------------------------------------- */
/* 5. Date & Datetime Range                                                   */
/* -------------------------------------------------------------------------- */
function toLocalDateTimeInput(d: Date): string {
	const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toLocalDateInput(d: Date): string {
	const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDateSummaryBound(raw: string, includeTime: boolean): string {
	if (!includeTime) return raw.slice(0, 10);
	return raw.replace("T", " ").slice(0, 16);
}

function DateRangeFilterControl({
	def,
	value,
	layout,
	includeTime,
	reorderable = false,
	onChange,
}: FilterControlProps & { includeTime: boolean }) {
	const t = getMessages();
	const [isOpen, setIsOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const fromVal = value?.from ?? "";
	const toVal = value?.to ?? "";
	const isActive = Boolean(fromVal || toVal);

	const updateDates = (nextFrom: string, nextTo: string) => {
		const f = nextFrom.trim() || undefined;
		const tBound = nextTo.trim() || undefined;
		if (!f && !tBound) onChange(undefined);
		else onChange({ from: f, to: tBound });
	};

	const applyRelative = (msBack: number) => {
		const now = new Date();
		const past = new Date(now.getTime() - msBack);
		if (includeTime) {
			updateDates(toLocalDateTimeInput(past), toLocalDateTimeInput(now));
		} else {
			updateDates(toLocalDateInput(past), toLocalDateInput(now));
		}
	};

	const applyToday = () => {
		const now = new Date();
		const day = toLocalDateInput(now);
		if (includeTime) {
			updateDates(`${day}T00:00`, `${day}T23:59`);
		} else {
			updateDates(day, day);
		}
	};

	const summary = !isActive
		? t.all
		: fromVal && toVal
			? `${formatDateSummaryBound(fromVal, includeTime)} → ${formatDateSummaryBound(toVal, includeTime)}`
			: fromVal
				? `≥ ${formatDateSummaryBound(fromVal, includeTime)}`
				: `≤ ${formatDateSummaryBound(toVal, includeTime)}`;

	return (
		<div
			className={`bf-filter-item ${layout === "inputs" ? "bf-item-input" : "bf-item-pill"} ${isActive ? "bf-is-active" : ""}`}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			{layout === "inputs" && (
				<span
					className="bf-input-label"
					title={reorderable ? t.dragFilterTooltip : undefined}
				>
					{def.label}:
				</span>
			)}
			<button
				ref={triggerRef}
				type="button"
				className={layout === "inputs" ? "bf-select-trigger" : "bf-pill-btn"}
				onClick={() => setIsOpen((p) => !p)}
				title={`${def.label}: ${summary}`}
			>
				{layout === "pills" ? (
					<span className="bf-pill-text">
						<span className="bf-pill-label">{def.label}:</span>{" "}
						<span className="bf-pill-value">{summary}</span>
					</span>
				) : (
					<span className="bf-select-value">{summary}</span>
				)}
				<span className="bf-caret" aria-hidden="true">
					▾
				</span>
			</button>
			{isActive && (
				<button
					type="button"
					className="bf-clear-btn"
					onClick={(e) => {
						e.stopPropagation();
						onChange(undefined);
					}}
					title={t.clearLabel(def.label)}
				>
					✕
				</button>
			)}
			<Popover
				anchorEl={triggerRef.current}
				isOpen={isOpen}
				onClose={() => setIsOpen(false)}
				minWidth={includeTime ? 275 : 240}
			>
				<div className="bf-popover-body">
					<div className="bf-popover-row-inline">
						<label className="bf-micro-label">{t.fromLabel}</label>
						<input
							type={includeTime ? "datetime-local" : "date"}
							className="bf-date-input"
							value={fromVal}
							onChange={(e) => updateDates(e.target.value, toVal)}
						/>
					</div>
					<div className="bf-popover-row-inline">
						<label className="bf-micro-label">{t.toLabel}</label>
						<input
							type={includeTime ? "datetime-local" : "date"}
							className="bf-date-input"
							value={toVal}
							onChange={(e) => updateDates(fromVal, e.target.value)}
						/>
					</div>
					<div className="bf-date-presets">
						{includeTime && (
							<button type="button" onClick={() => applyRelative(3_600_000)}>
								{t.preset1h}
							</button>
						)}
						<button type="button" onClick={applyToday}>
							{t.presetToday}
						</button>
						<button type="button" onClick={() => applyRelative(7 * 86_400_000)}>
							{t.preset7d}
						</button>
						<button type="button" onClick={() => applyRelative(30 * 86_400_000)}>
							{t.preset30d}
						</button>
						{!includeTime && (
							<button type="button" onClick={() => applyRelative(365 * 86_400_000)}>
								{t.preset1y}
							</button>
						)}
					</div>
				</div>
			</Popover>
		</div>
	);
}
