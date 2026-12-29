"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import { PitchView, PlayerIcon } from "~/components/ui/pitch-view";
import { PotentialStars } from "~/components/ui/potential-stars";
import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import type {
	AttributeId,
	PlayerAttributes,
	Position,
} from "~/engine/attributes";
import {
	FORMATIONS,
	type FormationId,
	OUT_OF_POSITION_FACTOR,
	ROLE_POSITION,
	type Role,
	type Slot,
	type Style,
	teamRatings,
} from "~/engine/tactics";
import { errorText } from "~/i18n/error-text";
import { isStyle, POSITION_IDS, STYLE_IDS } from "~/i18n/labels";
import { slotOptions } from "~/server/game/sub-hints";
import { api } from "~/trpc/react";
import { PlayerFlag, useNameWithFlag } from "../../_components/player-flag";
import { effectClass, effectFormat } from "../../_components/points-format";
import { cleanSaved, placePlayer } from "./lineup-slots";
import { PlayerAttributesPanel } from "./player-attributes-panel";
import { type TrainedGain, trainedColumns } from "./trained-columns";

type PlayerStatus = {
	fitness: number;
	form: number;
	yellowCount: number;
	/** Next yellow-ban threshold at the coming league round; null = no more bans this season. */
	yellowBanAt: number | null;
	injuredFor: number;
	suspendedFor: number;
	available: boolean;
	effectiveOverall: number;
};

/** The server sends the 18 attributes only; the hidden class and raw potential never reach the client. */
type SquadPlayer = Omit<
	PlayerAttributes,
	"values" | "minutes" | "potential"
> & {
	/** Raw nationality name; null = unknown. */
	nationality: string | null;
	/** Potential of a prospect as 1-5 stars; null above 23 or when unknown. */
	potentialStars: number | null;
	seasonMinutes: number;
	careerMinutes: number;
	values: Record<AttributeId, number>;
	status: PlayerStatus;
	trainingGains: TrainedGain[];
};

type Lineup = {
	formation: string;
	style: string;
	starters: number[];
	bench: number[];
};

const BENCH_SIZE = 9;
const STARTERS_SIZE = 11;

const FORMATION_IDS = Object.keys(FORMATIONS) as FormationId[];

const isFormation = (x: string): x is FormationId => x in FORMATIONS;

/** Fixed 11-length slot array: the i-th id sits in the i-th slot, null = empty slot. */
function padStarters(starters: number[]): (number | null)[] {
	return Array.from({ length: STARTERS_SIZE }, (_, i) => starters[i] ?? null);
}

function padBench(bench: number[]): (number | null)[] {
	return Array.from({ length: BENCH_SIZE }, (_, i) => bench[i] ?? null);
}

type LineupT = ReturnType<typeof useTranslations<"lineup">>;

/** Short absence note ("kontuzja 2 mecze, pauza 1 mecz"); empty when available. */
function absence(t: LineupT, s: PlayerStatus): string {
	const parts: string[] = [];
	if (s.injuredFor > 0) parts.push(t("absence.injury", { n: s.injuredFor }));
	if (s.suspendedFor > 0) {
		parts.push(t("absence.suspension", { n: s.suspendedFor }));
	}
	return parts.join(", ");
}

/** Season yellows toward the next ban threshold ("3/5"); nothing without yellows. */
function yellows(t: LineupT, s: PlayerStatus): string {
	const next = s.yellowBanAt;
	return s.yellowCount > 0 && next !== null
		? t("yellows", { n: s.yellowCount, max: next })
		: "";
}

function PlayerOption({ p, role }: { p: SquadPlayer; role?: Role }) {
	const t = useTranslations("lineup");
	const format = useFormatter();
	const nameWithFlag = useNameWithFlag();
	const parts = [
		`${nameWithFlag(p.name, p.nationality)} · ${p.status.effectiveOverall}`,
		`${Math.round(p.status.fitness)}%`,
	];
	if (role && ROLE_POSITION[role] !== p.position) {
		parts.push(`×${format.number(OUT_OF_POSITION_FACTOR)}`);
	}
	const y = yellows(t, p.status);
	if (y) parts.push(`🟨 ${y}`);
	return (
		<option disabled={!p.status.available} key={p.playerId} value={p.playerId}>
			{parts.join(" · ")}
			{p.status.available ? "" : ` (${absence(t, p.status)})`}
		</option>
	);
}

/**
 * With a slot role: players of the slot's position first, then the rest, each by effective
 * strength (fitness included); without one (bench): groups by position.
 */
function PlayerOptions({ squad, role }: { squad: SquadPlayer[]; role?: Role }) {
	const tl = useTranslations("labels");
	const t = useTranslations("lineup");
	if (role) {
		const ordered = slotOptions(
			squad.map((p) => ({
				...p,
				overall: p.status.effectiveOverall,
				fitness: p.status.fitness,
			})),
			role,
		);
		const inPosition = ordered.filter((o) => o.inPosition);
		const others = ordered.filter((o) => !o.inPosition);
		return (
			<>
				<optgroup label={tl(`positionGroup.${ROLE_POSITION[role]}`)}>
					{inPosition.map((o) => (
						<PlayerOption key={o.player.playerId} p={o.player} role={role} />
					))}
				</optgroup>
				<optgroup label={t("otherPositions")}>
					{others.map((o) => (
						<PlayerOption key={o.player.playerId} p={o.player} role={role} />
					))}
				</optgroup>
			</>
		);
	}
	return POSITION_IDS.map((position: Position) => (
		<optgroup key={position} label={tl(`positionGroup.${position}`)}>
			{squad
				.filter((p) => p.position === position)
				.map((p) => (
					<PlayerOption key={p.playerId} p={p} />
				))}
		</optgroup>
	));
}

/** Numeric squad columns between the player name and the status, in display order. */
const NUMBER_COLUMNS = [
	"seasonMinutes",
	"careerMinutes",
	"attack",
	"creativity",
	"defense",
	"goalkeeping",
	"discipline",
	"overall",
	"potential",
	"fitness",
] as const;

/** Sort values of the squad table; the lineup status is added in the component. */
const ACCESSORS = {
	position: (p: SquadPlayer) => POSITION_IDS.indexOf(p.position),
	player: (p: SquadPlayer) => p.name,
	seasonMinutes: (p: SquadPlayer) => p.seasonMinutes,
	careerMinutes: (p: SquadPlayer) => p.careerMinutes,
	attack: (p: SquadPlayer) => p.attack,
	creativity: (p: SquadPlayer) => p.creativity,
	defense: (p: SquadPlayer) => p.defense,
	goalkeeping: (p: SquadPlayer) => p.goalkeeping,
	discipline: (p: SquadPlayer) => p.discipline,
	overall: (p: SquadPlayer) => p.overall,
	potential: (p: SquadPlayer) => p.potentialStars,
	fitness: (p: SquadPlayer) => p.status.fitness,
};

const selectClass =
	"w-full rounded bg-surface px-1 py-0.5 text-xs text-foreground ring-1 ring-border";

export function LineupEditor({
	gameId,
	coachEffect,
	squad,
	saved,
	proposal,
	wantsAway,
}: {
	gameId: number;
	/** Shift of attack and defence by the coach's points (rating points, unrounded). */
	coachEffect: number;
	squad: SquadPlayer[];
	saved: Lineup | null;
	proposal: Lineup;
	/** Own players whose request to leave waits for a decision. */
	wantsAway: number[];
}) {
	const initial = saved ?? proposal;
	const initialFormation: FormationId = isFormation(initial.formation)
		? initial.formation
		: "4-4-2";
	// A saved lineup may hold players injured or suspended since it was saved: the server refuses
	// them, so they leave it and the proposal fills the emptied starter slots.
	const [initialSlots] = useState(() => {
		const available = new Map(
			squad.map((p) => [p.playerId, p.status.available]),
		);
		const slots = {
			starters: padStarters(initial.starters),
			bench: padBench(initial.bench),
		};
		if (!saved) return slots;
		const positions = new Map(squad.map((p) => [p.playerId, p.position]));
		return cleanSaved(
			slots,
			proposal,
			(id) => available.get(id) === true,
			(i) => {
				const role = FORMATIONS[initialFormation][i];
				return role ? ROLE_POSITION[role] : undefined;
			},
			(id) => positions.get(id),
		);
	});
	const [formation, setFormation] = useState<FormationId>(initialFormation);
	const [style, setStyle] = useState<Style>(
		isStyle(initial.style) ? initial.style : "balanced",
	);
	const [starters, setStarters] = useState<(number | null)[]>(
		initialSlots.starters,
	);
	const [bench, setBench] = useState<(number | null)[]>(initialSlots.bench);
	const [busy, setBusy] = useState(false);
	const [detailId, setDetailId] = useState<number | null>(null);
	const t = useTranslations();
	const tLineup = useTranslations("lineup");
	const hint = useTranslations("columnHint");
	const tl = useTranslations("labels");
	const tAttr = useTranslations("attributes");
	const format = useFormatter();
	/** Rating with one decimal in the player's language. */
	const fmt = (x: number) =>
		format.number(Math.round(x * 10) / 10, {
			minimumFractionDigits: 1,
			maximumFractionDigits: 1,
		});
	/** Raw error of the last AI proposal / formation fetch, translated at render. */
	const [aiError, setAiError] = useState<{ cause: unknown } | null>(null);
	/** Client-side check failed: too few starters (translated at render). */
	const [clientError, setClientError] = useState(false);
	const requestId = useRef(0);

	const utils = api.useUtils();
	const save = api.game.saveLineup.useMutation();

	const byId = useMemo(
		() => new Map(squad.map((p) => [p.playerId, p])),
		[squad],
	);

	/** "Finishing +3.6, Heading +3.6" for the title of a trained cell. */
	const gainList = (gains: TrainedGain[]) =>
		format.list(
			gains.map((g) => `${tAttr(g.attribute)} +${fmt(g.tenths / 10)}`),
			{ type: "unit", style: "short" },
		);
	const detail = detailId === null ? undefined : byId.get(detailId);

	const slots: Slot[] = FORMATIONS[formation].map((role, i) => ({
		role,
		// teamRatings reads only the aggregates, which the client copy has; `values` is trimmed.
		player:
			(byId.get(starters[i] ?? -1) as PlayerAttributes | undefined) ?? null,
	}));
	const ratings = teamRatings(slots, { formation, style });

	const starterSet = new Set(starters.filter((x): x is number => x !== null));
	const benchSet = new Set(bench.filter((x): x is number => x !== null));

	const table = useTable(squad, {
		accessors: {
			...ACCESSORS,
			// Starters, bench, the rest, then the unavailable.
			status: (p: SquadPlayer) =>
				!p.status.available
					? 0
					: starterSet.has(p.playerId)
						? 3
						: benchSet.has(p.playerId)
							? 2
							: 1,
		},
	});

	const touch = () => {
		if (save.isSuccess || save.isError) save.reset();
		setClientError(false);
	};

	/** Put `playerId` into the target spot; its previous occupant takes the player's old place. */
	const place = (
		target: "starter" | "bench",
		index: number,
		playerId: number,
	) => {
		touch();
		// an unavailable previous occupant leaves the lineup instead of taking the player's old place
		const next = placePlayer(
			{ starters, bench },
			target,
			index,
			playerId,
			(id) => byId.get(id)?.status.available === true,
		);
		if (!next) return;
		setStarters(next.starters);
		setBench(next.bench);
	};

	const clearBench = (index: number) => {
		touch();
		setBench(bench.map((x, i) => (i === index ? null : x)));
	};

	const applyProposal = (p: Lineup) => {
		setStarters(padStarters(p.starters));
		setBench(padBench(p.bench));
	};

	/** Only the latest request applies its result; stale responses are ignored. */
	const run = async (job: (isLatest: () => boolean) => Promise<void>) => {
		const id = ++requestId.current;
		const isLatest = () => requestId.current === id;
		setBusy(true);
		setAiError(null);
		try {
			await job(isLatest);
		} catch (e) {
			if (isLatest()) {
				setAiError({ cause: e });
			}
		} finally {
			if (isLatest()) setBusy(false);
		}
	};

	const aiProposal = () =>
		run(async (isLatest) => {
			touch();
			const ai = await utils.game.aiLineup.fetch({ gameId, formation });
			if (isLatest()) applyProposal(ai);
		});

	const changeFormation = (next: FormationId) =>
		run(async (isLatest) => {
			touch();
			const ai = await utils.game.aiLineup.fetch({ gameId, formation: next });
			if (!isLatest()) return;
			const used = new Set<number>();
			const pool = starters.filter(
				(id): id is number => id !== null && byId.has(id),
			);
			const roles = FORMATIONS[next];
			const result: (number | null)[] = roles.map((role) => {
				const hit = pool.find(
					(id) =>
						!used.has(id) && byId.get(id)?.position === ROLE_POSITION[role],
				);
				if (hit !== undefined) used.add(hit);
				return hit ?? null;
			});
			for (const [i, v] of result.entries()) {
				if (v !== null) continue;
				const fill =
					ai.starters[i] !== undefined && !used.has(ai.starters[i])
						? ai.starters[i]
						: ai.starters.find((id) => !used.has(id));
				if (fill !== undefined) {
					used.add(fill);
					result[i] = fill;
				}
			}
			const taken = new Set(result.filter((x): x is number => x !== null));
			const candidates = [
				...bench.filter((x): x is number => x !== null),
				...starters.filter((x): x is number => x !== null),
				...ai.bench,
				...ai.starters,
			];
			const nextBench: number[] = [];
			for (const id of candidates) {
				if (nextBench.length >= BENCH_SIZE) break;
				if (taken.has(id) || nextBench.includes(id) || !byId.has(id)) continue;
				nextBench.push(id);
			}
			setFormation(next);
			setStarters(result);
			setBench(padBench(nextBench));
		});

	const submit = () => {
		const filled = starters.filter((x): x is number => x !== null);
		if (filled.length !== STARTERS_SIZE) {
			setClientError(true);
			return;
		}
		setClientError(false);
		save.mutate({
			gameId,
			formation,
			style,
			starters: filled,
			bench: bench.filter((x): x is number => x !== null),
		});
	};

	return (
		<div className="flex w-full max-w-4xl flex-col gap-6">
			<Panel bodyClassName="flex flex-wrap items-end gap-4" padding="lg">
				<label className="text-muted-foreground flex flex-col gap-1 text-sm">
					{tLineup("formation")}
					<select
						className="bg-surface text-foreground ring-border rounded px-2 py-1 ring-1"
						disabled={busy}
						onChange={(e) => {
							const v = e.target.value;
							if (isFormation(v)) void changeFormation(v);
						}}
						value={formation}
					>
						{FORMATION_IDS.map((f) => (
							<option key={f} value={f}>
								{f}
							</option>
						))}
					</select>
				</label>
				<label className="text-muted-foreground flex flex-col gap-1 text-sm">
					{tLineup("style")}
					<select
						className="bg-surface text-foreground ring-border rounded px-2 py-1 ring-1"
						disabled={busy}
						onChange={(e) => {
							const v = e.target.value;
							if (isStyle(v)) {
								touch();
								setStyle(v);
							}
						}}
						value={style}
					>
						{STYLE_IDS.map((id) => (
							<option key={id} value={id}>
								{tl(`style.${id}`)}
							</option>
						))}
					</select>
				</label>
				<Button
					disabled={busy}
					onClick={() => void aiProposal()}
					size="sm"
					type="button"
					variant="secondary"
				>
					{tLineup("aiProposal")}
				</Button>
				<div className="ml-auto text-right text-sm">
					<div className="text-muted-foreground">{tLineup("ratings")}</div>
					<div className="text-xl font-bold tabular-nums">
						{fmt(ratings.attack)} / {fmt(ratings.defense)}
					</div>
					<div
						className="text-muted-foreground"
						title={tLineup("coachEffectHint")}
					>
						{tLineup("coachEffect")}:{" "}
						<span
							className={`font-bold tabular-nums ${effectClass(coachEffect)}`}
						>
							{format.number(coachEffect, effectFormat)}
						</span>
					</div>
				</div>
			</Panel>

			<PitchView
				formation={formation}
				renderSlot={(i, role) => {
					const p = byId.get(starters[i] ?? -1);
					const off = p
						? ROLE_POSITION[role] !== p.position || !p.status.available
						: false;
					return (
						<div className="focus-within:ring-pitch-foreground relative flex max-w-full min-w-0 justify-center rounded-md focus-within:ring-2">
							<PlayerIcon
								label={p ? p.overall : "—"}
								muted={off}
								name={p?.name ?? null}
								role={tl(`role.${role}`)}
								size="md"
							/>
							<select
								aria-label={tLineup("slotAria", {
									role: tl(`role.${role}`),
									index: i,
								})}
								className="absolute inset-0 size-full cursor-pointer opacity-0"
								disabled={busy}
								onChange={(e) => {
									const v = e.target.value;
									if (v !== "") place("starter", i, Number(v));
								}}
								value={starters[i] ?? ""}
							>
								<option value="">—</option>
								<PlayerOptions role={role} squad={squad} />
							</select>
						</div>
					);
				}}
			/>

			<Panel padding="lg">
				<h2 className="mb-2 text-lg font-bold">{tLineup("bench")}</h2>
				<div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
					{bench.map((id, i) => (
						<select
							aria-label={tLineup("benchAria", { n: i + 1 })}
							className={selectClass}
							disabled={busy}
							// biome-ignore lint/suspicious/noArrayIndexKey: fixed-size list of positional slots
							key={i}
							onChange={(e) => {
								const v = e.target.value;
								if (v === "") clearBench(i);
								else place("bench", i, Number(v));
							}}
							value={id ?? ""}
						>
							<option value="">—</option>
							<PlayerOptions squad={squad} />
						</select>
					))}
				</div>
			</Panel>

			<section className="flex flex-wrap items-center gap-3">
				<Button
					className="px-5"
					disabled={save.isPending || busy}
					onClick={submit}
					type="button"
				>
					{tLineup("save")}
				</Button>
				{save.isSuccess ? (
					<span className="text-muted-foreground">{tLineup("saved")}</span>
				) : null}
				{save.error ? (
					<span className="text-danger">{errorText(t, save.error)}</span>
				) : null}
				{aiError ? (
					<span className="text-danger">
						{errorText(t, aiError.cause, "proposalFailed")}
					</span>
				) : null}
				{clientError ? (
					<span className="text-danger">
						{tLineup("mustHaveStarters", { n: STARTERS_SIZE })}
					</span>
				) : null}
			</section>

			<section>
				<h2 className="mb-2 text-lg font-bold">{tLineup("squad")}</h2>
				<div className="overflow-x-auto">
					<table className="w-full text-left text-sm">
						<thead className="text-muted-foreground">
							<tr>
								{(["position", "player"] as const).map((col) => (
									<SortHeader
										className="py-1 pr-2"
										key={col}
										onSort={table.onSort}
										sort={table.sort}
										sortKey={col}
									>
										{tLineup(`col.${col}`)}
									</SortHeader>
								))}
								{NUMBER_COLUMNS.map((col) => (
									<SortHeader
										align="right"
										className="py-1 pr-2 text-right"
										hint={
											col === "potential"
												? t("common.potential.hint")
												: hint(col)
										}
										key={col}
										onSort={table.onSort}
										sort={table.sort}
										sortKey={col}
									>
										{tLineup(`col.${col}`)}
									</SortHeader>
								))}
								<SortHeader
									className="py-1"
									hint={hint("lineupStatus")}
									onSort={table.onSort}
									sort={table.sort}
									sortKey="status"
								>
									{tLineup("col.status")}
								</SortHeader>
							</tr>
						</thead>
						<tbody>
							{table.rows.map((p) => {
								const status = starterSet.has(p.playerId)
									? "starter"
									: benchSet.has(p.playerId)
										? "bench"
										: null;
								const trained = trainedColumns(p.position, p.trainingGains);
								const mark = (column: keyof typeof trained) => {
									const gains = trained[column];
									return gains
										? tLineup("trainedHint", { list: gainList(gains) })
										: undefined;
								};
								return (
									<tr
										className={`${
											status === "starter"
												? "bg-highlight font-semibold"
												: "border-border border-t"
										} ${p.status.available ? "" : "text-danger/80"}`}
										key={p.playerId}
										onClick={() => setDetailId(p.playerId)}
									>
										<td className="py-1 pr-2">
											{tl(`position.${p.position}`)}
										</td>
										<td className="py-1 pr-2">
											<span className="flex items-baseline">
												<PlayerFlag nationality={p.nationality} />
												<button
													aria-label={tAttr("show", { name: p.name })}
													className="text-left hover:underline"
													onClick={(e) => {
														e.stopPropagation();
														setDetailId(p.playerId);
													}}
													type="button"
												>
													{p.name}
												</button>
											</span>
											{wantsAway.includes(p.playerId) ? (
												<Link
													className="border-warning text-foreground ml-1.5 rounded-full border px-1.5 text-xs font-semibold whitespace-nowrap hover:underline"
													href={`/game/${gameId}/transfery`}
													onClick={(e) => e.stopPropagation()}
												>
													{tLineup("wantsAway")}
												</Link>
											) : null}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{p.seasonMinutes}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{p.careerMinutes}
										</td>
										<td
											className={`py-1 pr-2 text-right tabular-nums ${trained.attack ? "text-success" : ""}`}
											title={mark("attack")}
										>
											{fmt(p.attack)}
										</td>
										<td
											className={`py-1 pr-2 text-right tabular-nums ${trained.creativity ? "text-success" : ""}`}
											title={mark("creativity")}
										>
											{fmt(p.creativity)}
										</td>
										<td
											className={`py-1 pr-2 text-right tabular-nums ${trained.defense ? "text-success" : ""}`}
											title={mark("defense")}
										>
											{fmt(p.defense)}
										</td>
										<td
											className={`py-1 pr-2 text-right tabular-nums ${trained.goalkeeping ? "text-success" : ""}`}
											title={mark("goalkeeping")}
										>
											{fmt(p.goalkeeping)}
										</td>
										<td
											className={`py-1 pr-2 text-right tabular-nums ${trained.discipline ? "text-success" : ""}`}
											title={mark("discipline")}
										>
											{fmt(p.discipline)}
										</td>
										<td
											className={`py-1 pr-2 text-right font-bold tabular-nums ${trained.overall ? "text-success" : ""}`}
											title={mark("overall")}
										>
											{fmt(p.overall)}
										</td>
										<td className="py-1 pr-2 text-right">
											<PotentialStars empty="—" stars={p.potentialStars} />
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{Math.round(p.status.fitness)}%
										</td>
										<td className="py-1">
											{p.status.available ? (
												status ? (
													tLineup(`status.${status}`)
												) : null
											) : (
												<span className="text-danger font-semibold">
													{absence(tLineup, p.status)}
												</span>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			</section>
			{detail ? (
				<PlayerAttributesPanel
					gains={Object.fromEntries(
						detail.trainingGains.map((g) => [g.attribute, g.tenths / 10]),
					)}
					name={detail.name}
					onClose={() => setDetailId(null)}
					position={detail.position}
					potentialStars={detail.potentialStars}
					values={detail.values}
				/>
			) : null}
		</div>
	);
}
