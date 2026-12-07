"use client";

import { useFormatter, useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";

import { appErrorOf, errorText } from "~/i18n/error-text";
import { leagueKeyOf } from "~/i18n/labels";
import type { AppErrorData } from "~/server/app-error";
import type {
	DataOverview,
	ImportState,
	LeagueOverview,
} from "~/server/data/imports";
import { api } from "~/trpc/react";

const POLL_MS = 2000;
const TERMS_URL = "https://www.api-football.com/terms";
const NO_KEY_HINT_ID = "data-no-key-hint";

// Same format as the input of data.setKey.
const KEY_FORMAT = /^[A-Za-z0-9_-]{20,128}$/;

/** The button of a league row; null = nothing to start. */
const ACTION: Record<ImportState, "download" | "resume" | "retry" | null> = {
	none: "download",
	starting: null,
	running: null,
	interrupted: "resume",
	waiting: "resume",
	failed: "retry",
	calibrationFailed: null,
	ready: null,
};

const STATE_CLASS: Record<ImportState, string> = {
	none: "text-muted-foreground",
	starting: "text-muted-foreground",
	running: "text-muted-foreground",
	interrupted: "text-warning",
	waiting: "text-warning",
	failed: "text-danger",
	calibrationFailed: "text-danger",
	ready: "text-success",
};

const isActive = ({ state }: LeagueOverview) =>
	state === "starting" || state === "running";

/** Own API key, daily limit and the real squads of the career leagues. */
export function DataScreen({ initial }: { initial: DataOverview }) {
	const t = useTranslations();
	const overview = api.data.overview.useQuery(undefined, {
		initialData: initial,
		refetchInterval: (query) =>
			query.state.data?.leagues.some(isActive) ? POLL_MS : false,
	});
	const { hasKey, quota, leagues } = overview.data;

	return (
		<>
			<section className="text-foreground flex w-full max-w-3xl flex-col gap-2 text-sm">
				<p>{t("data.intro")}</p>
				<p>
					{t("data.responsibility")}{" "}
					<a
						className="text-link hover:text-foreground underline"
						href={TERMS_URL}
						rel="noreferrer"
						target="_blank"
					>
						{t("data.terms")}
					</a>
				</p>
			</section>
			<KeySection hasKey={hasKey} quota={quota} />
			<LeagueSection hasKey={hasKey} leagues={leagues} />
			{overview.error ? (
				<p className="text-danger w-full max-w-3xl" role="alert">
					{errorText(t, overview.error)}
				</p>
			) : null}
		</>
	);
}

type KeyFeedback =
	| { kind: "saved" | "removed" | "format" }
	| { kind: "error"; error: AppErrorData | null };

function KeySection({ hasKey, quota }: Pick<DataOverview, "hasKey" | "quota">) {
	const t = useTranslations();
	const utils = api.useUtils();
	const [apiKey, setApiKey] = useState("");
	const [feedback, setFeedback] = useState<KeyFeedback | null>(null);
	const refresh = () => utils.data.overview.invalidate();
	// gcTime 0: a finished mutation keeps its variables (the key) in the cache otherwise.
	const save = api.data.setKey.useMutation({ gcTime: 0, onSettled: refresh });
	const clear = api.data.clearKey.useMutation({ onSettled: refresh });
	const checkQuota = api.data.checkQuota.useMutation({ onSettled: refresh });
	const busy = save.isPending || clear.isPending;

	const showError = (e: unknown) =>
		setFeedback({ kind: "error", error: appErrorOf(e) });

	const submit = (e: FormEvent) => {
		e.preventDefault();
		const value = apiKey.trim();
		if (!KEY_FORMAT.test(value)) {
			setFeedback({ kind: "format" });
			return;
		}
		setFeedback(null);
		checkQuota.reset();
		save.mutate(
			{ apiKey: value },
			{
				onSuccess: () => {
					setApiKey("");
					setFeedback({ kind: "saved" });
				},
				onError: showError,
				onSettled: () => save.reset(),
			},
		);
	};

	const remove = () => {
		setFeedback(null);
		checkQuota.reset();
		clear.mutate(undefined, {
			onSuccess: () => setFeedback({ kind: "removed" }),
			onError: showError,
		});
	};

	const failed = feedback?.kind === "format" || feedback?.kind === "error";

	return (
		<section className="w-full max-w-3xl">
			<h2 className="mb-2 text-xl font-bold">{t("data.keyTitle")}</h2>
			<div className="border-border bg-surface flex flex-col gap-3 rounded-lg border p-4">
				<p aria-live="polite" className="text-sm font-semibold">
					{hasKey ? t("data.keySaved") : t("data.keyNone")}
				</p>
				<form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
					<label className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-sm">
						<span className="text-sm">{t("data.keyLabel")}</span>
						<input
							autoComplete="off"
							className="bg-surface text-foreground ring-border rounded px-2 py-1 ring-1"
							disabled={busy}
							onChange={(e) => setApiKey(e.target.value)}
							type="password"
							value={apiKey}
						/>
					</label>
					<button
						className="bg-primary text-primary-foreground hover:bg-primary/80 rounded px-3 py-1 font-bold disabled:opacity-50"
						disabled={busy || apiKey.trim() === ""}
						type="submit"
					>
						{t("data.keySave")}
					</button>
					{hasKey ? (
						<button
							className="border-border bg-surface hover:bg-danger hover:text-surface rounded border px-3 py-1 disabled:opacity-50"
							disabled={busy}
							onClick={remove}
							type="button"
						>
							{t("data.keyRemove")}
						</button>
					) : null}
				</form>
				<p
					aria-live="polite"
					className={`text-sm ${failed ? "text-danger" : "text-muted-foreground"}`}
				>
					{feedback === null
						? null
						: feedback.kind === "error"
							? errorText(t, feedback.error)
							: t(`data.keyFeedback.${feedback.kind}`)}
				</p>
				<p className="text-muted-foreground text-xs">{t("data.keyStorage")}</p>
				<div className="border-border flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
					<span aria-live="polite">
						{quota ? <QuotaText quota={quota} /> : t("data.quotaUnknown")}
					</span>
					<button
						className="border-border bg-surface hover:bg-surface-muted rounded border px-3 py-1 disabled:opacity-50"
						disabled={checkQuota.isPending || busy || !hasKey}
						onClick={() => checkQuota.mutate()}
						type="button"
					>
						{t("data.quotaCheck")}
					</button>
					{checkQuota.error ? (
						<span className="text-danger" role="alert">
							{errorText(t, checkQuota.error)}
						</span>
					) : null}
				</div>
			</div>
		</section>
	);
}

/** "used/limit, as of ..."; the time waits for the browser's time zone (no hydration mismatch). */
function QuotaText({ quota }: { quota: NonNullable<DataOverview["quota"]> }) {
	const t = useTranslations("data");
	const format = useFormatter();
	const [timeZone, setTimeZone] = useState<string | null>(null);
	useEffect(() => {
		setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
	}, []);
	const used = t("quota", { used: quota.usedToday, limit: quota.limitDay });
	if (timeZone === null) return used;
	return t("quotaAsOf", {
		quota: used,
		time: format.dateTime(quota.checkedAt, {
			day: "2-digit",
			month: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			timeZone,
		}),
	});
}

function LeagueSection({
	hasKey,
	leagues,
}: Pick<DataOverview, "hasKey" | "leagues">) {
	const t = useTranslations();
	const utils = api.useUtils();
	const start = api.data.start.useMutation({
		onSettled: () => utils.data.overview.invalidate(),
	});
	// Not `busy`: its process may end between two polls, and nothing would refresh it afterwards.
	// The server refuses a start that is still too early.
	const blocked = start.isPending || leagues.some(isActive);

	return (
		<section className="w-full max-w-3xl">
			<h2 className="mb-2 text-xl font-bold">{t("data.leaguesTitle")}</h2>
			{hasKey ? null : (
				<p className="text-warning mb-2 text-sm" id={NO_KEY_HINT_ID}>
					{t("data.noKeyHint")}
				</p>
			)}
			<ul className="border-border bg-surface flex flex-col rounded-lg border">
				{leagues.map((league) => {
					const action = league.inUse ? null : ACTION[league.state];
					const key = leagueKeyOf(league.leagueApiId);
					const name = key
						? t(`career.league.${key}`)
						: String(league.leagueApiId);
					return (
						<li
							className="border-border flex flex-col gap-1 border-t px-4 py-3 first:border-t-0"
							key={league.leagueApiId}
						>
							<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
								<span className="w-36 font-semibold">{name}</span>
								<span
									aria-live="polite"
									className={`flex-1 text-sm ${STATE_CLASS[league.state]}`}
								>
									<StateText league={league} />
								</span>
								{action ? (
									<button
										aria-describedby={hasKey ? undefined : NO_KEY_HINT_ID}
										aria-label={t("data.actionLabel", {
											action: t(`data.action.${action}`),
											league: name,
										})}
										className="bg-primary text-primary-foreground hover:bg-primary/80 rounded px-3 py-1 text-sm font-bold disabled:opacity-50"
										disabled={blocked}
										onClick={() =>
											start.mutate({ leagueApiId: league.leagueApiId })
										}
										type="button"
									>
										{t(`data.action.${action}`)}
									</button>
								) : null}
							</div>
							<LeagueDetails league={league} name={name} />
							{start.error &&
							start.variables?.leagueApiId === league.leagueApiId ? (
								<p className="text-danger text-sm" role="alert">
									{errorText(t, start.error)}
								</p>
							) : null}
						</li>
					);
				})}
			</ul>
		</section>
	);
}

/** State and, for a job that is not finished, its stage. */
function StateText({ league: { state, stage } }: { league: LeagueOverview }) {
	const t = useTranslations("data");
	const showStage =
		stage !== null &&
		(state === "running" || state === "interrupted" || state === "failed");
	return showStage
		? t("stateWithStage", {
				state: t(`state.${state}`),
				stage: t(`stage.${stage}`),
			})
		: t(`state.${state}`);
}

/** Progress, reason of a stop and what it means for new careers. */
function LeagueDetails({
	league,
	name,
}: {
	league: LeagueOverview;
	name: string;
}) {
	const t = useTranslations("data");
	const { state, error, detail, filesDone, filesTotal } = league;
	const unfinished =
		state === "running" ||
		state === "interrupted" ||
		state === "waiting" ||
		state === "failed";
	const stopped = state === "waiting" || state === "failed";

	return (
		<>
			{unfinished && filesTotal !== null && filesTotal > 0 ? (
				<div className="text-muted-foreground flex items-center gap-2 text-xs">
					<div
						aria-label={t("progressLabel", { league: name })}
						aria-valuemax={filesTotal}
						aria-valuemin={0}
						aria-valuenow={filesDone}
						className="bg-surface-muted h-1.5 flex-1 overflow-hidden rounded"
						role="progressbar"
					>
						<div
							className="bg-success h-full"
							style={{
								width: `${Math.min(100, (filesDone / filesTotal) * 100)}%`,
							}}
						/>
					</div>
					<span className="tabular-nums">
						{t("files", { done: filesDone, total: filesTotal })}
					</span>
				</div>
			) : null}
			{stopped ? (
				<p className="text-sm">
					{t(`error.${error ?? "internal"}`)}
					{detail ? (
						<span className="text-muted-foreground block text-xs break-words">
							{detail}
						</span>
					) : null}
				</p>
			) : null}
			{state === "calibrationFailed" ? (
				<p className="text-sm">
					{t("error.calibrationFailed")}{" "}
					{league.hasGenerated ? t("playsGenerated") : t("playsDownloaded")}
					{detail ? (
						<span className="text-muted-foreground block text-xs break-words">
							{t("calibrationReason", { detail })}
						</span>
					) : null}
				</p>
			) : null}
			{league.inUse && state !== "ready" ? (
				<p className="text-warning text-sm">{t("inUse")}</p>
			) : null}
		</>
	);
}
