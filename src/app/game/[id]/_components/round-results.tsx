// A list of results (the previous round, the play-off legs): home club, score and away club in a
// three-column grid, with the club's current table position on the outer side of its name.

import Link from "next/link";
import { useTranslations } from "next-intl";

type ResultRow = {
	homeClubId: number;
	awayClubId: number;
	home: string;
	away: string;
	homeGoals: number;
	awayGoals: number;
	homePosition?: number | null;
	awayPosition?: number | null;
	/** Extra time / penalties text under the score. */
	note?: string;
};

function Position({ position }: { position: number | null | undefined }) {
	const t = useTranslations("round");
	if (position === null || position === undefined) return null;
	return (
		<span
			className="text-muted-foreground text-xs tabular-nums"
			title={t("tablePosition", { position })}
		>
			{position}.
		</span>
	);
}

function ClubLink({
	gameId,
	clubId,
	name,
}: {
	gameId: number;
	clubId: number;
	name: string;
}) {
	return (
		<Link className="hover:underline" href={`/game/${gameId}/klub/${clubId}`}>
			{name}
		</Link>
	);
}

export function RoundResults({
	gameId,
	userClubId,
	matches,
}: {
	gameId: number;
	userClubId: number;
	matches: ResultRow[];
}) {
	return (
		<ul>
			{matches.map((m) => {
				const own = m.homeClubId === userClubId || m.awayClubId === userClubId;
				return (
					<li
						className={`border-border grid grid-cols-[1fr_3.5rem_1fr] items-center gap-x-2 border-t px-1.5 py-1 ${own ? "bg-highlight" : ""}`}
						key={`${m.homeClubId}-${m.awayClubId}`}
					>
						<span className="text-right">
							<Position position={m.homePosition} />{" "}
							<ClubLink clubId={m.homeClubId} gameId={gameId} name={m.home} />
						</span>
						<span className="text-center font-bold tabular-nums">
							{m.homeGoals}:{m.awayGoals}
						</span>
						<span>
							<ClubLink clubId={m.awayClubId} gameId={gameId} name={m.away} />{" "}
							<Position position={m.awayPosition} />
						</span>
						{m.note ? (
							<span className="text-warning col-span-3 text-center text-xs">
								{m.note}
							</span>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}
