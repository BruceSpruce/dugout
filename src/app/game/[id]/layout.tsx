import type { ReactNode } from "react";

import { api } from "~/trpc/server";
import { CareerCountriesProvider } from "./_components/tier-name";

const MAX_INT = 2147483647;

/** Tells the screens of a career whether it has several countries; the pages answer a bad id. */
export default async function GameLayout({
	children,
	params,
}: {
	children: ReactNode;
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	const gameId = /^[1-9]\d*$/.test(id) ? Number(id) : null;
	const countries =
		gameId !== null && gameId <= MAX_INT
			? await api.game.countries({ gameId })
			: [];
	return (
		<CareerCountriesProvider several={countries.length > 1}>
			{children}
		</CareerCountriesProvider>
	);
}
