import { TRPCError } from "@trpc/server";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { SwapScreen } from "./_components/swap-screen";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function StartSwapPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT) notFound();

	let state: Awaited<ReturnType<typeof api.game.startSwap>>;
	try {
		state = await api.game.startSwap({ gameId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("startSwap");
	const tc = await getTranslations("common");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-6 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
				<p className="text-muted-foreground text-sm">{t("intro")}</p>
			</div>
			<SwapScreen gameId={gameId} initialData={state} />
		</PageShell>
	);
}
