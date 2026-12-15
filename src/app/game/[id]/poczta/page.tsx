import { TRPCError } from "@trpc/server";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { InboxList } from "./_components/inbox-list";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function InboxPage({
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

	const renderedAt = Date.now();
	let inbox: Awaited<ReturnType<typeof api.game.inbox>>;
	try {
		inbox = await api.game.inbox({ gameId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("inbox");
	const tc = await getTranslations("common");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
			</div>
			<section className="w-full max-w-3xl">
				<InboxList gameId={gameId} initial={inbox} renderedAt={renderedAt} />
			</section>
		</PageShell>
	);
}
