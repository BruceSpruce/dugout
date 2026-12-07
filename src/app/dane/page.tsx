import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { DataScreen } from "./_components/data-screen";

export const dynamic = "force-dynamic";

export default async function DataPage() {
	const overview = await api.data.overview();
	const t = await getTranslations("data");

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href="/">{t("back")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
			</div>
			<DataScreen initial={overview} />
		</PageShell>
	);
}
