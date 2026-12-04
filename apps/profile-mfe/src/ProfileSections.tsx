import { useEffect, useId, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  ConfirmDeleteDialog,
  Dialog,
  FormField,
  Input,
  Select,
  StudioLoading,
  Textarea,
} from "@resume-forge/shared";
import {
  SECTIONS,
  SectionApiError,
  candidatesFromExport,
  candidatesFromResume,
  exportProfile,
  fromValues,
  toValues,
  validate,
  type ImportCandidate,
  type ResumeSource,
  type SavedResume,
  type SectionClient,
  type SectionDef,
  type SectionEntry,
  type SectionKind,
  type SectionValues,
} from "./profile-sections";

type Entries = Record<SectionKind, SectionEntry[]>;
export interface ProfileDetails {
  fullName: string;
  location: string | null;
  professionalSummary: string | null;
}

const failureMessage = (error: unknown) => {
  const code = error instanceof SectionApiError ? error.code : "unavailable";
  return code === "revision_conflict"
    ? "Your profile changed in another tab or window. Reload the profile, then try again."
    : code === "section_limit"
      ? "This section is full. Remove an entry before adding another."
      : code === "not_found"
        ? "That entry no longer exists. Reload the profile."
        : code === "forbidden"
          ? "This profile isn’t available in the selected workspace."
          : code === "invalid_input"
            ? "Check the details and try again."
            : "Could not save. Check your connection and try again.";
};

/** Master-profile sections. Every write carries the profile revision and returns the next one. */
export function ProfileSections({
  client,
  resumes,
  details,
  revision,
  onRevision,
  onReload,
  reducedMotion,
}: {
  client: SectionClient;
  resumes: ResumeSource;
  details: ProfileDetails;
  revision: number;
  onRevision: (revision: number) => void;
  onReload: () => void;
  reducedMotion?: boolean;
}) {
  const [entries, setEntries] = useState<Entries | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<{
    def: SectionDef;
    entry?: SectionEntry;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    def: SectionDef;
    entry: SectionEntry;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    setLoadFailed(false);
    void Promise.all(
      SECTIONS.map((def) => client.list(def.kind, controller.signal)),
    )
      .then((lists) => {
        if (controller.signal.aborted) return;
        setEntries(
          Object.fromEntries(
            SECTIONS.map((def, i) => [def.kind, lists[i]?.entries ?? []]),
          ) as Entries,
        );
        const latest = Math.max(...lists.map((list) => list.revision));
        if (latest > revisionRef.current) onRevision(latest);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });
    return () => {
      alive.current = false;
      controller.abort();
    };
    // onRevision is a state setter wrapper; reloading on its identity would refetch every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, retry]);

  const save = async (
    def: SectionDef,
    payload: Record<string, unknown>,
    entry?: SectionEntry,
  ) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = entry
        ? await client.update(def.kind, entry.id, payload, revisionRef.current)
        : await client.add(def.kind, payload, revisionRef.current);
      if (!alive.current) return;
      onRevision(result.revision);
      setEntries(
        (current) =>
          current && {
            ...current,
            [def.kind]: entry
              ? current[def.kind].map((e) =>
                  e.id === entry.id ? result.entry : e,
                )
              : [...current[def.kind], result.entry],
          },
      );
      setEditing(null);
      setNotice(
        `${entry ? "Updated" : "Added"} ${def.heading(result.entry) || def.item}.`,
      );
    } catch (reason) {
      if (alive.current) setError(failureMessage(reason));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const remove = async () => {
    if (!deleting || busy) return;
    const { def, entry } = deleting;
    setBusy(true);
    setError("");
    try {
      const result = await client.remove(
        def.kind,
        entry.id,
        revisionRef.current,
      );
      if (!alive.current) return;
      onRevision(result.revision);
      setEntries(
        (current) =>
          current && {
            ...current,
            [def.kind]: current[def.kind].filter((e) => e.id !== entry.id),
          },
      );
      setDeleting(null);
      setNotice(`Removed ${def.heading(entry) || def.item}.`);
    } catch (reason) {
      if (alive.current) setError(failureMessage(reason));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  /** Adds reviewed facts one at a time, chaining the revision; stops at the first failure. */
  const addReviewed = async (selected: ImportCandidate[]) => {
    let added = 0;
    for (const item of selected) {
      try {
        const result = await client.add(
          item.kind,
          item.payload,
          revisionRef.current,
        );
        if (!alive.current) return { added, error: "" };
        revisionRef.current = result.revision;
        onRevision(result.revision);
        setEntries(
          (current) =>
            current && {
              ...current,
              [item.kind]: [...current[item.kind], result.entry],
            },
        );
        added += 1;
      } catch (reason) {
        return { added, error: failureMessage(reason) };
      }
    }
    setNotice(
      `Added ${String(added)} reviewed ${added === 1 ? "fact" : "facts"} to your master profile.`,
    );
    return { added, error: "" };
  };
  const download = () => {
    if (!entries) return;
    const blob = new Blob([exportProfile(details, entries)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "master-profile.json";
    link.click();
    URL.revokeObjectURL(url);
    setNotice(
      "Downloaded your master profile. Contact details are not included.",
    );
  };

  if (loadFailed)
    return (
      <div className="rf-profile-error" role="alert">
        <p>
          We couldn’t load your profile sections. Check your connection and
          retry.
        </p>
        <Button
          variant="outline"
          onClick={() => {
            setRetry((n) => n + 1);
          }}
        >
          Retry loading sections
        </Button>
      </div>
    );
  if (!entries)
    return (
      <div className="rf-profile-state">
        <StudioLoading compact reducedMotion={reducedMotion} />
      </div>
    );
  const conflict = error.startsWith("Your profile changed");
  return (
    <div className="rf-profile-sections" aria-busy={busy}>
      <div className="rf-profile-sections-head">
        <div>
          <h2>Experience and skills</h2>
          <p>
            Facts you can support, reused when you build or tailor a resume.
            Editing here never changes a saved resume.
          </p>
        </div>
        <div className="rf-profile-sections-actions">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setImporting(true);
            }}
          >
            Import facts
          </Button>
          <Button variant="ghost" size="sm" onClick={download}>
            Download profile
          </Button>
        </div>
      </div>
      <p className="rf-profile-save-status" role="status">
        {notice}
      </p>
      {error && !editing && !deleting ? (
        <div className="rf-profile-error" role="alert">
          <p>{error}</p>
          {conflict ? (
            <Button variant="outline" onClick={onReload}>
              Reload profile
            </Button>
          ) : null}
        </div>
      ) : null}
      {SECTIONS.map((def) => {
        const list = entries[def.kind];
        const full = list.length >= def.limit;
        return (
          <section
            key={def.kind}
            className="rf-profile-section"
            aria-label={def.label}
          >
            <header>
              <h3>
                {def.label} <span>{list.length}</span>
              </h3>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || full}
                title={full ? `Up to ${String(def.limit)} entries` : undefined}
                onClick={() => {
                  setError("");
                  setNotice("");
                  setEditing({ def });
                }}
              >
                Add {def.item}
              </Button>
            </header>
            {list.length ? (
              <ul>
                {list.map((entry) => {
                  const heading = def.heading(entry) || `Untitled ${def.item}`;
                  const facts = Array.isArray(entry.bulletPoints)
                    ? (entry.bulletPoints as string[])
                    : [];
                  return (
                    <li key={entry.id}>
                      <div>
                        <strong>{heading}</strong>
                        {def.detail(entry) ? (
                          <span>{def.detail(entry)}</span>
                        ) : null}
                        {facts.length ? (
                          <ul>
                            {facts.slice(0, 3).map((fact, i) => (
                              <li key={`${entry.id}-${String(i)}`}>{fact}</li>
                            ))}
                            {facts.length > 3 ? (
                              <li>{facts.length - 3} more</li>
                            ) : null}
                          </ul>
                        ) : null}
                      </div>
                      <div className="rf-profile-entry-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`Edit ${heading}`}
                          onClick={() => {
                            setError("");
                            setNotice("");
                            setEditing({ def, entry });
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`Remove ${heading}`}
                          onClick={() => {
                            setError("");
                            setNotice("");
                            setDeleting({ def, entry });
                          }}
                        >
                          Remove
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rf-profile-empty">
                No {def.label.toLowerCase()} yet.
              </p>
            )}
          </section>
        );
      })}
      {editing ? (
        <SectionDialog
          key={editing.entry?.id ?? editing.def.kind}
          def={editing.def}
          entry={editing.entry}
          busy={busy}
          error={error}
          onCancel={() => {
            if (!busy) {
              setEditing(null);
              setError("");
            }
          }}
          onSave={(payload) => void save(editing.def, payload, editing.entry)}
        />
      ) : null}
      <ConfirmDeleteDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(null);
            setError("");
          }
        }}
        title={`Remove this ${deleting?.def.item ?? "entry"}?`}
        description="It is removed from your master profile. Saved resumes keep their own copy."
        resourceName={
          deleting ? deleting.def.heading(deleting.entry) : undefined
        }
        confirmLabel="Remove"
        loading={busy}
        error={deleting ? error : undefined}
        onConfirm={() => void remove()}
      />
      {importing ? (
        <ImportDialog
          resumes={resumes}
          existing={entries}
          onClose={() => {
            setImporting(false);
          }}
          onAdd={addReviewed}
        />
      ) : null}
    </div>
  );
}

function SectionDialog({
  def,
  entry,
  busy,
  error,
  onCancel,
  onSave,
}: {
  def: SectionDef;
  entry?: SectionEntry;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSave: (payload: Record<string, unknown>) => void;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState<SectionValues>(() =>
    toValues(def, entry),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const current = def.kind === "experience" && values.isCurrent === true;
  useEffect(() => {
    if (Object.keys(errors).length)
      form.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [errors]);
  const submit = () => {
    // A current role has no end date; drop any left in the hidden field.
    const payload = fromValues(
      def,
      current ? { ...values, endDate: "" } : values,
    );
    const found = validate(def, payload);
    setErrors(found);
    if (!Object.keys(found).length) onSave(payload);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={`${entry ? "Edit" : "Add"} ${def.item}`}
      description="Add only facts you can support. Saved resumes don’t change."
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={busy}
            loadingText="Saving…"
          >
            Save {def.item}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        ref={form}
        noValidate
        className="rf-profile-section-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {error ? (
          <p className="rf-profile-form-error" role="alert">
            {error}
          </p>
        ) : null}
        {def.fields.map((field) => {
          if (field.name === "endDate" && current) return null;
          const set = (value: string | boolean) => {
            setValues((v) => ({ ...v, [field.name]: value }));
            setErrors(({ [field.name]: _drop, ...rest }) => rest);
          };
          if (field.type === "checkbox")
            return (
              <Checkbox
                key={field.name}
                label={field.label}
                checked={values[field.name] === true}
                disabled={busy}
                onChange={(event) => {
                  set(event.target.checked);
                }}
              />
            );
          const value =
            typeof values[field.name] === "string"
              ? (values[field.name] as string)
              : "";
          return (
            <FormField
              key={field.name}
              label={field.label}
              required={field.required}
              description={field.hint}
              error={errors[field.name]}
            >
              {(props) =>
                field.type === "textarea" || field.type === "lines" ? (
                  <Textarea
                    {...props}
                    rows={field.type === "lines" ? 6 : 4}
                    value={value}
                    maxLength={field.type === "lines" ? 21_000 : field.max}
                    disabled={busy}
                    onChange={(event) => {
                      set(event.target.value);
                    }}
                  />
                ) : (
                  <Input
                    {...props}
                    type={field.type === "url" ? "url" : "text"}
                    inputMode={field.type === "date" ? "numeric" : undefined}
                    placeholder={field.type === "date" ? "2024-05" : undefined}
                    value={value}
                    maxLength={field.type === "list" ? 1_600 : field.max}
                    disabled={busy}
                    onChange={(event) => {
                      set(event.target.value);
                    }}
                  />
                )
              }
            </FormField>
          );
        })}
      </form>
    </Dialog>
  );
}

function ImportDialog({
  resumes,
  existing,
  onClose,
  onAdd,
}: {
  resumes: ResumeSource;
  existing: Entries;
  onClose: () => void;
  onAdd: (
    selected: ImportCandidate[],
  ) => Promise<{ added: number; error: string }>;
}) {
  const [library, setLibrary] = useState<SavedResume[] | null>(null);
  const [source, setSource] = useState("");
  const [candidates, setCandidates] = useState<ImportCandidate[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    void resumes
      .list(controller.signal)
      .then((rows) => {
        if (controller.signal.aborted) return;
        setLibrary(rows);
        setSource(rows[0]?.id ?? "");
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLibrary([]);
          setMessage(
            "Your saved resumes couldn’t be loaded. You can still import a profile file.",
          );
        }
      });
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [resumes]);
  const review = (found: ImportCandidate[], from: string) => {
    setCandidates(found);
    setChosen(
      new Set(
        found.filter((c) => !c.duplicate && !c.problem).map((c) => c.key),
      ),
    );
    setMessage(
      found.length
        ? `Found ${String(found.length)} ${found.length === 1 ? "fact" : "facts"} in ${from}. Nothing is added until you choose.`
        : `No experience, education, projects, skills or certifications found in ${from}.`,
    );
  };
  const readResume = async () => {
    if (!source || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const content = await resumes.content(source);
      if (alive.current)
        review(
          candidatesFromResume(content, existing),
          library?.find((r) => r.id === source)?.title ?? "this resume",
        );
    } catch {
      if (alive.current)
        setMessage("That resume couldn’t be read. Try another one.");
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_000_000) {
      setMessage("Choose a profile file under 1 MB.");
      return;
    }
    const found = candidatesFromExport(await file.text(), existing);
    if (!alive.current) return;
    if (!found.length)
      setMessage(
        "That file isn’t a ResumeForge profile download, or it has no entries.",
      );
    else review(found, file.name);
  };
  const add = async () => {
    if (!candidates || busy) return;
    const selected = candidates.filter((c) => chosen.has(c.key));
    if (!selected.length) return;
    setBusy(true);
    setMessage("");
    const result = await onAdd(selected);
    if (!alive.current) return;
    setBusy(false);
    if (!result.error) {
      onClose();
      return;
    }
    // Drop what was saved so a retry cannot add it twice.
    const saved = new Set(selected.slice(0, result.added).map((c) => c.key));
    setCandidates((list) => list?.filter((c) => !saved.has(c.key)) ?? null);
    setChosen((set) => new Set([...set].filter((key) => !saved.has(key))));
    setMessage(
      `Added ${String(result.added)} of ${String(selected.length)}. ${result.error}`,
    );
  };
  const count = chosen.size;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title="Import facts"
      description="Review facts from a saved resume or a profile download. Only the ones you select are added."
      className="rf-profile-import"
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {candidates ? "Cancel" : "Close"}
          </Button>
          {candidates ? (
            <Button
              disabled={!count}
              loading={busy}
              loadingText="Adding…"
              onClick={() => void add()}
            >
              Add {String(count)} selected
            </Button>
          ) : null}
        </>
      }
    >
      {!candidates ? (
        <div className="rf-profile-import-source">
          {library === null ? (
            <StudioLoading compact />
          ) : library.length ? (
            <div className="rf-profile-import-row">
              <FormField label="Saved resume">
                {(props) => (
                  <Select
                    {...props}
                    value={source}
                    disabled={busy}
                    options={library.map((r) => ({
                      value: r.id,
                      label: r.title,
                    }))}
                    onChange={(event) => {
                      setSource(event.target.value);
                    }}
                  />
                )}
              </FormField>
              <Button
                disabled={!source}
                loading={busy}
                loadingText="Reading…"
                onClick={() => void readResume()}
              >
                Review facts
              </Button>
            </div>
          ) : (
            <p className="rf-profile-empty">
              No saved resumes in this workspace yet.
            </p>
          )}
          <FormField label="Or a profile download (.json)">
            {(props) => (
              <Input
                {...props}
                type="file"
                accept="application/json,.json"
                disabled={busy}
                onChange={(event) => void readFile(event.target.files?.[0])}
              />
            )}
          </FormField>
        </div>
      ) : (
        <ul className="rf-profile-import-list">
          {candidates.map((c) => (
            <li key={c.key}>
              <Checkbox
                label={c.heading}
                description={[
                  SECTIONS.find((d) => d.kind === c.kind)?.label,
                  c.detail,
                  c.problem ?? (c.duplicate ? "Already in your profile" : ""),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                checked={chosen.has(c.key)}
                disabled={busy || !!c.problem}
                onChange={(event) => {
                  setChosen((set) => {
                    const next = new Set(set);
                    if (event.target.checked) next.add(c.key);
                    else next.delete(c.key);
                    return next;
                  });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="rf-profile-save-status" role="status">
        {message}
      </p>
    </Dialog>
  );
}
