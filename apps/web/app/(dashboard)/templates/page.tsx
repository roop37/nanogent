import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { TemplateIcon } from "@/components/template-icon";
import { pageUser } from "@/lib/server/auth";
import { templates } from "@/lib/templates";

export default async function Page() {
  await pageUser();
  return (
    <div className="workspace-page templates-page">
      <header className="workspace-page-header">
        <div>
          <h1>Templates</h1>
          <p>Pick a starting point, then make the task your own.</p>
        </div>
      </header>
      <div className="template-grid">
        {templates.map((template) => (
          <article className="template-card" key={template.id}>
            <TemplateIcon id={template.id} />
            <h2>{template.title}</h2>
            <p>{template.description}</p>
            <Link
              href={`/runs/new?template=${template.id}`}
              aria-label={`Use template: ${template.title}`}
            >
              Use template <ArrowRight size={14} aria-hidden />
            </Link>
          </article>
        ))}
      </div>
    </div>
  );
}
