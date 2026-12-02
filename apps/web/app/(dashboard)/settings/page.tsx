import { SettingsPage } from "@/components/settings-page";
import { pageUser } from "@/lib/server/auth";
import { settings } from "@/lib/server/settings";

export default async function Page() {
  const { name, email } = await pageUser();
  const { catalog, maxCost } = settings();
  return (
    <SettingsPage
      account={{ name, email }}
      maxCost={maxCost}
      models={catalog.map(({ provider, id, ...option }) => ({
        provider,
        id,
        ...("label" in option && { label: option.label }),
      }))}
    />
  );
}
