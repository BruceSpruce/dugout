"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Panel } from "~/components/ui/panel";
import type { AttributeId } from "~/engine/attributes";
import {
	ATTRIBUTE_GROUPS,
	lowerIsBetter,
} from "../../_components/attribute-groups";
import { bestValueIndexes, shownValue } from "./best-values";

type Column = {
	key: string;
	name: ReactNode;
	values: Record<AttributeId, number>;
};

/** The leaving player's column: own background and a line that parts it from the candidates. */
const LEAVING = "bg-highlight border-r-primary border-r-2 px-2";

/**
 * One row per attribute in the display groups: the leaving player first, then every candidate. The
 * best value of a row is bold and coloured, and named for screen readers.
 */
export function AttributeCompare({ columns }: { columns: Column[] }) {
	const t = useTranslations("attributes");
	const ts = useTranslations("startSwap");
	const format = useFormatter();
	const fmt = (x: number) =>
		format.number(shownValue(x), {
			minimumFractionDigits: 1,
			maximumFractionDigits: 1,
		});

	return (
		<Panel title={ts("attributes")}>
			<div className="overflow-x-auto">
				<table className="w-full text-left text-sm">
					<thead className="text-muted-foreground">
						<tr>
							<th className="py-1 pr-2" scope="col" />
							{columns.map((c, i) => (
								<th
									className={`py-1 text-right whitespace-nowrap ${i === 0 ? LEAVING : "pr-2 pl-2"}`}
									key={c.key}
									scope="col"
								>
									{i === 0 ? (
										<span className="block text-xs font-normal">
											{ts("leaving")}
										</span>
									) : null}
									{c.name}
								</th>
							))}
						</tr>
					</thead>
					{ATTRIBUTE_GROUPS.map((group) => (
						<tbody key={group.id}>
							<tr>
								<th
									className="text-muted-foreground pt-3 pr-2 pb-1 text-sm font-bold"
									scope="rowgroup"
								>
									{t(`group.${group.id}`)}
								</th>
								<td className={LEAVING} />
								{columns.length > 1 ? (
									<td colSpan={columns.length - 1} />
								) : null}
							</tr>
							{group.attributes.map((id) => {
								const best = bestValueIndexes(
									id,
									columns.map((c) => c.values[id]),
								);
								return (
									<tr className="border-border border-t" key={id}>
										<th className="py-1 pr-2 font-normal" scope="row">
											{t(id)}
											{lowerIsBetter(id) ? (
												<span className="text-muted-foreground block text-xs">
													{t("lowerIsBetter")}
												</span>
											) : null}
										</th>
										{columns.map((c, i) => (
											<td
												className={`py-1 text-right tabular-nums ${i === 0 ? LEAVING : "pr-2 pl-2"} ${best.includes(i) ? "text-success font-bold" : ""}`}
												key={c.key}
											>
												{fmt(c.values[id])}
												{best.includes(i) ? (
													<span className="sr-only"> ({ts("bestValue")})</span>
												) : null}
											</td>
										))}
									</tr>
								);
							})}
						</tbody>
					))}
				</table>
			</div>
		</Panel>
	);
}
