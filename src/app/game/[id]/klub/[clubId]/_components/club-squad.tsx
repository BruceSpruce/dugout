"use client";

import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type ReactNode, useMemo } from "react";
import { NationFlag } from "~/components/ui/nation-flag";
import { PotentialStars } from "~/components/ui/potential-stars";
import { SortHeader } from "~/components/ui/sort-header";
import { Tabs } from "~/components/ui/tabs";
import { useTable } from "~/components/ui/use-table";
import type { AttributeId } from "~/engine/attributes";
import { nationalityLabel } from "~/i18n/nationality";
import type { SquadPlayerRow } from "~/server/game/club-dashboard";
import { ATTRIBUTE_GROUPS } from "../../../_components/attribute-groups";
import { ratingClass } from "../../../_components/rating";

const POSITION_RANK: Record<SquadPlayerRow["position"], number> = {
	Goalkeeper: 0,
	Defender: 1,
	Midfielder: 2,
	Attacker: 3,
};

const ATTRIBUTE_IDS: AttributeId[] = ATTRIBUTE_GROUPS.flatMap(
	(g) => g.attributes,
);

const AGGREGATES = [
	"attack",
	"creativity",
	"defense",
	"goalkeeping",
	"discipline",
] as const;

type Accessor = (r: SquadPlayerRow) => number | string | null;

const ACCESSORS = {
	position: (r) => POSITION_RANK[r.position],
	name: (r) => r.name,
	age: (r) => r.age,
	overall: (r) => r.overall,
	potential: (r) => r.potentialStars,
	fitness: (r) => r.fitness,
	status: (r) =>
		r.unavailable
			? r.unavailable.kind === "injury"
				? 1000 + r.unavailable.matches
				: r.unavailable.matches
			: 0,
	apps: (r) => r.apps,
	minutes: (r) => r.minutes,
	goals: (r) => r.goals,
	assists: (r) => r.assists,
	rating: (r) => r.avgTenths,
	attack: (r) => r.attack,
	creativity: (r) => r.creativity,
	defense: (r) => r.defense,
	goalkeeping: (r) => r.goalkeeping,
	discipline: (r) => r.discipline,
	nationality: (r) => r.nationality,
	...(Object.fromEntries(
		ATTRIBUTE_IDS.map((id) => [
			`attr:${id}`,
			(r: SquadPlayerRow) => r.values[id],
		]),
	) as Record<`attr:${AttributeId}`, Accessor>),
} satisfies Record<string, Accessor>;

type Key = keyof typeof ACCESSORS;

const th = "px-1.5 py-1 text-left font-semibold";
const thRight = "px-1.5 py-1 text-right font-semibold";
const td = "px-1.5 py-1 text-left";
const tdRight = "px-1.5 py-1 text-right tabular-nums";

type Column = {
	key: Key;
	label: string;
	/** Explains the column (SortHeader). */
	hint?: string;
	right: boolean;
	render: (r: SquadPlayerRow) => ReactNode;
};

function SquadTable({
	squad,
	columns,
	accessors,
	gameId,
	highlightPlayerId,
}: {
	squad: SquadPlayerRow[];
	columns: Column[];
	accessors: Record<Key, Accessor>;
	gameId: number;
	highlightPlayerId?: number;
}) {
	const t = useTranslations("club.squad");
	const tpos = useTranslations("labels.position");
	const { rows, sort, onSort } = useTable(squad, { accessors });
	const cols = columns;
	return (
		<div className="overflow-x-auto">
			<table className="w-full text-sm">
				<thead className="text-muted-foreground">
					<tr>
						<SortHeader
							className={th}
							onSort={onSort}
							sort={sort}
							sortKey="position"
						>
							{t("position")}
						</SortHeader>
						<SortHeader
							className={th}
							onSort={onSort}
							sort={sort}
							sortKey="name"
						>
							{t("name")}
						</SortHeader>
						{cols.map((c) => (
							<SortHeader
								align={c.right ? "right" : "left"}
								className={c.right ? thRight : th}
								hint={c.hint}
								key={c.key}
								onSort={onSort}
								sort={sort}
								sortKey={c.key}
							>
								{c.label}
							</SortHeader>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((p) => (
						<tr
							aria-current={
								p.playerId === highlightPlayerId ? "true" : undefined
							}
							className={`border-border border-t ${p.playerId === highlightPlayerId ? "bg-highlight font-bold" : ""}`}
							key={p.playerId}
						>
							<td className={td}>{tpos(p.position)}</td>
							<td className={td}>
								<Link
									className="hover:underline"
									href={`/game/${gameId}/pilkarz/${p.playerId}`}
								>
									{p.name}
								</Link>
							</td>
							{cols.map((c) => (
								<td className={c.right ? tdRight : td} key={c.key}>
									{c.render(p)}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

export function ClubSquad({
	gameId,
	squad,
	highlightPlayerId,
}: {
	gameId: number;
	squad: SquadPlayerRow[];
	/** A player whose row stands out (the leaving one on the swap screen). */
	highlightPlayerId?: number;
}) {
	const t = useTranslations("club.squad");
	const tl = useTranslations("lineup");
	const ta = useTranslations("attributes");
	const tn = useTranslations("player.nation");
	const tcp = useTranslations("common.potential");
	const hint = useTranslations("columnHint");
	const locale = useLocale();
	const format = useFormatter();
	const num = (v: number, digits: number) =>
		format.number(v, {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
	const subregionNames = {
		"GB-ENG": tn("GB-ENG"),
		"GB-SCT": tn("GB-SCT"),
		"GB-WLS": tn("GB-WLS"),
		"GB-NIR": tn("GB-NIR"),
	};
	const ratingBox = (tenths: number | null) =>
		tenths === null ? (
			"—"
		) : (
			<span
				className={`text-surface inline-block rounded-sm px-1.5 font-bold ${ratingClass(tenths / 10, false)}`}
			>
				{num(tenths / 10, 1)}
			</span>
		);
	const plain = (
		key: Key,
		label: string,
		render: Column["render"],
		hint?: string,
	): Column => ({
		key,
		label,
		hint,
		right: true,
		render,
	});
	const aggregates = AGGREGATES.map((a) =>
		plain(a, tl(`col.${a}`), (r) => num(r[a], 1), hint(a)),
	);
	const overallCol = plain(
		"overall",
		tl("col.overall"),
		(r) => num(r.overall, 1),
		hint("overall"),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: names depend only on the locale
	const accessors = useMemo(
		() => ({
			...ACCESSORS,
			nationality: (r: SquadPlayerRow) =>
				nationalityLabel(r.nationalityCode, locale, subregionNames) ??
				r.nationality,
		}),
		[locale],
	);

	const overview: Column[] = [
		plain("age", t("age"), (r) => r.age ?? "—"),
		{
			key: "nationality",
			label: t("nationality"),
			right: false,
			render: (r) => {
				const name =
					nationalityLabel(r.nationalityCode, locale, subregionNames) ??
					r.nationality;
				return name ? (
					<span title={name}>
						<NationFlag code={r.nationalityCode} /> {name}
					</span>
				) : (
					"—"
				);
			},
		},
		...aggregates,
		overallCol,
		{
			key: "potential",
			label: t("potential"),
			hint: tcp("hint"),
			right: false,
			render: (r) => <PotentialStars empty="—" stars={r.potentialStars} />,
		},
		plain(
			"fitness",
			tl("col.fitness"),
			(r) => `${num(r.fitness, 1)}%`,
			hint("fitness"),
		),
		{
			key: "status",
			label: tl("col.status"),
			hint: hint("squadStatus"),
			right: false,
			render: (r) =>
				r.unavailable ? (
					<span className="text-danger whitespace-nowrap">
						{tl(`absence.${r.unavailable.kind}`, { n: r.unavailable.matches })}
					</span>
				) : (
					<span className="whitespace-nowrap">{t("available")}</span>
				),
		},
	];
	const season: Column[] = [
		plain("apps", t("apps"), (r) => r.apps, hint("apps")),
		plain(
			"minutes",
			t("minutes"),
			(r) => format.number(r.minutes),
			hint("minutes"),
		),
		plain("goals", t("goals"), (r) => r.goals),
		plain("assists", t("assists"), (r) => r.assists, hint("assists")),
		plain(
			"rating",
			t("rating"),
			(r) => ratingBox(r.avgTenths),
			hint("avgRating"),
		),
	];
	const attributes: Column[] = [
		overallCol,
		...ATTRIBUTE_IDS.map((id) => ({
			...plain(`attr:${id}`, t(`short.${id}`), (r: SquadPlayerRow) =>
				num(r.values[id], 1),
			),
			hint:
				id === "injuryProneness"
					? `${ta(id)} (${ta("lowerIsBetter")})`
					: ta(id),
		})),
	];

	const tab = (id: string, label: string, columns: Column[]) => ({
		id,
		label,
		content: (
			<SquadTable
				accessors={accessors}
				columns={columns}
				gameId={gameId}
				highlightPlayerId={highlightPlayerId}
				squad={squad}
			/>
		),
	});
	return (
		<Tabs
			tabs={[
				tab("overview", t("tabs.overview"), overview),
				tab("season", t("tabs.season"), season),
				tab("attributes", t("tabs.attributes"), attributes),
			]}
		/>
	);
}
