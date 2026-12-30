import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface InfoTooltipProps {
	id: string;
	text: string;
	className?: string;
}

/**
 * Instant, viewport- and modal-clamped info tooltip (`ⓘ`) rendered via portal
 * so it never gets clipped by overflow containers or triggers Obsidian's duplicate tooltip.
 */
export function InfoTooltip({ id, text, className = "" }: InfoTooltipProps) {
	const wrapRef = useRef<HTMLSpanElement>(null);
	const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

	const show = () => {
		const el = wrapRef.current;
		if (!el) return;
		const rect = el.getBoundingClientRect();
		const win = el.ownerDocument.defaultView ?? window;
		const tipWidth = Math.min(290, win.innerWidth - 24);
		const modalRect = el.closest(".modal")?.getBoundingClientRect();
		const minLeft = modalRect ? Math.max(12, modalRect.left + 12) : 12;
		const maxRight = modalRect
			? Math.min(win.innerWidth - 12, modalRect.right - 12)
			: win.innerWidth - 12;
		const idealLeft = rect.left + rect.width / 2 - tipWidth / 2;
		const left = Math.max(minLeft, Math.min(idealLeft, maxRight - tipWidth));
		const top = Math.min(rect.bottom + 7, win.innerHeight - 90);
		setPos({ left, top });
	};

	const hide = () => setPos(null);

	return (
		<span
			ref={wrapRef}
			className={`bf-cfg-info-wrap ${className}`.trim()}
			tabIndex={0}
			aria-describedby={id}
			onMouseEnter={show}
			onMouseLeave={hide}
			onFocus={show}
			onBlur={hide}
		>
			<span className="bf-cfg-info-icon" aria-hidden="true">
				ⓘ
			</span>
			{pos &&
				createPortal(
					<span
						id={id}
						className="bf-tooltip-bubble is-visible"
						role="tooltip"
						style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
					>
						{text}
					</span>,
					wrapRef.current?.ownerDocument.body ?? document.body
				)}
		</span>
	);
}
