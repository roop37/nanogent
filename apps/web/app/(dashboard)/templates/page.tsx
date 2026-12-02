import { TemplatesPage } from "@/components/templates-page";
import { pageUser } from "@/lib/server/auth";
import "../../task-composer.css";

export default async function Page() {
  const user = await pageUser();
  return <TemplatesPage userId={user.id} />;
}
