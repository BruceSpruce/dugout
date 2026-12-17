import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { MatchScreen } from "./_components/match-screen";

export const dynamic = "force-dynamic";

export default async function MatchPage({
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
	const tc = await getTranslations("common");

	return (
		<PageShell className="flex min-h-dvh flex-col gap-3 p-3 lg:h-dvh lg:overflow-hidden">
			<div>
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
			</div>
			<MatchScreen gameId={gameId} />
		</PageShell>
	);
}
