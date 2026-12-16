"use client";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DatasetErrorNotice } from "./DatasetFeedback";
import { datasetApi } from "@/lib/dataset/api";
import type { Contribution, DatasetLabel, ProposedLabelUpdateResult } from "@/lib/dataset/types";

export default function EditProposedLabelForm({
  contribution,
  labels,
  onSaved,
}: {
  contribution: Contribution;
  labels: DatasetLabel[];
  onSaved: (updated: ProposedLabelUpdateResult) => void;
}) {
  const t = useTranslations("workspace.contributions");
  const datalistId = useId();
  const inputId = useId();
  const currentCatalog = labels.find(label => label.id === contribution.proposed_label_id);
  const initialWord = currentCatalog?.display_name || contribution.proposed_label_text || "";

  const [editing, setEditing] = useState(false);
  const [word, setWord] = useState(initialWord);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (contribution.status !== "PENDING") return null;

  const trimmed = word.trim();
  const matched = labels.find(label => label.display_name.trim().toLowerCase() === trimmed.toLowerCase());
  const unchanged = matched
    ? matched.id === contribution.proposed_label_id && !contribution.proposed_label_text
    : !contribution.proposed_label_id && trimmed === (contribution.proposed_label_text || "").trim();

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmed || unchanged || saving) return;
    setSaving(true);
    setError(null);
    try {
      const input = matched
        ? { expected_revision: contribution.revision, proposed_label_id: matched.id }
        : { expected_revision: contribution.revision, proposed_label_text: trimmed };
      const updated = await datasetApi.updateProposedLabel(contribution.id, input);
      setEditing(false);
      onSaved(updated);
    } catch (cause) {
      setError(cause);
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setWord(initialWord);
            setError(null);
            setEditing(true);
          }}
        >
          <Pencil className="size-3.5" aria-hidden="true" />
          {t("editProposedWordAction")}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-3 rounded-sm border border-cohere-hairline bg-cohere-stone/40 p-3">
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-xs font-medium">{t("editProposedWordLabel")}</label>
        <input
          id={inputId}
          type="text"
          maxLength={160}
          autoComplete="off"
          list={datalistId}
          disabled={saving}
          value={word}
          onChange={event => setWord(event.target.value)}
          placeholder={t("wordPlaceholder")}
          className="block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm"
        />
        <datalist id={datalistId}>
          {labels.map(label => <option value={label.display_name} key={label.id} />)}
        </datalist>
        <p className="text-xs leading-5 text-cohere-body-muted">{t("editProposedWordHint")}</p>
      </div>
      {error != null && <DatasetErrorNotice error={error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!trimmed || unchanged || saving} isLoading={saving}>
          <Check className="size-3.5" aria-hidden="true" />
          {t("saveProposedWordAction")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={() => {
            setEditing(false);
            setError(null);
            setWord(initialWord);
          }}
        >
          {t("cancelEditAction")}
        </Button>
      </div>
    </form>
  );
}
