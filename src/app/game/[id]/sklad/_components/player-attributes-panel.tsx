"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";
import { Button } from "~/components/ui/button";
import { PotentialStars } from "~/components/ui/potential-stars";
import type { AttributeId, Position } from "~/engine/attributes";
import { ATTRIBUTE_GROUPS } from "../../_components/attribute-groups";

const MAX_VALUE = 99.9;

/** Modal with the 18 attributes of one player in 5 groups; knows nothing about the game. */
export function PlayerAttributesPanel({
	name,
	position,
	values,
	gains,
	potentialStars = null,
	onClose,
}: {
	name: string;
	position: Position;
	values: Record<AttributeId, number>;
	/** Season paid-training gains in attribute points; optional, the panel stays game-agnostic. */
	gains?: Partial<Record<AttributeId, number>>;
	/** Potential of a prospect as 1-5 stars; null = not shown. */
	potentialStars?: number | null;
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
			className="bg-overlay/60 fixed inset-0 z-50 flex items-center justify-center p-4"
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
			role="presentation"
		>
			<div
				aria-labelledby={titleId}
				aria-modal="true"
				className="bg-surface text-foreground ring-border max-h-full w-full max-w-md overflow-y-auto rounded-lg p-4 ring-1"
				role="dialog"
			>
				<div className="mb-3 flex items-start justify-between gap-3">
					<div>
						<h2 className="text-lg font-bold" id={titleId}>
							{t("title", { name })}
						</h2>
						<div className="text-muted-foreground text-sm">
							{tl(`position.${position}`)}{" "}
							<PotentialStars stars={potentialStars} />
						</div>
					</div>
					<Button
						onClick={onClose}
						ref={closeRef}
						size="sm"
						type="button"
						variant="secondary"
					>
						{t("close")}
					</Button>
				</div>
				<div className="flex flex-col gap-4">
					{ATTRIBUTE_GROUPS.map((group) => (
						<section key={group.id}>
							<h3 className="text-muted-foreground mb-1 text-sm font-bold">
								{t(`group.${group.id}`)}
							</h3>
							<ul className="flex flex-col gap-1">
								{group.attributes.map((id) => {
									const value = values[id];
									const gain = gains?.[id];
									return (
										<li
											className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-sm"
											key={id}
										>
											<span>{t(id)}</span>
											<span
												aria-hidden="true"
												className="bg-surface-muted h-2 overflow-hidden rounded"
											>
												<span
													className="bg-success block h-full rounded"
													style={{
														width: `${Math.min(100, Math.max(0, (value / MAX_VALUE) * 100))}%`,
													}}
												/>
											</span>
											<span
												className={`text-right font-semibold tabular-nums ${gain ? "text-success" : ""}`}
												title={
													gain
														? t("trainedGain", { gain: fmt(gain) })
														: undefined
												}
											>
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
