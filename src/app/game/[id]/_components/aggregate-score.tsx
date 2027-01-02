import { useTranslations } from "next-intl";
import type { Aggregate } from "~/server/game/dashboard-data";

export function AggregateScore({ score }: { score: Aggregate }) {
	const t = useTranslations("match");
	return (
		<span className="text-muted-foreground block text-xs font-normal whitespace-nowrap tabular-nums">
			{t("aggregate", { home: score.for, away: score.against })}
		</span>
	);
}
