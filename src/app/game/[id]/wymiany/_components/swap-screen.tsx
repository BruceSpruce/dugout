"use client";

// The current start swap of a career begun at a random club: the leaving player, the candidates
// (their number is set at the career start), pick / skip / finish. The server decides what is open; every mutation refetches it.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button, buttonClass } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import { errorText } from "~/i18n/error-text";
import { api, type RouterOutputs } from "~/trpc/react";
import { PlayerFlag } from "../../_components/player-flag";
import { ClubSquad } from "../../klub/[clubId]/_components/club-squad";
import { AttributeCompare } from "./attribute-compare";

type StartSwapState = RouterOutputs["game"]["startSwap"];
type SwapPlayer = Extract<StartSwapState, { open: true }>["leaving"];

/** Columns of the candidate cards: 4 and 5 go side by side only on a wide screen. */
function candidateColumns(count: number): string {
	if (count >= 5) return "sm:grid-cols-3 lg:grid-cols-5";
	if (count === 4) return "sm:grid-cols-2 lg:grid-cols-4";
	return "sm:grid-cols-3";
}

function PlayerFacts({ player }: { player: SwapPlayer }) {
	const t = useTranslations("startSwap");
	const tl = useTranslations("labels");
	return (
		<ul className="text-muted-foreground flex flex-col gap-0.5 text-sm">
			<li>{tl(`position.${player.position}`)}</li>
			<li>
				{player.age === null ? t("ageUnknown") : t("age", { age: player.age })}
			</li>
			<li>{player.clubName}</li>
			<li className="text-foreground font-semibold">
				{t("overall", { overall: Math.round(player.overall) })}
			</li>
		</ul>
	);
}

/** The user's squad, read only once opened (the query lives as long as this component). */
function OwnSquad({
	gameId,
	clubId,
	leavingId,
}: {
	gameId: number;
	clubId: number;
	leavingId: number;
}) {
	const tc = useTranslations("common");
	const te = useTranslations();
	const club = api.game.club.useQuery({ gameId, clubId });

	return (
		<Panel bodyClassName="min-w-0">
			{club.data ? (
				<ClubSquad
					gameId={gameId}
					highlightPlayerId={leavingId}
					squad={club.data.squad}
				/>
			) : club.error ? null : (
				<p className="text-muted-foreground text-sm" role="status">
					{tc("loading")}
				</p>
			)}
			{club.error ? (
				<p className="text-danger text-sm" role="alert">
					{errorText(te, club.error)}
				</p>
			) : null}
		</Panel>
	);
}

export function SwapScreen({
	gameId,
	initialData,
}: {
	gameId: number;
	initialData: StartSwapState;
}) {
	const t = useTranslations("startSwap");
	const te = useTranslations();
	const utils = api.useUtils();
	const query = api.game.startSwap.useQuery({ gameId }, { initialData });
	const [error, setError] = useState<{ cause: unknown } | null>(null);
	const [squadOpen, setSquadOpen] = useState(false);
	const squadId = useId();

	const refresh = async () => {
		await utils.game.startSwap.invalidate({ gameId });
		void utils.game.roundScreen.invalidate();
		void utils.game.club.invalidate({ gameId });
		void utils.game.aiLineup.invalidate({ gameId });
	};
	const options = {
		onMutate: () => setError(null),
		onSuccess: refresh,
		onError: (cause: unknown) => {
			setError({ cause });
			// Another tab may have decided already: show what the server holds now.
			void utils.game.startSwap.invalidate({ gameId });
			void utils.game.club.invalidate({ gameId });
		},
	};
	const pick = api.game.startSwapPick.useMutation(options);
	const skip = api.game.startSwapSkip.useMutation(options);
	const finish = api.game.startSwapFinish.useMutation(options);
	const busy = pick.isPending || skip.isPending || finish.isPending;

	const state = query.data;
	if (!state.open) {
		return (
			<Panel bodyClassName="flex flex-col items-start gap-3" padding="lg">
				<p>{t("closed")}</p>
				<Link className={buttonClass("primary")} href={`/game/${gameId}`}>
					{t("toRound")}
				</Link>
			</Panel>
		);
	}

	return (
		<div className="flex w-full max-w-5xl flex-col gap-4">
			{state.total > 1 ? (
				<h2 className="text-xl font-bold">
					{t("swapOf", { swapNo: state.swapNo, total: state.total })}
				</h2>
			) : null}
			<Panel bodyClassName="flex flex-col gap-2" title={t("leaving")}>
				<span className="text-lg font-bold">
					<PlayerFlag nationality={state.leaving.nationality} />
					{state.leaving.name}
				</span>
				<PlayerFacts player={state.leaving} />
			</Panel>
			<div className="flex flex-col items-start gap-2">
				<Button
					aria-controls={squadOpen ? squadId : undefined}
					aria-expanded={squadOpen}
					onClick={() => setSquadOpen((open) => !open)}
					size="sm"
					variant="secondary"
				>
					{squadOpen ? t("hideSquad") : t("showSquad")}
				</Button>
				{squadOpen ? (
					<div className="w-full min-w-0" id={squadId}>
						<OwnSquad
							clubId={state.leaving.clubId}
							gameId={gameId}
							leavingId={state.leaving.playerId}
						/>
					</div>
				) : null}
			</div>
			<section className="flex flex-col gap-2">
				<h3 className="text-muted-foreground text-sm font-semibold">
					{t("candidates")}
				</h3>
				{state.candidates.length === 0 ? (
					<p className="text-muted-foreground">{t("noCandidates")}</p>
				) : (
					<ul
						className={`grid gap-3 ${candidateColumns(state.candidates.length)}`}
					>
						{state.candidates.map((c) => (
							<li key={c.playerId}>
								<Panel bodyClassName="flex flex-col gap-3" className="h-full">
									<span className="font-bold">
										<PlayerFlag nationality={c.nationality} />
										{c.name}
									</span>
									<PlayerFacts player={c} />
									<Button
										disabled={busy}
										onClick={() =>
											pick.mutate({
												gameId,
												swapNo: state.swapNo,
												playerId: c.playerId,
											})
										}
									>
										{t("pick")}
									</Button>
								</Panel>
							</li>
						))}
					</ul>
				)}
			</section>
			<AttributeCompare
				columns={[state.leaving, ...state.candidates].map((p) => ({
					key: String(p.playerId),
					name: (
						<>
							<PlayerFlag nationality={p.nationality} />
							{p.name}
						</>
					),
					values: p.attributes,
				}))}
			/>
			<div className="flex flex-wrap items-center gap-2">
				<Button
					disabled={busy}
					onClick={() => skip.mutate({ gameId, swapNo: state.swapNo })}
					variant="secondary"
				>
					{t("skip")}
				</Button>
				{state.swapNo < state.total ? (
					<Button
						disabled={busy}
						onClick={() => finish.mutate({ gameId })}
						variant="secondary"
					>
						{t("finish")}
					</Button>
				) : null}
			</div>
			{error ? (
				<p className="text-danger text-sm" role="alert">
					{errorText(te, error.cause, "unknown")}
				</p>
			) : null}
		</div>
	);
}
