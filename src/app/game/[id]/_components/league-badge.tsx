// A small league abbreviation (PL, CH, L1, L2) next to a club name; nothing for a club without one.

import { useTranslations } from "next-intl";
import { leagueShortKeyOf } from "~/i18n/labels";

export function LeagueBadge({ leagueApiId }: { leagueApiId: number | null }) {
	const t = useTranslations("career");
	const key = leagueShortKeyOf(leagueApiId);
	if (key === null) return null;
	return (
		<span className="bg-surface-muted text-muted-foreground text-2xs mx-1 rounded px-1 font-bold">
			{t(`leagueShort.${key}`)}
		</span>
	);
}
