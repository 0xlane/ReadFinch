import type { Config } from "../shared/config";
import { legacyBookId, type LocalNotebase } from "../shared/notebases";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { digest } from "./store";
import { parseOutput } from "../shared/action-output";
import {
  NoteInputSchema,
  normalizeTerm,
  NOTE_PAGE_SIZE,
  type NoteInput,
  type LocalNote,
  type NotePage,
  type NoteQuery,
  type NoteSummary,
} from "../shared/notes";

type WordEntry = Pick<
  NoteInput,
  | "notebaseId"
  | "notebook"
  | "source"
  | "format"
  | "title"
  | "excerpt"
  | "outputView"
  | "result"
>;

function termKeys(entry: WordEntry) {
  const word = normalizeTerm(entry.source);
  const terms = new Set<string>();
  // Different translations or revisions of a passage are useful independent notes.
  // Dictionary entries and vocabulary suggestions may also be multi-word phrases.
  if (
    word &&
    word.length <= 250 &&
    (entry.format === "dictionary" ||
      entry.excerpt ||
      (/^[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*[+#]*$/u.test(word) &&
        /\p{L}/u.test(word)))
  )
    terms.add(word);
  if (entry.format === "dictionary" && entry.title) {
    // The user can make a definition or part of speech the title. Only a real
    // headword is an alias of the selection.
    const field = entry.outputView?.outputSchema.find(
      (f) => f?.id === "dictionary-term",
    );
    try {
      const value = JSON.parse(entry.result)?.[field?.name ?? "term"];
      if (typeof value === "string" && entry.title === value && value.trim())
        terms.add(normalizeTerm(value));
    } catch {
      // Legacy free-form results can still be matched by their source.
    }
  }
  const book = entry.notebaseId ?? legacyBookId(entry.notebook);
  return Array.from(terms, (term) => digest([book, term]));
}

const addTerm = "INSERT OR IGNORE INTO note_terms (term, noteId) VALUES (?, ?)";

function noteId(n: NoteInput) {
  return digest([
    n.notebaseId ?? n.notebook,
    n.actionId,
    n.source,
    n.result,
    n.sourceApp,
    n.model,
    n.targetLanguage,
    n.format,
    ...(n.excerpt ? [n.excerpt] : []),
    ...(n.outputView ? [n.outputView] : []),
    ...(n.title ? [n.title] : []),
  ]);
}

function storedJson(json: unknown): unknown {
  if (typeof json !== "string") return;
  try {
    return JSON.parse(json);
  } catch {
    // Read each stored field independently. Leave malformed bytes in place.
    return;
  }
}

function storedView(json: unknown) {
  return NoteInputSchema.shape.outputView.safeParse(storedJson(json)).data;
}

// Store an index separately so historical notes, including pre-existing duplicates,
// keep their IDs, contents and links. Deleting a note releases only its own keys.
function ensureTermIndex(db: DatabaseSync) {
  db.exec("PRAGMA foreign_keys = ON");
  if (
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'note_terms'",
      )
      .get()
  )
    return;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS note_terms (
      term TEXT NOT NULL, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      PRIMARY KEY(term, noteId)
    ); CREATE INDEX IF NOT EXISTS terms_by_note ON note_terms(noteId);`);
    const insert = db.prepare(addTerm);
    for (const row of db
      .prepare(
        `SELECT id, notebook, notebaseId, source, format, title, excerpt,
      CASE WHEN format='dictionary' THEN outputView END AS outputView,
      CASE WHEN format='dictionary' THEN result END AS result FROM notes`,
      )
      .iterate()) {
      const entry = { ...row, outputView: storedView(row.outputView) };
      for (const key of termKeys(entry as WordEntry)) insert.run(key, row.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// SQLite's lower() only folds ASCII. Keep the original note, including its
// spelling and accents, and normalize just the text used for comparison.
function searchText(value: string) {
  return value.normalize("NFKC").toLowerCase();
}

export class LocalNotes {
  private connection?: DatabaseSync;
  constructor(private readonly file: string) {}
  private db() {
    if (this.connection) return this.connection;
    const db = new DatabaseSync(this.file);
    try {
      db.function(
        "note_contains",
        { deterministic: true, directOnly: true, varargs: true },
        (query, ...fields) =>
          Number(
            typeof query === "string" &&
              fields.some(
                (field) =>
                  typeof field === "string" &&
                  searchText(field).includes(query),
              ),
          ),
      );
      db.exec(`CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY, created INTEGER NOT NULL, notebook TEXT NOT NULL,
        actionId TEXT NOT NULL, actionName TEXT NOT NULL, format TEXT NOT NULL,
        source TEXT NOT NULL, result TEXT NOT NULL, sourceApp TEXT NOT NULL,
        model TEXT NOT NULL, targetLanguage TEXT NOT NULL, excerpt TEXT NOT NULL DEFAULT ''
      ); CREATE INDEX IF NOT EXISTS notes_by_date ON notes(created DESC);`);
      if (
        !db
          .prepare("PRAGMA table_info(notes)")
          .all()
          .some((column) => column.name === "excerpt")
      )
        db.exec(
          "ALTER TABLE notes ADD COLUMN excerpt TEXT NOT NULL DEFAULT ''",
        );
      if (
        !db
          .prepare("PRAGMA table_info(notes)")
          .all()
          .some((c) => c.name === "outputView")
      )
        db.exec("ALTER TABLE notes ADD COLUMN outputView TEXT");
      if (
        !db
          .prepare("PRAGMA table_info(notes)")
          .all()
          .some((c) => c.name === "title")
      )
        db.exec("ALTER TABLE notes ADD COLUMN title TEXT NOT NULL DEFAULT ''");
      const columns = db.prepare("PRAGMA table_info(notes)").all();
      if (!columns.some((c) => c.name === "notebaseId"))
        db.exec("ALTER TABLE notes ADD COLUMN notebaseId TEXT");
      if (!columns.some((c) => c.name === "cells"))
        db.exec("ALTER TABLE notes ADD COLUMN cells TEXT");
      ensureTermIndex(db);
      this.connection = db;
    } catch (error) {
      // A failed schema read must release the handle before the next retry.
      db.close();
      throw error;
    }
    return this.connection;
  }
  // Recover historical destinations even when the creating action was deleted.
  legacyBooks(config: Config): LocalNotebase[] {
    const books = new Map<string, LocalNotebase>();
    const rows = this.db()
      .prepare(
        "SELECT DISTINCT notebook, outputView FROM notes WHERE notebaseId IS NULL",
      )
      .all();
    for (const row of rows) {
      const name = String(row.notebook),
        id = legacyBookId(name);
      if (config.localNotebases.some((b) => b.id === id)) continue;
      const book =
        books.get(id) ?? ({ id, name, columns: [] } as LocalNotebase);
      const view = storedView(row.outputView);
      for (const f of view?.outputSchema ?? [
        { name: "原文", type: "string" as const },
        { name: "结果", type: "string" as const },
      ]) {
        if (
          !book.columns.some((c) => c.name === f.name) &&
          book.columns.length < 512
        )
          book.columns.push({
            id: "column-" + (book.columns.length + 1),
            name: f.name,
            type: f.type,
          });
      }
      books.set(id, book);
    }
    return [...books.values()];
  }
  indexLegacyBooks(books: LocalNotebase[]) {
    const db = this.db();
    const rows = db
      .prepare("SELECT DISTINCT notebook FROM notes WHERE notebaseId IS NULL")
      .all();
    if (!rows.length) return;
    const ids = new Set(books.map((b) => b.id));
    const update = db.prepare(
      "UPDATE notes SET notebaseId=? WHERE notebaseId IS NULL AND notebook=?",
    );
    db.exec("BEGIN");
    try {
      // Synced settings may have renamed a book since this device saved
      // the note. Only its original name determines the version 9 ID.
      for (const row of rows) {
        const original = String(row.notebook);
        const id = legacyBookId(original);
        if (ids.has(id)) update.run(id, original);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  private findTerm(keys: string[]) {
    if (!keys.length) return;
    const query = this.db().prepare(
      "SELECT noteId FROM note_terms JOIN notes ON notes.id = noteId WHERE term = ? ORDER BY created DESC, notes.rowid DESC LIMIT 1",
    );
    for (const key of keys) {
      const row = query.get(key);
      if (row) return String(row.noteId);
    }
  }
  existingId(entry: NoteInput) {
    const found = this.findTerm(termKeys(entry));
    if (found) return found;
    const id = noteId(entry);
    if (this.db().prepare("SELECT 1 FROM notes WHERE id = ?").get(id))
      return id;
  }
  private insert(input: NoteInput, insertTerm: StatementSync) {
    const n = NoteInputSchema.parse(input);
    if (n.outputView) parseOutput(n.result, n.outputView.outputSchema);
    const keys = termKeys(n);
    const existing = this.findTerm(keys);
    if (existing) return existing;
    const id = noteId(n);
    this.db()
      .prepare(
        "INSERT OR IGNORE INTO notes (id, created, notebook, actionId, actionName, format, source, result, sourceApp, model, targetLanguage, excerpt, outputView,title,notebaseId,cells) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        id,
        Date.now(),
        n.notebook,
        n.actionId,
        n.actionName,
        n.format,
        n.source,
        n.result,
        n.sourceApp,
        n.model,
        n.targetLanguage,
        n.excerpt ?? "",
        n.outputView ? JSON.stringify(n.outputView) : null,
        n.title ?? "",
        n.notebaseId ?? null,
        n.cells ? JSON.stringify(n.cells) : null,
      );
    for (const key of keys) insertTerm.run(key, id);
    return id;
  }
  save(input: NoteInput) {
    return this.saveMany([input])[0];
  }
  private insertMany(inputs: NoteInput[]) {
    const insertTerm = this.db().prepare(addTerm);
    return inputs.map((input) => this.insert(input, insertTerm));
  }
  // The first save also persists a new binding outside SQLite. Acquire
  // the write lock and stage every row before that binding becomes visible.
  // Use a separate connection so other windows never see uncommitted rows.
  static async saveNewBook(
    file: string,
    inputs: NoteInput[],
    connect: () => Promise<void>,
  ) {
    const writer = new LocalNotes(file);
    try {
      const db = writer.db();
      db.exec("BEGIN EXCLUSIVE");
      const ids = writer.insertMany(inputs);
      await connect();
      db.exec("COMMIT");
      return ids;
    } finally {
      // Closing without a commit rolls back the entire batch, including
      // when the config file changed since the reader opened the prompt.
      writer.close();
    }
  }
  saveMany(inputs: NoteInput[]) {
    const db = this.db();
    db.exec("BEGIN IMMEDIATE");
    try {
      const ids = this.insertMany(inputs);
      db.exec("COMMIT");
      return ids;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  list({
    search,
    notebook,
    offset,
    focusId,
    notebaseId = "",
  }: NoteQuery): NotePage {
    const db = this.db();
    const query = searchText(search.trim());
    const where =
      " WHERE (? = '' OR notebaseId = ?) AND (? = '' OR notebook = ?)" +
      (query
        ? " AND note_contains(?, title, source, excerpt, actionName, result)"
        : "");
    const args = [notebaseId, notebaseId, notebook, notebook];
    if (query) args.push(query);
    if (focusId) {
      // Locate the open note within its filtered results. Missing notes
      // leave the requested page unchanged.
      const note = db
        .prepare("SELECT created, rowid FROM notes" + where + " AND id = ?")
        .get(...args, focusId);
      if (note) {
        const position = db
          .prepare(
            "SELECT count(*) AS n FROM notes" +
              where +
              " AND (created,rowid) > (?,?)",
          )
          .get(...args, note.created, note.rowid)!;
        offset =
          Math.floor(Number(position.n) / NOTE_PAGE_SIZE) * NOTE_PAGE_SIZE;
      }
    }
    // Count search hits in the same pass. Plain browsing can use the date
    // index and a cheap separate count without materializing the full list.
    const rows = db
      .prepare(
        "SELECT id, created, substr(coalesce(nullif(title,''),source),1,160) AS source, actionName, notebook, notebaseId" +
          (query ? ", count(*) OVER () AS hits" : "") +
          " FROM notes" +
          where +
          " ORDER BY created DESC, rowid DESC LIMIT ? OFFSET ?",
      )
      .all(...args, NOTE_PAGE_SIZE, offset) as (NoteSummary & {
      hits?: number;
    })[];
    const total =
      rows[0]?.hits ??
      (query && !offset
        ? 0
        : Number(
            db.prepare("SELECT count(*) AS n FROM notes" + where).get(...args)!
              .n,
          ));
    return {
      notes: rows.map(({ hits, ...note }) => note),
      offset,
      total,
      // For books no longer in settings, use the last name saved under each
      // ID. A lexical maximum can silently select a long-retired name.
      destinations: db
        .prepare(
          `SELECT notebaseId AS id, notebook AS name FROM notes WHERE rowid IN (
            SELECT max(rowid) FROM notes WHERE notebaseId IS NOT NULL GROUP BY notebaseId
          ) ORDER BY name, id`,
        )
        .all()
        .map((r) => ({ id: String(r.id), name: String(r.name) })),
      notebooks: db
        .prepare("SELECT DISTINCT notebook FROM notes ORDER BY notebook")
        .all()
        .map((n) => String(n.notebook)),
    };
  }
  get(id: string) {
    const row = this.db().prepare("SELECT * FROM notes WHERE id = ?").get(id);
    if (!row) return null;
    const { outputView, cells, notebaseId, ...note } = row;
    const mapped = NoteInputSchema.shape.cells.safeParse(
      storedJson(cells),
    ).data;
    let view = storedView(outputView);
    if (view) {
      try {
        parseOutput(String(note.result), view.outputSchema);
      } catch {
        // Do not render a partial card that could silently omit saved text.
        view = undefined;
      }
    }
    return {
      ...note,
      ...(notebaseId ? { notebaseId: String(notebaseId) } : {}),
      ...(mapped ? { cells: mapped } : {}),
      ...(view
        ? { outputView: view }
        : outputView != null
          ? { invalidOutput: true }
          : {}),
    } as LocalNote;
  }
  delete(id: string) {
    this.db().prepare("DELETE FROM notes WHERE id = ?").run(id);
  }
  close() {
    this.connection?.close();
    this.connection = undefined;
  }
}
