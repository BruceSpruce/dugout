"use client";

import {
	type FocusEvent,
	type PointerEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

import { hintPosition } from "./hint-position";

/** Mark of a label that has an explanation. */
export const HINT_MARK =
	"decoration-muted-foreground underline decoration-dotted underline-offset-4";

/** The bubble, in <body> so that a scrolling table does not cut it off. */
function Bubble({
	anchor,
	text,
}: {
	anchor: RefObject<HTMLButtonElement | null>;
	text: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another text has another size
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node || !anchor.current) return;
		const { left, top } = hintPosition(
			anchor.current.getBoundingClientRect(),
			{ width: node.offsetWidth, height: node.offsetHeight },
			document.documentElement.clientWidth,
		);
		node.style.left = `${left}px`;
		node.style.top = `${top}px`;
	}, [anchor, text]);
	return createPortal(
		<div
			aria-hidden="true"
			className="bg-foreground text-background pointer-events-none fixed top-0 left-0 z-50 w-max max-w-64 rounded-md px-2.5 py-1.5 text-left text-sm font-normal shadow-lg"
			data-hint=""
			ref={ref}
		>
			{text}
		</div>,
		document.body,
	);
}

/**
 * An explanation of a button: shown under the mouse, on keyboard focus and after a tap; hidden when
 * the pointer or the focus leaves, on Escape, on scrolling and on a tap elsewhere. Spread `props` on
 * the button and render `element` inside it. Without a text both are empty.
 */
export function useHint(text: string | undefined) {
	const id = useId();
	const anchor = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	const hide = useCallback(() => setOpen(false), []);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") hide();
		};
		const onPointerDown = (e: Event) => {
			if (!anchor.current?.contains(e.target as Node)) hide();
		};
		document.addEventListener("keydown", onKey);
		document.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		return () => {
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
		};
	}, [open, hide]);

	if (text === undefined) return { props: {}, show: undefined, element: null };
	const show = () => setOpen(true);
	return {
		props: {
			"aria-describedby": id,
			onBlur: hide,
			onFocus: (e: FocusEvent<HTMLButtonElement>) => {
				if (e.currentTarget.matches(":focus-visible")) show();
			},
			// A finger enters and leaves with every tap: there the click shows the bubble.
			onPointerEnter: (e: PointerEvent) => {
				if (e.pointerType !== "touch") show();
			},
			onPointerLeave: (e: PointerEvent) => {
				if (e.pointerType !== "touch") hide();
			},
			ref: anchor,
		},
		/** For the click of the button (a tap). */
		show,
		element: (
			<>
				<span hidden id={id}>
					{text}
				</span>
				{open ? <Bubble anchor={anchor} text={text} /> : null}
			</>
		),
	};
}

/** `<th>` of a table without sorting; with `hint` its label explains itself. */
export function HintTh({
	className,
	hint,
	children,
}: {
	/** Cell classes (padding, alignment, weight). */
	className: string;
	hint?: string;
	children: ReactNode;
}) {
	const h = useHint(hint);
	return (
		<th className={className} scope="col">
			{hint === undefined ? (
				children
			) : (
				<button
					{...h.props}
					className="hover:text-foreground cursor-help font-[inherit] focus-visible:outline-2"
					onClick={h.show}
					type="button"
				>
					<span className={HINT_MARK}>{children}</span>
					{h.element}
				</button>
			)}
		</th>
	);
}
