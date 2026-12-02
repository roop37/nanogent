"use client";

import { ArrowRight, Bookmark, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useSavedTemplates } from "@/lib/saved-templates";
import { type TaskTemplate, templates } from "@/lib/templates";
import { TemplateEditor } from "./template-editor";
import { TemplateIcon } from "./template-icon";
import { Button } from "./ui/button";

function TemplateCard({ item, edit }: { item: TaskTemplate; edit?: () => void }) {
  return (
    <article className="task-template-card">
      <div className="task-template-card-top">
        <TemplateIcon id={item.id} />
        {edit && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Edit ${item.title}`}
            onClick={edit}
          >
            <Pencil aria-hidden />
          </Button>
        )}
      </div>
      <h3>{item.title}</h3>
      <p>{item.description}</p>
      <Link href={`/runs/new?template=${item.id}`} aria-label={`Use template: ${item.title}`}>
        Use template <ArrowRight size={14} aria-hidden />
      </Link>
    </article>
  );
}

export function TemplatesPage({ userId }: { userId: string }) {
  const library = useSavedTemplates(userId);
  const [editor, setEditor] = useState<Partial<TaskTemplate>>();
  const [message, setMessage] = useState("");

  return (
    <div className="workspace-page task-templates-page">
      <header className="workspace-page-header">
        <div>
          <h1>Templates</h1>
          <p>Start with a ready-made prompt or save one you use often.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => setEditor({})}>
          <Plus aria-hidden /> New template
        </Button>
      </header>
      <section aria-labelledby="built-in-templates">
        <h2 id="built-in-templates">Built in</h2>
        <div className="task-templates-grid">
          {templates.map((item) => (
            <TemplateCard item={item} key={item.id} />
          ))}
        </div>
      </section>
      <section aria-labelledby="saved-templates">
        <h2 id="saved-templates">Saved templates</h2>
        {library.saved.length ? (
          <div className="task-templates-grid">
            {library.saved.map((item) => (
              <TemplateCard item={item} key={item.id} edit={() => setEditor(item)} />
            ))}
          </div>
        ) : (
          <div className="task-templates-empty">
            <Bookmark size={17} aria-hidden />
            <p>Templates you save in this browser will appear here.</p>
          </div>
        )}
        {message && <output>{message}</output>}
      </section>
      {editor && (
        <TemplateEditor
          initial={editor}
          onClose={() => setEditor(undefined)}
          onSave={(item) => {
            if (!library.save(item)) return false;
            setEditor(undefined);
            setMessage(`Saved “${item.title}”.`);
            return true;
          }}
          onRemove={(id) => {
            if (!library.remove(id)) return false;
            setEditor(undefined);
            setMessage("Template deleted.");
            return true;
          }}
        />
      )}
    </div>
  );
}
