"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";

import type { AttributeId, Position } from "~/engine/attributes";

/** Display groups: the order of the sections and of the rows inside them. */
const GROUPS = [
	{
		id: "attack",
		attributes: ["finishing", "shooting", "penalties", "heading"],
	},
	{ id: "creativity", attributes: ["passing", "keyPassing", "dribbling"] },
	{
		id: "defense",
		attributes: ["tackling", "interceptions", "duels", "marking"],
	},
	{
		id: "goalkeeping",
		attributes: ["shotStopping", "penaltySaving", "sweeping"],
	},
	{
		id: "physical",
		attributes: ["pace", "stamina", "discipline", "injuryProneness"],
	},
] as const satisfies readonly {
	id: string;
	attributes: readonly AttributeId[];
}[];

const MAX_VALUE = 99.9;

/** Modal with the 18 attributes of one player in 5 groups; knows nothing about the game. */
export function PlayerAttributesPanel({
	name,
	position,
	values,
	onClose,
}: {
	name: string;
	position: Position;
	values: Record<AttributeId, number>;
	onClose: () => void;
}) {
	const t = useTranslations("attributes");
	const tl = useTranslations("labels");
	const format = useFormatter();
	const titleId = useId();
	const closeRef = useRef<HTMLButtonElement>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	// Focus the panel on open, give it back to the opener on close.
	useEffect(() => {
		const opener = document.activeElement;
		closeRef.current?.focus();
		return () => {
			if (opener instanceof HTMLElement) opener.focus();
		};
	}, []);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onCloseRef.current();
			// The close button is the only focusable element: keep the focus inside.
			if (e.key === "Tab") {
				e.preventDefault();
				closeRef.current?.focus();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	const fmt = (x: number) =>
		format.number(Math.round(x * 10) / 10, {
			minimumFractionDigits: 1,
			maximumFractionDigits: 1,
		});

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: mouse-only backdrop; Esc closes from the keyboard
		<div
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
			role="presentation"
		>
			<div
				aria-labelledby={titleId}
				aria-modal="true"
				className="max-h-full w-full max-w-md overflow-y-auto rounded-lg bg-[#0b3d1f] p-4 text-white ring-1 ring-white/20"
				role="dialog"
			>
				<div className="mb-3 flex items-start justify-between gap-3">
					<div>
						<h2 className="text-lg font-bold" id={titleId}>
							{t("title", { name })}
						</h2>
						<div className="text-sm text-green-200">
							{tl(`position.${position}`)}
						</div>
					</div>
					<button
						className="rounded bg-white/15 px-3 py-1 text-sm font-semibold hover:bg-white/25"
						onClick={onClose}
						ref={closeRef}
						type="button"
					>
						{t("close")}
					</button>
				</div>
				<div className="flex flex-col gap-4">
					{GROUPS.map((group) => (
						<section key={group.id}>
							<h3 className="mb-1 text-sm font-bold text-green-200">
								{t(`group.${group.id}`)}
							</h3>
							<ul className="flex flex-col gap-1">
								{group.attributes.map((id) => {
									const value = values[id];
									return (
										<li
											className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-sm"
											key={id}
										>
											<span>{t(id)}</span>
											<span
												aria-hidden="true"
												className="h-2 overflow-hidden rounded bg-black/40"
											>
												<span
													className="block h-full rounded bg-green-400"
													style={{
														width: `${Math.min(100, Math.max(0, (value / MAX_VALUE) * 100))}%`,
													}}
												/>
											</span>
											<span className="text-right font-semibold tabular-nums">
												{fmt(value)}
											</span>
										</li>
									);
								})}
							</ul>
						</section>
					))}
				</div>
			</div>
		</div>
	);
}
