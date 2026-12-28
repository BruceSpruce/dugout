"use client";

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import type { AttributeId } from "~/engine/attributes";
import { TRAINING_AREAS } from "~/engine/paid-training";
import type { TrainingArea } from "~/engine/player-development";
import { appErrorOf, errorText } from "~/i18n/error-text";
import type { TrainingView } from "~/server/game/paid-training";
import { api } from "~/trpc/react";
import { useNameWithFlag } from "../../_components/player-flag";
import {
	isCurrentSession,
	kindFacts,
	playersOfArea,
	pointsFormat,
	shownBalance,
	type TrainingKind,
	validPlayer,
} from "./paid-training-view";

const KINDS: TrainingKind[] = ["team", "individual"];

const fieldClass =
	"bg-surface text-foreground ring-border rounded px-2 py-1 ring-1";

/**
 * Paid training of the user's club: buy a team or an individual session with coach points and see
 * the result. A purchase refreshes the page data (the lineup editor keeps its unsaved selection and
 * only gets the new squad), also after an error such as a round that has moved on.
 */
export function PaidTraining({
	gameId,
	view,
}: {
	gameId: number;
	view: TrainingView;
}) {
	const t = useTranslations("paidTraining");
	const tTraining = useTranslations("training");
	const tAttr = useTranslations("attributes");
	const tPos = useTranslations("labels.position");
	const te = useTranslations();
	const format = useFormatter();
	const nameWithFlag = useNameWithFlag();
	const router = useRouter();
	const utils = api.useUtils();
	const [refreshing, startRefresh] = useTransition();

	const [kind, setKind] = useState<TrainingKind>("team");
	const [area, setArea] = useState<TrainingArea>("attack");
	const [chosen, setChosen] = useState<number | null>(null);

	const pay = api.game.payTraining.useMutation({
		onSettled: () => {
			// Injured players change what the lineup editor may propose.
			void utils.game.aiLineup.invalidate();
			startRefresh(() => router.refresh());
		},
	});

	const num = (x: number) => format.number(x, pointsFormat);
	const gainText = (x: number) =>
		format.number(x, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	const clear = () => {
		if (pay.isError) pay.reset();
	};

	// Derived at render, so a player injured by a session drops out of the selection.
	const options = playersOfArea(view, area);
	const playerId = validPlayer(view, area, chosen);
	const trained = kind === "team" ? options.length : playerId === null ? 0 : 1;
	const facts = kindFacts(kind);
	const pending = pay.isPending || refreshing;
	const canPay =
		view.unavailable === null && view.price !== null && trained > 0 && !pending;

	const submit = () => {
		if (!canPay) return;
		if (kind === "individual" && playerId === null) return;
		pay.mutate({
			gameId,
			seasonNo: view.seasonNo,
			round: view.round,
			choice:
				kind === "team" || playerId === null
					? { kind: "team", area }
					: { kind: "individual", area, playerId },
		});
	};

	// An error the refreshed panel already gives as its reason is not shown twice.
	const errorCode = appErrorOf(pay.error)?.code;
	const error =
		!pay.error || (errorCode && errorCode === view.unavailable)
			? null
			: errorCode === "roundMoved"
				? t("moved")
				: errorText(te, pay.error);

	const session = view.session;
	const current = isCurrentSession(view);

	return (
		<Panel
			bodyClassName="flex flex-col gap-3"
			className="w-full max-w-4xl"
			padding="lg"
		>
			<h2 className="text-lg font-bold">{t("title")}</h2>
			<p className="text-foreground text-sm">
				{t("hint", { max: view.sessions.max })}
			</p>
			<dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
				<div className="flex gap-1">
					<dt className="text-muted-foreground">{t("balance")}</dt>
					<dd className="font-semibold">{num(shownBalance(view.balance))}</dd>
				</div>
				{view.price !== null ? (
					<div className="flex gap-1">
						<dt className="text-muted-foreground">{t("price")}</dt>
						<dd className="font-semibold">{num(view.price)}</dd>
					</div>
				) : null}
				<div className="flex gap-1">
					<dt className="text-muted-foreground">{t("sessions")}</dt>
					<dd className="font-semibold">
						{t("sessionsValue", {
							left: view.sessions.left,
							max: view.sessions.max,
						})}
					</dd>
				</div>
			</dl>

			<fieldset
				className="flex min-w-0 flex-col gap-3"
				disabled={view.unavailable !== null || pending}
			>
				<legend className="sr-only">{t("title")}</legend>
				<div className="flex flex-wrap gap-4">
					{KINDS.map((k) => (
						<label className="flex items-center gap-1.5" key={k}>
							<input
								checked={kind === k}
								name="paid-training-kind"
								onChange={() => {
									clear();
									setKind(k);
								}}
								type="radio"
								value={k}
							/>
							{t(`kind.${k}`)}
						</label>
					))}
				</div>
				<div className="flex flex-wrap items-center gap-3">
					<label className="flex items-center gap-2">
						<span className="text-muted-foreground text-sm">
							{t("areaLabel")}
						</span>
						<select
							className={fieldClass}
							onChange={(e) => {
								clear();
								setArea(e.target.value as TrainingArea);
							}}
							value={area}
						>
							{TRAINING_AREAS.map((a) => (
								<option key={a} value={a}>
									{tTraining(`focus.${a}`)}
								</option>
							))}
						</select>
					</label>
					{kind === "individual" ? (
						<label className="flex min-w-0 items-center gap-2">
							<span className="text-muted-foreground text-sm">
								{t("playerLabel")}
							</span>
							<select
								className={`${fieldClass} max-w-full min-w-0`}
								onChange={(e) => {
									clear();
									setChosen(
										e.target.value === "" ? null : Number(e.target.value),
									);
								}}
								value={playerId ?? ""}
							>
								<option value="">{t("playerPlaceholder")}</option>
								{options.map((p) => (
									<option key={p.playerId} value={p.playerId}>
										{t("playerOption", {
											name: nameWithFlag(p.name, p.nationality),
											position: tPos(p.position),
											overall: format.number(p.overall, {
												maximumFractionDigits: 0,
											}),
										})}
									</option>
								))}
							</select>
						</label>
					) : null}
				</div>
			</fieldset>

			<ul className="text-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
				{options.length === 0 ? (
					<li>{t("noPlayers")}</li>
				) : kind === "team" ? (
					<li>{t("trained", { n: options.length })}</li>
				) : null}
				<li>
					{t(`chance.${kind}`, {
						chance: format.number(facts.chance, { style: "percent" }),
						gain: gainText(facts.gain),
					})}
				</li>
				<li>{t("ranking")}</li>
				{kind === "team" ? <li>{t("injuryWarning")}</li> : null}
			</ul>

			<div className="flex flex-wrap items-center gap-3">
				{view.unavailable !== null ? (
					<p className="text-muted-foreground text-sm" role="status">
						{errorText(te, { code: view.unavailable })}
					</p>
				) : (
					<Button
						aria-busy={pending}
						disabled={!canPay || (kind === "individual" && playerId === null)}
						onClick={submit}
						type="button"
					>
						{pending ? t("paying") : t("pay", { price: num(view.price ?? 0) })}
					</Button>
				)}
				<div role="alert">
					{error ? <span className="text-danger text-sm">{error}</span> : null}
				</div>
			</div>

			{session ? (
				<section
					aria-label={current ? t("result.current") : t("result.previous")}
					className="border-border flex flex-col gap-1 border-t pt-3 text-sm"
				>
					<h3 className="font-semibold">
						{current ? t("result.current") : t("result.previous")}
					</h3>
					<p className="text-muted-foreground">
						{session.kind === "team"
							? t("result.team", {
									area: tTraining(`focus.${session.area}`),
									cost: num(session.cost),
								})
							: t("result.individual", {
									area: tTraining(`focus.${session.area}`),
									player: session.player?.name ?? "",
									cost: num(session.cost),
								})}
					</p>
					{session.gains.length === 0 ? (
						<p>{t("result.noGains")}</p>
					) : (
						<ul className="flex flex-col gap-0.5">
							{session.gains.map((g) => (
								<li key={`${g.playerId}-${g.attribute}`}>
									{t("result.gain", {
										name: g.name,
										attribute: tAttr(g.attribute as AttributeId),
										gain: gainText(g.gain),
									})}
								</li>
							))}
						</ul>
					)}
					{session.injuries.length > 0 ? (
						<ul className="text-danger flex flex-col gap-0.5">
							{session.injuries.map((i) => (
								<li key={i.playerId}>
									{t("result.injury", { name: i.name, n: i.matches })}
								</li>
							))}
						</ul>
					) : null}
				</section>
			) : null}
		</Panel>
	);
}
