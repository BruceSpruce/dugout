"use client";

// The live cup draw: an overlay that pulls the balls one by one (home ball, then away ball
// of every pair), with the user's pair highlighted. "Skip" reveals everything, "Close" ends it;
// `prefers-reduced-motion` shows everything at once. Opening is decided by the parent (round-dashboard).

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import type { CupId } from "~/engine/world-calendar";
import { cupKeyOf, cupRoundKey } from "~/i18n/labels";
import type { CupMatchView } from "~/server/game/round-screen";
import { BALL_MS, revealedBalls } from "./cup-draw";
import { LeagueBadge } from "./league-badge";

export function CupDrawLive({
	cup,
	round,
	matches,
	userClubId,
	onClose,
}: {
	cup: CupId;
	round: number;
	matches: CupMatchView[];
	userClubId: number;
	onClose: () => void;
}) {
	const t = useTranslations("round.cup");
	const tl = useTranslations("career.league");
	const titleId = useId();
	const buttonRef = useRef<HTMLButtonElement>(null);
	const [elapsed, setElapsed] = useState(0);
	const pairs = matches.length;
	const balls = revealedBalls(elapsed, pairs);
	const done = balls >= pairs * 2;

	// Reduced motion: everything at once.
	useEffect(() => {
		try {
			if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
				setElapsed(Number.POSITIVE_INFINITY);
			}
		} catch {
			// no matchMedia: keep the animation
		}
	}, []);

	useEffect(() => {
		if (done) return;
		const id = setInterval(() => setElapsed((x) => x + BALL_MS), BALL_MS);
		return () => clearInterval(id);
	}, [done]);

	const skip = () => setElapsed(Number.POSITIVE_INFINITY);
	const actionRef = useRef(done ? onClose : skip);
	actionRef.current = done ? onClose : skip;

	// Focus the button on open, give the focus back to the opener on close.
	useEffect(() => {
		const opener = document.activeElement;
		buttonRef.current?.focus();
		return () => {
			if (opener instanceof HTMLElement) opener.focus();
		};
	}, []);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") actionRef.current();
			// One focusable button: keep the focus inside.
			if (e.key === "Tab") {
				e.preventDefault();
				buttonRef.current?.focus();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	// Screen-reader line: the latest revealed pair (the list itself is not live).
	const lastPair =
		balls >= 2
			? matches[Math.min(Math.floor(balls / 2), pairs) - 1]
			: undefined;
	const ownPair = matches.find(
		(m, i) =>
			balls > i * 2 + 1 &&
			(m.homeClubId === userClubId || m.awayClubId === userClubId),
	);
	const status = [
		lastPair ? `${lastPair.home} – ${lastPair.away}` : null,
		ownPair
			? t("draw.yourPairIs", { home: ownPair.home, away: ownPair.away })
			: null,
	]
		.filter(Boolean)
		.join(". ");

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
				className="bg-surface text-foreground ring-border flex max-h-full w-full max-w-2xl flex-col gap-3 overflow-y-auto rounded-lg p-4 ring-1"
				role="dialog"
			>
				<div className="flex items-start justify-between gap-3">
					<h2 className="text-lg font-bold" id={titleId}>
						{t("draw.title", {
							cup: tl(cupKeyOf(cup)),
							round: t(cupRoundKey(cup, round)),
						})}
					</h2>
					<Button
						onClick={done ? onClose : skip}
						ref={buttonRef}
						size="sm"
						type="button"
						variant="secondary"
					>
						{done ? t("draw.close") : t("draw.skip")}
					</Button>
				</div>
				<p aria-live="polite" className="sr-only" role="status">
					{status}
				</p>
				<ul className="text-sm">
					{matches.map((m, i) => {
						const homeOut = balls > i * 2;
						const awayOut = balls > i * 2 + 1;
						const own =
							m.homeClubId === userClubId || m.awayClubId === userClubId;
						return (
							<li
								className={`border-border grid grid-cols-[1fr_1.5rem_1fr] items-center gap-x-2 border-t px-1.5 py-1 ${own && awayOut ? "bg-highlight" : ""}`}
								key={m.fixtureId}
							>
								<span className="text-right">
									{homeOut ? (
										<>
											<LeagueBadge leagueApiId={m.homeLeagueApiId} />
											{m.home}
										</>
									) : (
										<span className="text-muted-foreground">?</span>
									)}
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
			</div>
		</div>
	);
}
