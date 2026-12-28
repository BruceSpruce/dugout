"use client";

// The inbox: messages newest first, unread highlighted; a click marks the message read and opens
// its target. Rendered from ids and numbers in the language of the reader.

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "~/components/ui/button";
import { Pagination } from "~/components/ui/pagination";
import { useFitPageSize } from "~/components/ui/use-fit-page-size";
import { useTable } from "~/components/ui/use-table";
import { CALENDAR, playoffStageOf } from "~/engine/world-calendar";
import { cupKeyOf, cupRoundKey } from "~/i18n/labels";
import { api, type RouterOutputs } from "~/trpc/react";
import { useTierName } from "../../_components/tier-name";

type Inbox = RouterOutputs["game"]["inbox"];
type Item = Inbox["messages"][number];

const ACCESSORS = { id: (m: Item) => m.id };

export function InboxList({
	gameId,
	initial,
	renderedAt,
}: {
	gameId: number;
	initial: Inbox;
	renderedAt: number;
}) {
	const t = useTranslations("inbox");
	const tcup = useTranslations("round.cup");
	const tleague = useTranslations("career.league");
	const tround = useTranslations("round");
	const tgoal = useTranslations("goal.outcome");
	const tmove = useTranslations("history.move");
	const tierName = useTierName();
	const format = useFormatter();
	const router = useRouter();
	const utils = api.useUtils();
	const query = api.game.inbox.useQuery(
		{ gameId },
		{
			initialData: initial,
			initialDataUpdatedAt: renderedAt,
			refetchOnWindowFocus: false,
		},
	);
	const read = api.game.readMessage.useMutation();
	const readAll = api.game.readAllMessages.useMutation();
	const messages = query.data.messages;
	const unread = messages.filter((m) => m.readAt === null).length;

	const fit = useFitPageSize();
	const table = useTable(messages, {
		accessors: ACCESSORS,
		pageSize: fit.pageSize,
	});

	const refresh = async () => {
		await Promise.all([
			utils.game.inbox.invalidate(),
			utils.game.inboxUnread.invalidate(),
		]);
	};

	const open = async (m: Item) => {
		if (m.readAt === null) {
			try {
				await read.mutateAsync({ gameId, messageId: m.id });
			} catch {
				// the target still opens; the message stays unread
			}
			void refresh();
		}
		router.push(m.href);
	};

	const markAll = async () => {
		try {
			await readAll.mutateAsync({ gameId });
		} finally {
			await refresh();
		}
	};

	/** Season and the calendar place the message belongs to. */
	const placeOf = (m: Item) => {
		const p = m.params;
		const cupRound =
			m.kind === "cupDraw" && "userIn" in p
				? { cup: p.cup, round: p.round }
				: (CALENDAR.cupAt(m.position, query.data.country) ??
					CALENDAR.cupsAt(m.position)[0] ??
					null);
		if (cupRound !== null) {
			return tround("cup.subtitle", {
				season: m.seasonNo,
				cup: tleague(cupKeyOf(cupRound.cup)),
				round: tcup(cupRoundKey(cupRound.cup, cupRound.round)),
			});
		}
		const playoff = CALENDAR.playoffRoundOf(m.position, query.data.country);
		if (playoff !== null) {
			const stage = playoffStageOf(playoff, query.data.country);
			if (stage) {
				return tround("playoffs.header", {
					season: m.seasonNo,
					id: stage,
					stage: tround(`playoffs.stage.${stage}`),
				});
			}
		}
		const step = CALENDAR.leagueStepOf(m.position);
		if (step !== null) {
			return t("place.league", { season: m.seasonNo, step });
		}
		return tround("seasonEnd", { season: m.seasonNo });
	};

	const content = (m: Item): { title: string; lines: string[] } => {
		const p = m.params;
		if (m.kind === "cupDraw" && "userIn" in p) {
			const round = tcup(cupRoundKey(p.cup, p.round));
			const opponent =
				p.opponentClubId === null ? undefined : m.clubNames[p.opponentClubId];
			const line = !p.userIn
				? t("cupDraw.out")
				: opponent
					? t("cupDraw.opponent", { club: opponent })
					: t("cupDraw.noOpponent");
			return {
				title: t("cupDraw.title", { cup: tleague(cupKeyOf(p.cup)), round }),
				lines: [line],
			};
		}
		if (m.kind === "coachOffers" && "count" in p) {
			return {
				title: t("coachOffers.title", { window: t(`window.${p.window}`) }),
				lines: [t("coachOffers.body", { count: p.count })],
			};
		}
		if (m.kind === "transfers" && "count" in p) {
			return {
				title: t("transfers.title", { window: t(`window.${p.window}`) }),
				lines: [t("transfers.body", { count: p.count })],
			};
		}
		if (m.kind === "coachWindow" && "sacked" in p) {
			return {
				title: t("coachWindow.title", { window: t(`window.${p.window}`) }),
				lines: [t("coachWindow.body", { sacked: p.sacked, hired: p.hired })],
			};
		}
		if (m.kind === "seasonEnd" && "tier" in p) {
			const club = m.clubNames[p.clubId] ?? String(p.clubId);
			const tier = tierName(p.tier);
			const lines = [
				p.place === null
					? t("seasonEnd.bodyNoPlace", { club, tier })
					: t("seasonEnd.body", { club, tier, place: p.place }),
			];
			if (p.outcome) {
				lines.push(t("seasonEnd.outcome", { outcome: tgoal(p.outcome) }));
			}
			if (p.move) lines.push(t("seasonEnd.move", { move: tmove(p.move) }));
			return {
				title: t("seasonEnd.title", { season: m.seasonNo }),
				lines,
			};
		}
		if (m.kind === "worldMoves" && "promoted" in p) {
			return {
				title: t("worldMoves.title"),
				lines: [
					t("worldMoves.body", {
						promoted: p.promoted,
						relegated: p.relegated,
					}),
				],
			};
		}
		if (m.kind === "generations" && "worldJoined" in p) {
			if (p.clubId === null) {
				return {
					title: t("generations.title"),
					lines: [
						t("generations.world", {
							joined: p.worldJoined,
							retired: p.worldRetired,
						}),
					],
				};
			}
			const names = (ids: number[]) =>
				format.list(ids.map((id) => m.playerNames[id] ?? String(id)));
			return {
				title: t("generations.titleClub", {
					club: m.clubNames[p.clubId] ?? String(p.clubId),
				}),
				lines: [
					p.joined.length === 0
						? t("generations.noJoined")
						: t("generations.joined", {
								count: p.joined.length,
								names: names(p.joined),
							}),
					p.retired.length === 0
						? t("generations.noRetired")
						: t("generations.retired", {
								count: p.retired.length,
								names: names(p.retired),
							}),
				],
			};
		}
		return { title: m.kind, lines: [] };
	};

	if (messages.length === 0) {
		return <p className="text-foreground">{t("empty")}</p>;
	}

	return (
		<>
			<div className="mb-2 flex justify-end">
				<Button
					disabled={unread === 0 || readAll.isPending}
					onClick={() => void markAll()}
					size="sm"
					variant="secondary"
				>
					{t("markAll")}
				</Button>
			</div>
			<table className="w-full text-sm" ref={fit.ref}>
				<tbody>
					{table.rows.map((m) => {
						const { title, lines } = content(m);
						const isUnread = m.readAt === null;
						return (
							<tr className="border-border border-b" key={m.id}>
								<td className="p-0">
									<button
										className={`hover:bg-surface-muted w-full px-2 py-2 text-left ${
											isUnread ? "bg-surface-muted" : ""
										}`}
										onClick={() => void open(m)}
										type="button"
									>
										<span className="text-muted-foreground block text-xs">
											{placeOf(m)}
										</span>
										<span
											className={`block ${isUnread ? "font-bold" : "font-semibold"}`}
										>
											{isUnread ? (
												<span className="bg-primary text-primary-foreground text-2xs mr-2 rounded px-1.5 py-0.5 font-bold">
													{t("unread")}
												</span>
											) : null}
											{title}
										</span>
										{lines.map((line) => (
											<span className="text-foreground block" key={line}>
												{line}
											</span>
										))}
									</button>
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
			<Pagination
				onPage={table.setPage}
				page={table.page}
				pages={table.pages}
			/>
		</>
	);
}
