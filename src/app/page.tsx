import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { NewGame } from "~/app/_components/new-game";
import { SavedGames } from "~/app/_components/saved-games";
import { api } from "~/trpc/server";

export const dynamic = "force-dynamic";

export default async function Home() {
	const games = await api.game.list();
	const t = await getTranslations("home");

	return (
		<main className="flex min-h-screen flex-col items-center gap-10 bg-gradient-to-b from-[#0b3d1f] to-[#071a0e] px-4 py-12 text-white">
			<h1 className="text-5xl font-extrabold tracking-tight sm:text-[5rem]">
				Dugout
			</h1>
			{games.length > 0 ? <SavedGames games={games} /> : null}
			<NewGame />
			<p className="w-full max-w-4xl">
				<Link className="text-green-200 hover:underline" href="/dane">
					{t("data")}
				</Link>
			</p>
		</main>
	);
}
