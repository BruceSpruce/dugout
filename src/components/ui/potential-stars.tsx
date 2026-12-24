import { useTranslations } from "next-intl";

const MAX_STARS = 5;

/** Potential of a prospect as 1-5 stars with a text label; nothing (or `empty`) without stars. */
export function PotentialStars({
	stars,
	empty = null,
}: {
	stars: number | null;
	/** Shown without stars, e.g. a dash in a table column. */
	empty?: string | null;
}) {
	const t = useTranslations("common.potential");
	if (stars === null) return empty;
	const label = t("stars", { stars, max: MAX_STARS });
	return (
		<span
			aria-label={label}
			className="font-normal whitespace-nowrap"
			role="img"
			title={label}
		>
			<span className="text-warning">{"★".repeat(stars)}</span>
			<span className="text-muted-foreground">
				{"☆".repeat(MAX_STARS - stars)}
			</span>
		</span>
	);
}
