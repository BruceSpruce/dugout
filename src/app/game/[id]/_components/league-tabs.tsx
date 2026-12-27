// League tabs of the round screen (flashscore pills): one link per world competition, the pick
// lives in the URL (`?liga=<competitionSeasonId>`), so switching reloads the server page.

import Link from "next/link";
import type { ReactNode } from "react";

import { pillClass } from "./pill";

export type LeagueTab = { href: string; label: ReactNode; active: boolean };

export function LeagueTabs({
	label,
	tabs,
}: {
	label: string;
	tabs: LeagueTab[];
}) {
	return (
		<nav aria-label={label} className="mb-3 flex flex-wrap gap-2">
			{tabs.map((x) => (
				<Link
					aria-current={x.active ? "page" : undefined}
					className={pillClass(x.active)}
					href={x.href}
					key={x.href}
					scroll={false}
				>
					{x.label}
				</Link>
			))}
		</nav>
	);
}
