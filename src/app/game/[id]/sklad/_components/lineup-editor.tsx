"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";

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
import { effectClass, effectFormat } from "../../_components/points-format";
import { PlayerAttributesPanel } from "./player-attributes-panel";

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

/** The server sends the 18 attributes only; the hidden class never reaches the client. */
type SquadPlayer = Omit<PlayerAttributes, "values" | "minutes"> & {
	seasonMinutes: number;
	careerMinutes: number;
	values: Record<AttributeId, number>;
	status: PlayerStatus;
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

/** Slot rows from attack down to the goalkeeper: consecutive equal roles share a row. */
function pitchRows(formation: FormationId) {
	const rows: { role: Role; indices: number[] }[] = [];
	for (const [i, role] of FORMATIONS[formation].entries()) {
		const last = rows[rows.length - 1];
		if (last && last.role === role) last.indices.push(i);
		else rows.push({ role, indices: [i] });
	}
	return rows.reverse();
}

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
	const parts = [
		`${p.name} · ${p.status.effectiveOverall}`,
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
	"fitness",
] as const;

const selectClass =
	"w-full rounded bg-surface px-1 py-0.5 text-xs text-foreground ring-1 ring-border";

export function LineupEditor({
	gameId,
	coachEffect,
	squad,
	saved,
	proposal,
}: {
	gameId: number;
	/** Shift of attack and defence by the coach's points (rating points, unrounded). */
	coachEffect: number;
	squad: SquadPlayer[];
	saved: Lineup | null;
	proposal: Lineup;
}) {
	const initial = saved ?? proposal;
	const [formation, setFormation] = useState<FormationId>(
		isFormation(initial.formation) ? initial.formation : "4-4-2",
	);
	const [style, setStyle] = useState<Style>(
		isStyle(initial.style) ? initial.style : "balanced",
	);
	const [starters, setStarters] = useState<(number | null)[]>(
		padStarters(initial.starters),
	);
	const [bench, setBench] = useState<(number | null)[]>(
		padBench(initial.bench),
	);
	const [busy, setBusy] = useState(false);
	const [detailId, setDetailId] = useState<number | null>(null);
	const t = useTranslations();
	const tLineup = useTranslations("lineup");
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
		const nextStarters = [...starters];
		const nextBench = [...bench];
		const lists = { starter: nextStarters, bench: nextBench } as const;
		const previous = lists[target][index] ?? null;
		const fromStarter = nextStarters.indexOf(playerId);
		const fromBench = nextBench.indexOf(playerId);
		// a starter cannot be moved onto an empty bench spot: it would leave its slot empty
		if (fromStarter >= 0 && previous === null && target === "bench") return;
		if (fromStarter >= 0) nextStarters[fromStarter] = previous;
		if (fromBench >= 0) nextBench[fromBench] = previous;
		lists[target][index] = playerId;
		// a bench player moved into a starter slot frees only the bench
		setStarters(nextStarters);
		setBench(nextBench);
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
			<section className="border-border bg-surface flex flex-wrap items-end gap-4 rounded-lg border p-4">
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
				<button
					className="border-border bg-surface hover:bg-surface-muted rounded border px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
					disabled={busy}
					onClick={() => void aiProposal()}
					type="button"
				>
					{tLineup("aiProposal")}
				</button>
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
			</section>

			<section className="bg-surface-muted ring-border flex flex-col gap-3 rounded-lg p-3 ring-1">
				{pitchRows(formation).map((row) => (
					<div
						className="flex justify-around gap-2"
						key={`${row.role}-${row.indices[0]}`}
					>
						{row.indices.map((i) => {
							const p = byId.get(starters[i] ?? -1);
							return (
								<div
									className="bg-surface flex w-32 flex-col gap-1 rounded-md p-1.5"
									key={i}
								>
									<div className="text-2xs text-muted-foreground flex items-center justify-between">
										<span className="font-bold">{tl(`role.${row.role}`)}</span>
										<span className="tabular-nums">{p ? p.overall : "—"}</span>
									</div>
									<select
										aria-label={tLineup("slotAria", {
											role: tl(`role.${row.role}`),
											index: i,
										})}
										className={selectClass}
										disabled={busy}
										onChange={(e) => {
											const v = e.target.value;
											if (v !== "") place("starter", i, Number(v));
										}}
										value={starters[i] ?? ""}
									>
										<option value="">—</option>
										<PlayerOptions role={row.role} squad={squad} />
									</select>
								</div>
							);
						})}
					</div>
				))}
			</section>

			<section className="border-border bg-surface rounded-lg border p-4">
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
			</section>

			<section className="flex flex-wrap items-center gap-3">
				<button
					className="bg-primary text-primary-foreground hover:bg-primary/80 rounded px-5 py-2 font-bold disabled:opacity-50"
					disabled={save.isPending || busy}
					onClick={submit}
					type="button"
				>
					{tLineup("save")}
				</button>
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
								<th className="py-1 pr-2">{tLineup("col.position")}</th>
								<th className="py-1 pr-2">{tLineup("col.player")}</th>
								{NUMBER_COLUMNS.map((col) => (
									<th className="py-1 pr-2 text-right" key={col}>
										{tLineup(`col.${col}`)}
									</th>
								))}
								<th className="py-1">{tLineup("col.status")}</th>
							</tr>
						</thead>
						<tbody>
							{squad.map((p) => {
								const status = starterSet.has(p.playerId)
									? "starter"
									: benchSet.has(p.playerId)
										? "bench"
										: null;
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
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{p.seasonMinutes}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{p.careerMinutes}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{fmt(p.attack)}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{fmt(p.creativity)}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{fmt(p.defense)}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{fmt(p.goalkeeping)}
										</td>
										<td className="py-1 pr-2 text-right tabular-nums">
											{fmt(p.discipline)}
										</td>
										<td className="py-1 pr-2 text-right font-bold tabular-nums">
											{fmt(p.overall)}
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
					name={detail.name}
					onClose={() => setDetailId(null)}
					position={detail.position}
					values={detail.values}
				/>
			) : null}
		</div>
	);
}
