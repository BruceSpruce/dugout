"use client";

// The cup tabs of the cup screen (the cups of the career, the user's country first) on the shared `Tabs`: every tab's content is
// rendered by the server page, switching only swaps it and writes `?cup=<id>` into the URL
// (history.replaceState, no server round trip), so a reload or a shared link opens the same cup.

import { type TabItem, Tabs } from "~/components/ui/tabs";

export function CupTabs({
	tabs,
	initial,
}: {
	tabs: TabItem[];
	/** The tab shown first: the cup the server chose (`?cup=` or the cup with the nearest round). */
	initial: string;
}) {
	return (
		<Tabs
			className="w-full max-w-3xl gap-4"
			defaultValue={initial}
			key={initial}
			onValueChange={(id) => {
				const url = new URL(window.location.href);
				url.searchParams.set("cup", id);
				window.history.replaceState(window.history.state, "", url);
			}}
			panelClassName="flex flex-col gap-8"
			tabs={tabs}
		/>
	);
}
