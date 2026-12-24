import { TRPCError } from "@trpc/server";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { LineupEditor } from "./_components/lineup-editor";
import { PaidTraining } from "./_components/paid-training";
import { TrainingFocusPicker } from "./_components/training-focus";

export const dynamic = "force-dynamic";

export default async function LineupPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	if (!Number.isSafeInteger(gameId)) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	// No club: the round screen explains it (offers or idle play).
	const { employed } = await api.game.offers({ gameId });
	if (!employed) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.lineup>>;
	try {
		data = await api.game.lineup({ gameId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}

	const training = await api.game.training({ gameId });
	const paid = await api.game.paidTraining({ gameId });
	// Cheap while the window is closed; requests exist only in an open one.
	const market = await api.game.transferMarket({ gameId });
	const t = await getTranslations("lineup");
	const tc = await getTranslations("common");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-6 px-4 py-10">
			<div className="w-full max-w-4xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
			</div>
			<TrainingFocusPicker gameId={gameId} initial={training.focus} />
			<PaidTraining gameId={gameId} view={paid} />
			<LineupEditor
				coachEffect={data.coachEffect}
				gameId={gameId}
				proposal={data.proposal}
				saved={data.saved}
				squad={data.squad}
				wantsAway={market.requests.map((r) => r.player.playerId)}
			/>
		</PageShell>
	);
}
