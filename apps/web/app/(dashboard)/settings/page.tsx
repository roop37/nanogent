import { SettingsPage } from "@/components/settings-page";
import { pageUser } from "@/lib/server/auth";

export default async function Page() {
  await pageUser();
  return <SettingsPage />;
}
