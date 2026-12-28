import { getTranslations } from "next-intl/server";

import { NewGame } from "~/app/_components/new-game";
import { SavedGames } from "~/app/_components/saved-games";
import { SplashScreen } from "~/app/_components/splash-screen";
import { TitleArt } from "~/app/_components/title-art";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";

export const dynamic = "force-dynamic";

export default async function Home() {
	const games = await api.game.list();
	const t = await getTranslations("home");

	return (
		<>
			{/* Outside <main>, above the page; shown only on the first load. */}
			<SplashScreen />
			<PageShell className="flex min-h-screen flex-col">
				{/* -mt-10 covers the phone spacer of the layout. */}
				<header className="art-hero relative -mt-10 w-full shrink-0 sm:mt-0">
					<TitleArt as="h1" />
					<div aria-hidden className="art-fade" />
				</header>
				<div className="flex flex-col items-center gap-10 px-4 pt-6 pb-12">
					{games.length > 0 ? <SavedGames games={games} /> : null}
					<NewGame />
					<p className="w-full max-w-4xl">
						<BackLink href="/dane">{t("data")}</BackLink>
					</p>
				</div>
			</PageShell>
		</>
	);
}
