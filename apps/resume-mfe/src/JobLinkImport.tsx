import { useId, useState } from "react";
import { Button, Input } from "@resume-forge/shared";
import type { JobLinkResult } from "./resume-api";
import "./job-link.css";

/** Fills the job description from a public posting link; the text stays editable and nothing is sent to AI. */
export function JobLinkImport({
  read,
  current,
  disabled,
  onText,
}: {
  read: (url: string) => Promise<JobLinkResult>;
  current: string;
  disabled?: boolean;
  onText: (text: string) => void;
}) {
  const id = useId();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<
    | { tone: "error"; message: string }
    | { tone: "done"; message: string; imported: string; previous: string }
    | null
  >(null);
  const blocked = disabled || busy || !url.trim();
  async function submit() {
    if (blocked) return;
    setBusy(true);
    setStatus(null);
    try {
      const result = await read(url);
      setStatus({
        tone: "done",
        message: `Read from ${result.host}${result.truncated ? " and trimmed to 12,000 characters" : ""}. Review and edit the text before you continue.`,
        imported: result.text,
        previous: current,
      });
      onText(result.text);
    } catch (error) {
      setStatus({
        tone: "error",
        message:
          error instanceof Error && error.message
            ? error.message
            : "Could not read that link. Paste the job description instead.",
      });
    } finally {
      setBusy(false);
    }
  }
  // Undo is offered only while the imported text is still unedited.
  const undo =
    status?.tone === "done" &&
    status.previous.trim() &&
    current === status.imported
      ? status.previous
      : null;
  return (
    <div className="rf-job-link">
      <label className="rf-job-link-label" htmlFor={id}>
        Job posting link <span>(optional)</span>
      </label>
      <div className="rf-job-link-row">
        <Input
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          placeholder="https://"
          value={url}
          disabled={disabled || busy}
          aria-describedby={status ? `${id}-status` : undefined}
          invalid={status?.tone === "error"}
          onChange={(event) => {
            setUrl(event.target.value);
            if (status?.tone === "error") setStatus(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void submit();
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked}
          onClick={() => void submit()}
        >
          {busy ? "Reading…" : "Read posting"}
        </Button>
      </div>
      {status ? (
        <p
          id={`${id}-status`}
          className="rf-job-link-status"
          data-tone={status.tone}
          role={status.tone === "error" ? "alert" : "status"}
        >
          {status.message}
          {undo !== null ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                onText(undo);
                setStatus(null);
              }}
            >
              Undo
            </Button>
          ) : null}
        </p>
      ) : (
        <p className="rf-tool-hint rf-job-link-hint">
          Public pages only. Pages that need sign-in, such as LinkedIn, may not
          open; paste the description instead.
        </p>
      )}
    </div>
  );
}
