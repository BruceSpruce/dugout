"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect } from "react";

import { api } from "~/trpc/react";

/** The game id of a `/game/<id>/...` path; null elsewhere or when the id is not a number. */
function gameIdOf(pathname: string | null): number | null {
	const m = /^\/game\/([1-9]\d*)(?:\/|$)/.exec(pathname ?? "");
	if (!m) return null;
	const n = Number(m[1]);
	return Number.isSafeInteger(n) && n <= 2147483647 ? n : null;
}

/** The live match screen `/game/<id>/mecz` (and below): no way out while the clock may run. */
function isMatchPath(pathname: string | null): boolean {
	return /^\/game\/[^/]+\/mecz(?:\/|$)/.test(pathname ?? "");
}

/** Envelope with the unread count in the global bar; only on the screens of a game. */
export function InboxButton() {
	const pathname = usePathname();
	const gameId = isMatchPath(pathname) ? null : gameIdOf(pathname);
	const t = useTranslations("inbox");
	const unread = api.game.inboxUnread.useQuery(
		{ gameId: gameId ?? 1 },
		{ enabled: gameId !== null, refetchOnWindowFocus: false, retry: false },
	);
	const { refetch } = unread;

	// biome-ignore lint/correctness/useExhaustiveDependencies: the path change is the trigger.
	useEffect(() => {
		if (gameId !== null) void refetch();
	}, [pathname]);

	if (gameId === null) return null;
	const count = unread.data?.count ?? 0;
	const label = count > 0 ? t("openUnread", { count }) : t("open");
	return (
		<Link
			aria-label={label}
			className="border-border bg-surface text-foreground hover:bg-surface-muted relative rounded-md border px-2 py-1 text-xs font-bold shadow"
			href={`/game/${gameId}/poczta`}
			title={label}
		>
			✉️
			{count > 0 ? (
				<span className="bg-danger text-surface text-2xs absolute -top-1.5 -right-1.5 min-w-4 rounded-full px-1 text-center leading-4 font-bold tabular-nums">
					{count > 99 ? "99+" : count}
				</span>
			) : null}
		</Link>
	);
}
