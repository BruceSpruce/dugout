// The user's board objective of a season: before the evaluation the goals with their thresholds and
// the nominal bonuses, after it the review with the bonuses as stored. Shared by the round screen
// and the season summary. No state: renders on the server.

import { useFormatter, useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import type { GoalOutcome } from "~/engine/board-goal";
import { CUP_LEAGUE_KEY, leagueKeyOf } from "~/i18n/labels";
import type { GoalTarget, GoalView } from "~/server/game/coach-goals";
import { deltaClass, deltaFormat } from "./points-format";

const OUTCOME_CLASS: Record<GoalOutcome, string> = {
	failed: "text-danger",
	met: "text-success",
	exceeded: "text-info",
};

/** Colour of a goal outcome. */
export const outcomeClass = (outcome: GoalOutcome): string =>
	OUTCOME_CLASS[outcome];

/** A label with its value; the value wraps below on a narrow screen. */
function Line({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="border-border flex flex-wrap justify-between gap-x-3 border-t py-1">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="text-right font-semibold tabular-nums">{children}</dd>
		</div>
	);
}

export function BoardGoal({ goal }: { goal: GoalView }) {
	const t = useTranslations("goal");
	const tLeague = useTranslations("career.league");
	const format = useFormatter();
	const { bonus, result, extra } = goal;
	const signed = (delta: number) => format.number(delta, deltaFormat(delta));
	const target = ({ id, place, orPlayoff }: GoalTarget) => (
		<>
			{t(`id.${id}`)}{" "}
			<span className="text-muted-foreground font-normal">
				(
				{id === "title"
					? t("threshold.first")
					: t(orPlayoff ? "threshold.orPlayoff" : "threshold.places", {
							place,
						})}
				)
			</span>
		</>
	);
	const stored = (delta: number) => (
		<span className={deltaClass(delta)}>
			{t("bonus.points", { delta: signed(delta) })}
		</span>
	);
	/** A bonus before the evaluation; a penalty is only its upper limit. */
	const nominal = (delta: number) => (
		<span className={deltaClass(delta)}>
			{t(delta < 0 ? "bonus.upTo" : "bonus.points", { delta: signed(delta) })}
		</span>
	);
	const limit = (
		<p className="text-muted-foreground mt-2 text-xs">
			{t("bonus.limit", {
				share: format.number(goal.maxPenaltyShare, { style: "percent" }),
			})}
		</p>
	);

	return (
		<Panel className="text-sm" padding="lg">
			<h2 className="mb-2 text-xl font-bold">
				{result ? t("card.reviewTitle") : t("card.title")}
			</h2>
			<dl>
				<Line label={t("card.main")}>{target(goal.goal)}</Line>
				<Line label={t("card.extra")}>{target(goal.extraGoal)}</Line>
				{result ? (
					<>
						<Line label={t("card.outcome")}>
							<span className={outcomeClass(result.outcome)}>
								{t(`outcome.${result.outcome}`)}
							</span>
						</Line>
						<Line label={t("bonus.forGoal")}>{stored(result.goalDelta)}</Line>
						{result.move ? (
							<Line label={t(`bonus.forMove.${result.move}`)}>
								{stored(result.moveDelta)}
							</Line>
						) : null}
					</>
				) : null}
				{extra.cupDelta !== 0 ? (
					<Line label={t("bonus.forCup")}>{stored(extra.cupDelta)}</Line>
				) : null}
				{extra.scorerDelta !== 0 ? (
					<Line label={t("bonus.forScorers")}>{stored(extra.scorerDelta)}</Line>
				) : null}
			</dl>
			{extra.scorerDelta !== 0 && extra.scorers.length > 0 ? (
				<ul className="text-muted-foreground flex flex-col gap-0.5 pb-1 text-xs">
					{extra.scorers.map((s) => {
						const key =
							String(s.leagueApiId) === CUP_LEAGUE_KEY
								? CUP_LEAGUE_KEY
								: leagueKeyOf(s.leagueApiId);
						return (
							<li key={`${s.leagueApiId}:${s.playerId}`}>
								<span className="text-foreground font-semibold">{s.name}</span>{" "}
								{t("bonus.scorer", {
									place: s.rank,
									competition: key ? tLeague(key) : "",
									goals: s.goals,
									points: signed(s.points),
								})}
							</li>
						);
					})}
				</ul>
			) : null}
			<p className="text-muted-foreground mt-2">
				{result
					? `${t("card.finalPlace", { place: result.finalPlace })} · `
					: ""}
				{t("card.expected", { place: goal.expectedPlace })}
			</p>
			{result ? (
				result.cut ? (
					limit
				) : null
			) : (
				<>
					<h3 className="mt-3 mb-1 text-base font-bold">{t("bonus.title")}</h3>
					<dl>
						<Line label={t("bonus.met")}>{nominal(bonus.met)}</Line>
						<Line label={t("bonus.exceeded")}>{nominal(bonus.exceeded)}</Line>
						<Line label={t("bonus.failed")}>{nominal(bonus.failed)}</Line>
						{bonus.promoted !== null ? (
							<Line label={t("bonus.promoted")}>{nominal(bonus.promoted)}</Line>
						) : null}
						{bonus.relegated !== null ? (
							<Line label={t("bonus.relegated")}>
								{nominal(bonus.relegated)}
							</Line>
						) : null}
					</dl>
					{limit}
				</>
			)}
		</Panel>
	);
}
