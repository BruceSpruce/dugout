"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import type { AttributeId } from "~/engine/attributes";
import { ATTRIBUTE_GROUPS } from "../../_components/attribute-groups";

type Column = {
	key: string;
	name: string;
	values: Record<AttributeId, number>;
};

/** One row per attribute in the display groups: the leaving player first, then every candidate. */
export function AttributeCompare({ columns }: { columns: Column[] }) {
	const t = useTranslations("attributes");
	const ts = useTranslations("startSwap");
	const format = useFormatter();
	const fmt = (x: number) =>
		format.number(Math.round(x * 10) / 10, {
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
							{columns.map((c) => (
								<th
									className="py-1 pr-2 text-right whitespace-nowrap"
									key={c.key}
									scope="col"
								>
									{c.name}
								</th>
							))}
						</tr>
					</thead>
					{ATTRIBUTE_GROUPS.map((group) => (
						<tbody key={group.id}>
							<tr>
								<th
									className="text-muted-foreground pt-3 pb-1 text-sm font-bold"
									colSpan={columns.length + 1}
									scope="colgroup"
								>
									{t(`group.${group.id}`)}
								</th>
							</tr>
							{group.attributes.map((id) => (
								<tr className="border-border border-t" key={id}>
									<th className="py-1 pr-2 font-normal" scope="row">
										{t(id)}
									</th>
									{columns.map((c) => (
										<td
											className="py-1 pr-2 text-right tabular-nums"
											key={c.key}
										>
											{fmt(c.values[id])}
										</td>
									))}
								</tr>
							))}
						</tbody>
					))}
				</table>
			</div>
		</Panel>
	);
}
