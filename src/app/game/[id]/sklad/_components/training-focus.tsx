"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import {
	TRAINING_FOCUS_IDS,
	type TrainingFocus,
} from "~/engine/player-development";
import { errorText } from "~/i18n/error-text";
import { api } from "~/trpc/react";

/** Choice of the training focus of the user's club; saved for the next league steps. */
export function TrainingFocusPicker({
	gameId,
	initial,
}: {
	gameId: number;
	initial: TrainingFocus;
}) {
	const t = useTranslations("training");
	const te = useTranslations();
	const [focus, setFocus] = useState<TrainingFocus>(initial);
	const save = api.game.saveTraining.useMutation();

	return (
		<section className="flex w-full max-w-4xl flex-col gap-2 rounded-lg bg-white/10 p-4">
			<h2 className="text-lg font-bold">{t("title")}</h2>
			<p className="text-sm text-green-100">{t("hint")}</p>
			<div className="flex flex-wrap items-center gap-3">
				<select
					aria-label={t("focusLabel")}
					className="rounded bg-[#071a0e]/80 px-2 py-1 text-white ring-1 ring-white/20"
					onChange={(e) => {
						setFocus(e.target.value as TrainingFocus);
						if (save.isSuccess || save.isError) save.reset();
					}}
					value={focus}
				>
					{TRAINING_FOCUS_IDS.map((id) => (
						<option key={id} value={id}>
							{t(`focus.${id}`)}
						</option>
					))}
				</select>
				<button
					className="rounded bg-green-500 px-4 py-1.5 font-bold text-[#071a0e] hover:bg-green-400 disabled:opacity-50"
					disabled={save.isPending}
					onClick={() => save.mutate({ gameId, focus })}
					type="button"
				>
					{t("save")}
				</button>
				{save.isSuccess ? (
					<span className="text-green-200">{t("saved")}</span>
				) : null}
				{save.error ? (
					<span className="text-red-300">{errorText(te, save.error)}</span>
				) : null}
			</div>
		</section>
	);
}
