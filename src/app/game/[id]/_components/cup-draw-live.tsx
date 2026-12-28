"use client";

// The cup draw window, opened on demand (round screen next to the match button, cup screen): the
// pots of the round (seeded and unseeded in the seeded rounds, else one pot) and the pairs. "Draw"
// pulls one ball per click, "Draw to the end" pulls the rest one by one (all at once with
// `prefers-reduced-motion`, or a second click), every drawn club leaves its pot. The result is the
// round's stored draw: the window only replays it.

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import type { CupId } from "~/engine/world-calendar";
import { cupKeyOf, cupRoundKey } from "~/i18n/labels";
import type { CupMatchView } from "~/server/game/round-screen";
import {
	ballInterval,
	drawBalls,
	isSeededRound,
	potContents,
} from "./cup-draw";
import { LeagueBadge } from "./league-badge";

export function CupDrawLive({
	cup,
	round,
	matches,
	userClubId,
	onClose,
	onDone,
}: {
	cup: CupId;
	round: number;
	matches: CupMatchView[];
	userClubId: number;
	onClose: () => void;
	/** Called once, when the last ball is drawn. */
	onDone?: () => void;
}) {
	const t = useTranslations("round.cup");
	const tl = useTranslations("career.league");
	const titleId = useId();
	const dialogRef = useRef<HTMLDivElement>(null);
	const drawRef = useRef<HTMLButtonElement>(null);
	const seeded = isSeededRound(cup, round);
	const balls = drawBalls(matches, seeded);
	const total = balls.length;
	const [drawn, setDrawn] = useState(0);
	// Draw to the end: ms per ball, fixed when it starts; null = not running.
	const [auto, setAuto] = useState<number | null>(null);
	const done = drawn >= total;

	// Draw to the end: one ball per interval until the pots are empty.
	useEffect(() => {
		if (auto === null || done) return;
		const id = setInterval(() => setDrawn((x) => Math.min(total, x + 1)), auto);
		return () => clearInterval(id);
	}, [auto, done, total]);

	const onDoneRef = useRef(onDone);
	onDoneRef.current = onDone;
	const reported = useRef(false);
	useEffect(() => {
		if (!done || reported.current) return;
		reported.current = true;
		onDoneRef.current?.();
	}, [done]);

	const drawOne = () => setDrawn((x) => Math.min(total, x + 1));
	const drawAll = () => {
		let reduced = false;
		try {
			reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
		} catch {
			// no matchMedia: animate
		}
		// A second click (or reduced motion) shows the rest at once.
		if (auto !== null || reduced) setDrawn(total);
		else setAuto(ballInterval(total - drawn));
	};

	// Focus "Draw" on open, give the focus back to the opener on close.
	useEffect(() => {
		const opener = document.activeElement;
		drawRef.current?.focus();
		return () => {
			if (opener instanceof HTMLElement) opener.focus();
		};
	}, []);

	const closeRef = useRef(onClose);
	closeRef.current = onClose;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") closeRef.current();
			// Keep the focus inside the dialog.
			if (e.key === "Tab") {
				const focusable = [
					...(dialogRef.current?.querySelectorAll<HTMLElement>(
						"button:not([disabled])",
					) ?? []),
				];
				const first = focusable[0];
				const last = focusable[focusable.length - 1];
				if (!first || !last) return;
				if (e.shiftKey && document.activeElement === first) {
					e.preventDefault();
					last.focus();
				} else if (!e.shiftKey && document.activeElement === last) {
					e.preventDefault();
					first.focus();
				}
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	// Screen-reader line: the latest ball and the user's pair once complete.
	const last = drawn > 0 ? balls[drawn - 1] : undefined;
	const ownPair = matches.find(
		(m, i) =>
			drawn > i * 2 + 1 &&
			(m.homeClubId === userClubId || m.awayClubId === userClubId),
	);
	const status = [
		last?.name ?? null,
		ownPair
			? t("draw.yourPairIs", { home: ownPair.home, away: ownPair.away })
			: null,
	]
		.filter(Boolean)
		.join(". ");

	const pots: { pot: 0 | 1; label: string }[] = seeded
		? [
				{ pot: 0, label: t("draw.seeded") },
				{ pot: 1, label: t("draw.unseeded") },
			]
		: [{ pot: 0, label: t("draw.pot") }];
	// The pairs reached so far (a pair with only its home ball shows "?" away).
	const shownPairs = Math.min(matches.length, Math.ceil(drawn / 2));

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
				className="bg-surface text-foreground ring-border flex max-h-full w-full max-w-4xl flex-col gap-3 overflow-y-auto rounded-lg p-4 ring-1"
				ref={dialogRef}
				role="dialog"
			>
				<div className="flex flex-wrap items-start justify-between gap-3">
					<h2 className="text-lg font-bold" id={titleId}>
						{t("draw.title", {
							cup: tl(cupKeyOf(cup)),
							round: t(cupRoundKey(cup, round)),
						})}
					</h2>
					<div className="flex flex-wrap gap-2">
						<Button
							disabled={done || auto !== null}
							onClick={drawOne}
							ref={drawRef}
							size="sm"
							type="button"
						>
							{t("draw.drawOne")}
						</Button>
						<Button
							disabled={done}
							onClick={drawAll}
							size="sm"
							type="button"
							variant="secondary"
						>
							{auto !== null ? t("draw.skip") : t("draw.drawAll")}
						</Button>
						<Button
							onClick={onClose}
							size="sm"
							type="button"
							variant="secondary"
						>
							{t("draw.close")}
						</Button>
					</div>
				</div>
				<p aria-live="polite" className="sr-only" role="status">
					{status}
				</p>
				<p className="text-muted-foreground text-sm tabular-nums">
					{t("draw.progress", { drawn, total })}
				</p>
				<div
					className={`grid gap-3 ${seeded ? "sm:grid-cols-2" : "grid-cols-1"}`}
				>
					{pots.map(({ pot, label }) => {
						const left = potContents(balls, drawn, pot);
						return (
							<section className="ring-border rounded-md p-2 ring-1" key={pot}>
								<h3 className="text-muted-foreground mb-1 text-xs font-bold uppercase">
									{label} ({left.length})
								</h3>
								{left.length === 0 ? (
									<p className="text-muted-foreground text-sm">
										{t("draw.potEmpty")}
									</p>
								) : (
									<ul className="flex max-h-40 flex-wrap gap-1 overflow-y-auto text-xs">
										{left.map((b) => (
											<li
												className={`bg-surface-muted rounded px-1.5 py-0.5 ${b.clubId === userClubId ? "font-bold" : ""}`}
												key={b.clubId}
											>
												{b.name}
												<LeagueBadge leagueApiId={b.leagueApiId} />
											</li>
										))}
									</ul>
								)}
							</section>
						);
					})}
				</div>
				{shownPairs > 0 ? (
					<ul className="text-sm">
						{matches.slice(0, shownPairs).map((m, i) => {
							const awayOut = drawn > i * 2 + 1;
							const own =
								m.homeClubId === userClubId || m.awayClubId === userClubId;
							return (
								<li
									className={`border-border grid grid-cols-[1fr_1.5rem_1fr] items-center gap-x-2 border-t px-1.5 py-1 ${own && awayOut ? "bg-highlight" : ""}`}
									key={m.fixtureId}
								>
									<span className="text-right">
										<LeagueBadge leagueApiId={m.homeLeagueApiId} />
										{m.home}
									</span>
									<span className="text-muted-foreground text-center">–</span>
									<span>
										{awayOut ? (
											<>
												{m.away}
												<LeagueBadge leagueApiId={m.awayLeagueApiId} />
											</>
										) : (
											<span className="text-muted-foreground">?</span>
										)}
									</span>
									{own && awayOut ? (
										<span className="text-foreground col-span-3 text-center text-xs font-bold">
											{t("draw.yourPair")}
										</span>
									) : null}
								</li>
							);
						})}
					</ul>
				) : null}
			</div>
		</div>
	);
}
