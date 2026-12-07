import { getTranslations } from "next-intl/server";

import { NewGame } from "~/app/_components/new-game";
import { SavedGames } from "~/app/_components/saved-games";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";

export const dynamic = "force-dynamic";

export default async function Home() {
	const games = await api.game.list();
	const t = await getTranslations("home");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-10 px-4 py-12">
			<h1 className="text-5xl font-extrabold tracking-tight sm:text-7xl">
				Dugout
			</h1>
			{games.length > 0 ? <SavedGames games={games} /> : null}
			<NewGame />
			<p className="w-full max-w-4xl">
				<BackLink href="/dane">{t("data")}</BackLink>
			</p>
		</PageShell>
	);
}
