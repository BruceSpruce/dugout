import { TRPCError } from "@trpc/server";
import { notFound } from "next/navigation";
import { CALENDAR } from "~/engine/world-calendar";
import { api } from "~/trpc/server";
import { RoundDashboard } from "./_components/round-dashboard";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

/** `?liga=` as a competition season id; anything else means the user's league. */
function leagueParam(value: string | string[] | undefined): number | undefined {
	const v = Array.isArray(value) ? value[0] : value;
	if (!v || !/^[1-9]\d*$/.test(v)) return undefined;
	const n = Number(v);
	return n <= MAX_INT ? n : undefined;
}

export default async function GamePage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{ liga?: string | string[] }>;
}) {
	const { id } = await params;
	const competitionSeasonId = leagueParam((await searchParams).liga);
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	if (!Number.isSafeInteger(gameId)) notFound();

	await api.match.settle({ gameId });

	/** Before the read: the data is at least this fresh (a replayed payload keeps its old value). */
	const renderedAt = Date.now();
	let screen: Awaited<ReturnType<typeof api.game.roundScreen>>;
	/** The league shown after the fallback: undefined = the user's league. */
	let shown = competitionSeasonId;
	try {
		try {
			screen = await api.game.roundScreen({ gameId, competitionSeasonId });
		} catch (e) {
			// A league outside the game's world: the user's league instead.
			if (
				competitionSeasonId === undefined ||
				!(e instanceof TRPCError && e.code === "BAD_REQUEST")
			) {
				throw e;
			}
			shown = undefined;
			screen = await api.game.roundScreen({ gameId });
		}
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	// The finished season waiting for the next one (CALENDAR.SEASON_END_POSITION); null while it is played.
	const finished =
		screen.step >= CALENDAR.SEASON_END_POSITION
			? await api.game.season({ gameId, seasonNo: screen.seasonNo })
			: null;
	const development = finished
		? await api.game.development({ gameId, seasonNo: screen.seasonNo })
		: null;
	const live = (await api.match.view({ gameId })) !== null;

	return (
		<RoundDashboard
			competitionSeasonId={shown}
			developmentData={development}
			gameId={gameId}
			initialData={screen}
			live={live}
			renderedAt={renderedAt}
			seasonData={finished}
		/>
	);
}
