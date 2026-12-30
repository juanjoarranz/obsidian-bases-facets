import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface PopoverProps {
	anchorEl: HTMLElement | null;
	isOpen: boolean;
	onClose: () => void;
	children: React.ReactNode;
	minWidth?: number;
}

/**
 * Floating popover portaled to document.body so it never clips inside scroll containers
 * and never triggers Live Preview code-block editing when clicked.
 */
export function Popover({
	anchorEl,
	isOpen,
	onClose,
	children,
	minWidth = 220,
}: PopoverProps) {
	const popoverRef = useRef<HTMLDivElement>(null);
	const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number }>({
		top: 0,
		left: 0,
		maxHeight: 340,
	});

	useLayoutEffect(() => {
		if (!isOpen || !anchorEl) return;

		const updatePosition = () => {
			const rect = anchorEl.getBoundingClientRect();
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			const popW = Math.max(minWidth, popoverRef.current?.offsetWidth ?? minWidth);
			const spaceBelow = vh - rect.bottom - 12;
			const spaceAbove = rect.top - 12;

			let left = rect.left;
			if (left + popW > vw - 12) {
				left = Math.max(12, vw - popW - 12);
			}

			let top = rect.bottom + 4;
			let maxHeight = Math.min(360, Math.max(180, spaceBelow));

			if (spaceBelow < 180 && spaceAbove > spaceBelow) {
				const estH = Math.min(320, popoverRef.current?.offsetHeight ?? 260);
				top = Math.max(12, rect.top - estH - 4);
				maxHeight = Math.min(360, Math.max(180, spaceAbove));
			}

			setPos({ top, left, maxHeight });
		};

		updatePosition();
		window.addEventListener("resize", updatePosition);
		window.addEventListener("scroll", updatePosition, true);
		return () => {
			window.removeEventListener("resize", updatePosition);
			window.removeEventListener("scroll", updatePosition, true);
		};
	}, [isOpen, anchorEl, minWidth]);

	useEffect(() => {
		if (!isOpen) return;

		const handleMouseDown = (e: MouseEvent) => {
			const target = e.target as Node;
			if (
				popoverRef.current?.contains(target) ||
				anchorEl?.contains(target)
			) {
				return;
			}
			onClose();
		};

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				onClose();
			}
		};

		document.addEventListener("mousedown", handleMouseDown, true);
		document.addEventListener("keydown", handleKeyDown, true);
		return () => {
			document.removeEventListener("mousedown", handleMouseDown, true);
			document.removeEventListener("keydown", handleKeyDown, true);
		};
	}, [isOpen, anchorEl, onClose]);

	if (!isOpen || !anchorEl) return null;

	return createPortal(
		<div
			ref={popoverRef}
			className="bf-popover"
			style={{
				top: `${pos.top}px`,
				left: `${pos.left}px`,
				minWidth: `${minWidth}px`,
				maxHeight: `${pos.maxHeight}px`,
			}}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			{children}
		</div>,
		document.body
	);
}
