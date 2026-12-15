import { TRPCError } from "@trpc/server";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { api } from "~/trpc/server";
import { CoachWindowTables } from "../_components/coach-window";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function CoachWindowsPage({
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

	let data: Awaited<ReturnType<typeof api.game.coachWindows>>;
	try {
		data = await api.game.coachWindows({ gameId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("coachWindow");
	const tc = await getTranslations("common");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("menu")}</h1>
			</div>
			{data.windows.length === 0 ? (
				<p className="text-muted-foreground w-full max-w-3xl">{t("empty")}</p>
			) : (
				data.windows.map((w) => (
					<section
						className="w-full max-w-3xl scroll-mt-4"
						id={`s${w.seasonNo}-${w.window}`}
						key={`${w.seasonNo}-${w.window}`}
					>
						<Panel padding="lg">
							<h2 className="mb-2 text-xl font-bold">
								{t(`title.${w.window}`, { season: w.seasonNo })}
							</h2>
							<CoachWindowTables gameId={gameId} window={w} />
						</Panel>
					</section>
				))
			)}
		</PageShell>
	);
}
