import { TRPCError } from "@trpc/server";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { AllTimeTables } from "./_components/all-time-tables";
import { SeasonsTable } from "./_components/seasons-table";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function HistoryPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.history>>;
	try {
		data = await api.game.history({ gameId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const { seasons, allTime } = data;
	// No club (unemployed, a career without season rows): nothing to highlight.
	const userClubId = data.userClubId ?? -1;
	const t = await getTranslations("history");
	const tc = await getTranslations("common");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
			</div>

			{seasons.length === 0 ? (
				<p className="w-full max-w-3xl">{t("empty")}</p>
			) : (
				<>
					<section className="w-full max-w-3xl">
						<h2 className="mb-2 text-xl font-bold">{t("seasons")}</h2>
						<SeasonsTable gameId={gameId} rows={seasons} />
					</section>

					<section className="w-full max-w-3xl">
						<h2 className="mb-2 text-xl font-bold">{t("allTime")}</h2>
						<p className="text-foreground mb-2 text-sm">{t("allTimeNote")}</p>
						<AllTimeTables
							gameId={gameId}
							tables={allTime}
							userClubId={userClubId}
							userLeagueApiId={data.leagueApiId}
						/>
					</section>
				</>
			)}
		</PageShell>
	);
}
