// One attribute as label, bar and value: the squad screen's panel and the player page. No
// "use client": the player page renders it on the server.

import { useTranslations } from "next-intl";
import type { AttributeId } from "~/engine/attributes";
import { lowerIsBetter } from "./attribute-groups";

const MAX_VALUE = 99.9;

export function AttributeRow({
	id,
	value,
	text,
	gainTitle,
}: {
	id: AttributeId;
	value: number;
	/** The value as shown. */
	text: string;
	/** Set for a trained attribute: highlights the value and explains the gain. */
	gainTitle?: string;
}) {
	const t = useTranslations("attributes");
	const lower = lowerIsBetter(id);
	return (
		<li className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-sm">
			<span>
				{t(id)}
				{lower ? (
					<span className="text-muted-foreground block text-xs">
						{t("lowerIsBetter")}
					</span>
				) : null}
			</span>
			<span
				aria-hidden="true"
				className="bg-surface-muted h-2 overflow-hidden rounded"
			>
				<span
					className={`block h-full rounded ${lower ? "bg-danger" : "bg-success"}`}
					style={{
						width: `${Math.min(100, Math.max(0, (value / MAX_VALUE) * 100))}%`,
					}}
				/>
			</span>
			<span
				className={`text-right font-semibold tabular-nums ${gainTitle ? "text-success" : ""}`}
				title={gainTitle}
			>
				{text}
			</span>
		</li>
	);
}
