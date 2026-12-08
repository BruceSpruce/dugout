// The coach window panel of the round screen (S-17): the AI clubs' sackings and hires of the
// latest window, kept until the next league step. No state: renders on the server; nothing
// without moves. Names link to the dashboards only when `gameId` is set.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import type {
	CoachWindowMove,
	CoachWindowView,
} from "~/server/game/coach-history";

const left = "px-1.5 py-1 text-left";
const headLeft = `${left} font-semibold`;

export function CoachWindow({
	window: view,
	gameId,
}: {
	window: CoachWindowView | null;
	gameId?: number;
}) {
	const t = useTranslations("coachWindow");
	const tr = useTranslations("ranking");
	if (!view || view.moves.length === 0) return null;
	const sacked = view.moves.filter((m) => m.kind === "sacked");
	const hired = view.moves.filter((m) => m.kind === "hired");

	const coach = (m: CoachWindowMove) => {
		const name = m.coachName || tr("unnamedCoach");
		return gameId === undefined ? (
			name
		) : (
			<Link
				className="hover:underline"
				href={`/game/${gameId}/trener/${m.coachId}`}
			>
				{name}
			</Link>
		);
	};
	const club = (id: number, name: string) =>
		gameId === undefined ? (
			name
		) : (
			<Link className="hover:underline" href={`/game/${gameId}/klub/${id}`}>
				{name}
			</Link>
		);
	const source = (m: CoachWindowMove) => {
		if (m.source === "poached" && m.fromClubId !== null) {
			return (
				<>
					{t("source.poached")} {club(m.fromClubId, m.fromClubName ?? "")}
				</>
			);
		}
		return m.source ? t(`source.${m.source}`) : "–";
	};

	return (
		<Panel className="w-full max-w-3xl" padding="lg">
			<h2 className="mb-2 text-xl font-bold">
				{t(`title.${view.window}`, { season: view.seasonNo })}
			</h2>
			<h3 className="text-muted-foreground font-semibold">{t("sacked")}</h3>
			{sacked.length === 0 ? (
				<p className="text-muted-foreground mb-2">{t("noneSacked")}</p>
			) : (
				<div className="mb-2 overflow-x-auto">
					<table className="w-full text-sm">
						<thead className="text-muted-foreground">
							<tr>
								<th className={headLeft}>{t("col.coach")}</th>
								<th className={headLeft}>{t("col.club")}</th>
								<th className={headLeft}>{t("col.reason")}</th>
							</tr>
						</thead>
						<tbody>
							{sacked.map((m) => (
								<tr className="border-border border-t" key={`s${m.coachId}`}>
									<td className={left}>{coach(m)}</td>
									<td className={left}>{club(m.clubId, m.clubName)}</td>
									<td className={left}>
										{m.reason ? t(`reason.${m.reason}`) : "–"}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			<h3 className="text-muted-foreground font-semibold">{t("hired")}</h3>
			{hired.length === 0 ? (
				<p className="text-muted-foreground">{t("noneHired")}</p>
			) : (
				<div className="overflow-x-auto">
					<table className="w-full text-sm">
						<thead className="text-muted-foreground">
							<tr>
								<th className={headLeft}>{t("col.coach")}</th>
								<th className={headLeft}>{t("col.club")}</th>
								<th className={headLeft}>{t("col.source")}</th>
							</tr>
						</thead>
						<tbody>
							{hired.map((m) => (
								<tr className="border-border border-t" key={`h${m.coachId}`}>
									<td className={left}>{coach(m)}</td>
									<td className={left}>{club(m.clubId, m.clubName)}</td>
									<td className={left}>{source(m)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</Panel>
	);
}
