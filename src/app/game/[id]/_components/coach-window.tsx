// The moves tables of one coach window (S-17): the AI clubs' sackings and hires. No state:
// renders on the server. Names link to the dashboards only when `gameId` is set.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { HintTh } from "~/components/ui/hint";
import type {
	CoachWindowMove,
	CoachWindowView,
} from "~/server/game/coach-history";
import { ClubCountry } from "./country-name";

const left = "px-1.5 py-1 text-left";
const headLeft = `${left} font-semibold`;

export function CoachWindowTables({
	window: view,
	gameId,
}: {
	window: CoachWindowView;
	gameId?: number;
}) {
	const t = useTranslations("coachWindow");
	const hint = useTranslations("columnHint");
	const tr = useTranslations("ranking");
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
					<ClubCountry country={m.fromClubCountry} />
				</>
			);
		}
		return m.source ? t(`source.${m.source}`) : "–";
	};

	return (
		<>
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
								<HintTh className={headLeft} hint={hint("sackReason")}>
									{t("col.reason")}
								</HintTh>
							</tr>
						</thead>
						<tbody>
							{sacked.map((m) => (
								<tr className="border-border border-t" key={`s${m.coachId}`}>
									<td className={left}>{coach(m)}</td>
									<td className={left}>
										{club(m.clubId, m.clubName)}
										<ClubCountry country={m.clubCountry} />
									</td>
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
								<HintTh className={headLeft} hint={hint("hireSource")}>
									{t("col.source")}
								</HintTh>
							</tr>
						</thead>
						<tbody>
							{hired.map((m) => (
								<tr className="border-border border-t" key={`h${m.coachId}`}>
									<td className={left}>{coach(m)}</td>
									<td className={left}>
										{club(m.clubId, m.clubName)}
										<ClubCountry country={m.clubCountry} />
									</td>
									<td className={left}>{source(m)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</>
	);
}
