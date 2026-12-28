"use client";

// The open transfer window outside the transfers screen: the panel above the next match and the
// guard of every start (match, cup round, play-off stage), which would close the window.

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { Button, type ButtonSize, buttonClass } from "~/components/ui/button";
import { errorText } from "~/i18n/error-text";
import type { OpenWindowView } from "~/server/game/user-transfers";
import { amountFormat } from "./points-format";
import { startGate } from "./transfer-window-state";

export function TransferWindowPanel({
	gameId,
	seasonNo,
	open,
}: {
	gameId: number;
	seasonNo: number;
	open: OpenWindowView;
}) {
	const t = useTranslations("transfers");
	const te = useTranslations();
	const format = useFormatter();
	// A live match has already closed the window for good.
	if (open.block === "matchInProgress") return null;
	const { purchases, sales } = open.trades;
	const waiting = open.requestsLeft > 0;

	return (
		<section
			aria-labelledby="transfer-window-title"
			className="border-primary bg-highlight text-foreground flex flex-col gap-2 rounded-lg border-2 p-3"
		>
			<h2 className="text-lg font-bold" id="transfer-window-title">
				{t("open.title")} · {t(`title.${open.window}`, { season: seasonNo })}
			</h2>
			<p className="text-sm">
				{t("open.left", {
					purchases: purchases.left,
					purchasesMax: purchases.max,
					sales: sales.left,
					salesMax: sales.max,
				})}
			</p>
			<p className="text-sm font-semibold">
				{t("open.balance", {
					points: format.number(open.balance, amountFormat(open.balance)),
				})}
			</p>
			{waiting ? (
				<p className="text-sm font-bold">
					{t("open.requests", { n: open.requestsLeft })}
				</p>
			) : null}
			{open.block === "offersPending" ? (
				<p className="text-sm">{errorText(te, { code: open.block })}</p>
			) : (
				<>
					<p className="text-sm">{t("open.closes")}</p>
					<Link
						className={`${buttonClass()} self-start`}
						href={`/game/${gameId}/transfery`}
					>
						{waiting ? t("open.goRequests") : t("open.go")}
					</Link>
				</>
			)}
		</section>
	);
}

/**
 * Wraps a control that starts play. In an open window the first click only asks: the window closes
 * with the match or the stage. While players ask to leave, a link to the transfers stands in for the start.
 */
export function TransferStartGate({
	gameId,
	open,
	label,
	size,
	stage = false,
	disabled = false,
	children,
}: {
	gameId: number;
	open: OpenWindowView | null;
	/** Label of the start when nothing has to be asked. */
	label: string;
	size?: ButtonSize;
	/** The start plays a stage without a match of the user (a cup or play-off round). */
	stage?: boolean;
	disabled?: boolean;
	/** The control that really starts, with the label to show. */
	children: (label: string) => ReactNode;
}) {
	const t = useTranslations("transfers.open");
	const [asking, setAsking] = useState(false);
	const gate = startGate(open);
	const href = `/game/${gameId}/transfery`;

	if (gate === "free") return children(label);
	if (gate === "requests") {
		return (
			<Link className={buttonClass("primary", size)} href={href}>
				{t("goRequests")}
			</Link>
		);
	}
	if (!asking) {
		return (
			<Button disabled={disabled} onClick={() => setAsking(true)} size={size}>
				{label}
			</Button>
		);
	}
	return (
		<div className="border-primary bg-highlight text-foreground flex flex-col items-start gap-2 rounded-lg border p-3">
			<p className="text-sm font-semibold" role="alert">
				{t(stage ? "confirmStage" : "confirm")}
			</p>
			<div className="flex flex-wrap items-center gap-2">
				<Link className={buttonClass("primary", size)} href={href}>
					{t("go")}
				</Link>
				{children(t("goOn"))}
				<Button onClick={() => setAsking(false)} size={size} variant="ghost">
					{t("cancel")}
				</Button>
			</div>
		</div>
	);
}
