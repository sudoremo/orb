/**
 * The card a task is made on when more than its date is to be said: title,
 * tags, postpone date and due date in one place, each a field the keyboard
 * walks with Tab, and one Enter makes the task.
 *
 * It is a dialog over the list, like the pickers, because it answers a key
 * pressed there and is gone again with the next. The dates are typed as in
 * the date picker and read as they are typed, each field saying beside it
 * what it took the words for; a field that cannot be read holds the card
 * back rather than making a task on a date nobody meant.
 */
import { escape } from "./format";
import { fuzzyMatch } from "./fuzzy";
import { eventKey } from "./keys";

/** One reading of a date typed, as the core gives it. */
export interface CardDateReading {
  date: string;
  primary: string;
}

export interface TaskCardOptions {
  /** How many messages the tasks are made of. */
  count: number;
  /** The title of the one task; with several, each keeps its message's subject. */
  title: string | null;
  /** The tags the task starts with: its message's, for one message. */
  tags: string[];
  /** The tags there are, to complete a name from. */
  knownTags: { name: string; colour: string | null }[];
  /** What the postpone field starts with, as typed: `today`. */
  postpone: string;
  /** The readings of a date typed; none is "no such date". */
  suggest: (input: string) => Promise<CardDateReading[]>;
  /** A date as the card shows it beside its field. */
  formatDate: (date: string) => string;
}

export interface TaskCardResult {
  /** `null` when the title was left as it was, or there are several tasks. */
  title: string | null;
  /** `null` when the tags were left as they were with several messages: each keeps its own. */
  tags: string[] | null;
  postpone: string | null;
  due: string | null;
}

let current: TaskCard | null = null;

/** Whether the card is open, and so has the keyboard. */
export function isTaskCardOpen(): boolean {
  return current !== null;
}

/** Open the card; resolves with what was said, or `null` when it was dismissed. */
export function openTaskCard(options: TaskCardOptions): Promise<TaskCardResult | null> {
  current?.finish(null);
  return new Promise((resolve) => {
    current = new TaskCard(options, (result) => {
      current = null;
      resolve(result);
    });
  });
}

/** How long typing has to pause before a date is read: the date picker's wait. */
const READ_DELAY = 90;

/** A date field: what was typed, what it was read as, and whether it can be. */
interface DateField {
  input: HTMLInputElement;
  reading: HTMLSpanElement;
  row: HTMLElement;
  date: string | null;
  invalid: boolean;
  timer: number | undefined;
  /** The lookup in flight, so that Enter can wait for it. */
  pending: Promise<void> | null;
}

class TaskCard {
  private readonly scrim: HTMLDivElement;
  private readonly title: HTMLInputElement | null = null;
  private readonly tagInput: HTMLInputElement;
  private readonly tagChips: HTMLSpanElement;
  private readonly tagList: HTMLUListElement;
  private readonly postpone: DateField;
  private readonly due: DateField;
  private readonly footer: HTMLDivElement;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly restoreFocus: Element | null;
  private readonly tags: string[];
  private tagsTouched = false;
  private offered: { name: string; made: boolean }[] = [];
  private highlighted = 0;
  private closed = false;

  constructor(
    private readonly options: TaskCardOptions,
    private readonly done: (result: TaskCardResult | null) => void,
  ) {
    this.tags = [...options.tags];
    this.restoreFocus = document.activeElement;

    this.scrim = document.createElement("div");
    this.scrim.className = "dp-scrim";
    const panel = document.createElement("div");
    panel.className = "dp tc";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");

    const header = document.createElement("div");
    header.className = "dp-head";
    const heading = document.createElement("span");
    heading.className = "dp-title";
    heading.textContent = options.count === 1 ? "New task from message" : `New tasks from ${options.count} messages`;
    header.append(heading);

    const body = document.createElement("div");
    body.className = "tc-body";

    // Title: the one task's; several keep their subjects, and say so.
    const titleRow = this.row("Title");
    if (options.title !== null) {
      this.title = this.field("tc-title", "title");
      this.title.value = options.title;
      titleRow.append(this.title);
    } else {
      const each = document.createElement("span");
      each.className = "tc-note";
      each.textContent = "each task is titled by its message";
      titleRow.append(each);
    }

    // Tags: chips, then the field a name is typed in, completed below it.
    const tagRow = this.row("Tags");
    const tagBox = document.createElement("span");
    tagBox.className = "tc-tags";
    this.tagChips = document.createElement("span");
    this.tagChips.className = "tc-chips";
    this.tagInput = this.field("tc-tag", "tags");
    tagBox.append(this.tagChips, this.tagInput);
    tagRow.append(tagBox);
    this.tagList = document.createElement("ul");
    this.tagList.className = "tc-offer";
    this.tagList.hidden = true;

    this.postpone = this.dateField("Postpone", "postpone", "today, fri, +3, 12.9.");
    this.due = this.dateField("Due", "due", "fri, +3, 12.9.");
    this.postpone.input.value = options.postpone;

    body.append(titleRow, tagRow, this.tagList, this.postpone.row, this.due.row);

    this.footer = document.createElement("div");
    this.footer.className = "dp-foot";

    panel.append(header, body, this.footer);
    this.scrim.append(panel);
    document.body.append(this.scrim);

    this.tagInput.addEventListener("input", () => this.offerTags());
    this.tagInput.addEventListener("blur", () => this.takeTypedTag());
    this.tagChips.addEventListener("mousedown", (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>("[data-chip]");
      if (!chip) return;
      e.preventDefault();
      this.tags.splice(Number(chip.dataset.chip), 1);
      this.tagsTouched = true;
      this.renderTags();
    });
    this.tagList.addEventListener("mousedown", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
      if (!row) return;
      e.preventDefault();
      this.highlighted = Number(row.dataset.index);
      this.takeOffered();
    });
    this.scrim.addEventListener("mousedown", (e) => {
      if (e.target === this.scrim) this.finish(null);
    });
    for (const input of this.inputs()) {
      input.addEventListener("focus", () => {
        input.select();
        this.renderFooter();
      });
    }

    this.onKeyDown = (e) => this.handleKey(e);
    window.addEventListener("keydown", this.onKeyDown, true);

    this.renderTags();
    this.read(this.postpone, true);
    this.read(this.due, true);
    (this.title ?? this.tagInput).focus();
    this.renderFooter();
  }

  // ---------------------------------------------------------------------
  // Building
  // ---------------------------------------------------------------------

  private row(label: string): HTMLElement {
    const row = document.createElement("label");
    row.className = "tc-row";
    const name = document.createElement("span");
    name.className = "tc-label";
    name.textContent = label;
    row.append(name);
    return row;
  }

  private field(cls: string, name: string): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "text";
    input.className = `tc-input ${cls}`;
    input.dataset.field = name;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    return input;
  }

  private dateField(label: string, name: string, placeholder: string): DateField {
    const row = this.row(label);
    const input = this.field("tc-date", name);
    input.placeholder = placeholder;
    const reading = document.createElement("span");
    reading.className = "tc-reading";
    row.append(input, reading);
    const field: DateField = { input, reading, row, date: null, invalid: false, timer: undefined, pending: null };
    input.addEventListener("input", () => this.read(field, false));
    return field;
  }

  /** The fields in the order Tab walks them. */
  private inputs(): HTMLInputElement[] {
    return [this.title, this.tagInput, this.postpone.input, this.due.input].filter(
      (input): input is HTMLInputElement => input !== null,
    );
  }

  // ---------------------------------------------------------------------
  // Dates
  // ---------------------------------------------------------------------

  /** Read what a date field holds, once typing has paused, or `now`. */
  private read(field: DateField, now: boolean): void {
    window.clearTimeout(field.timer);
    const text = field.input.value.trim();
    if (!text) {
      field.pending = null;
      this.show(field, null, false);
      return;
    }
    const ask = (): Promise<void> =>
      this.options
        .suggest(text)
        .catch(() => [] as CardDateReading[])
        .then((readings) => {
          if (this.closed || field.input.value.trim() !== text) return;
          const first = readings[0];
          this.show(field, first?.date ?? null, !first);
        });
    if (now) {
      field.pending = ask();
      return;
    }
    // Enter inside the pause waits for the reading it cut short.
    field.pending = new Promise((resolve) => {
      field.timer = window.setTimeout(() => void ask().then(resolve), READ_DELAY);
    });
  }

  private show(field: DateField, date: string | null, invalid: boolean): void {
    field.date = date;
    field.invalid = invalid;
    field.row.classList.toggle("invalid", invalid);
    field.reading.textContent = invalid ? "no such date" : date ? this.options.formatDate(date) : "none";
  }

  // ---------------------------------------------------------------------
  // Tags
  // ---------------------------------------------------------------------

  private has(name: string): boolean {
    return this.tags.some((tag) => tag.toLowerCase() === name.trim().toLowerCase());
  }

  private addTag(name: string): void {
    const typed = name.trim();
    if (!typed || this.has(typed)) return;
    // Under the spelling the registry has, so `Work` and `work` stay one tag.
    const known = this.options.knownTags.find((tag) => tag.name.toLowerCase() === typed.toLowerCase());
    this.tags.push(known?.name ?? typed);
    this.tagsTouched = true;
  }

  private renderTags(): void {
    const colour = (name: string): string => {
      const known = this.options.knownTags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
      return known?.colour ? ` style="--tk-tag: ${escape(known.colour)}"` : "";
    };
    this.tagChips.innerHTML = this.tags
      .map(
        (tag, i) =>
          `<span class="tk-tag" data-chip="${i}" title="Take off"${colour(tag)}>${escape(tag)}<span class="x">×</span></span>`,
      )
      .join("");
    const untouched = !this.tagsTouched && this.options.count > 1;
    this.tagInput.placeholder = untouched ? "each message's own, or type to set them" : this.tags.length ? "" : "none";
  }

  /** The tags a name being typed could be, and the name itself as a new one. */
  private offerTags(): void {
    const typed = this.tagInput.value.trim();
    // A comma ends a name as Enter does.
    if (typed.endsWith(",")) {
      this.addTag(typed.slice(0, -1));
      this.tagInput.value = "";
      this.renderTags();
      this.offerTags();
      return;
    }
    if (!typed) {
      this.offered = [];
    } else {
      const matches = this.options.knownTags
        .filter((tag) => !this.has(tag.name))
        .map((tag) => ({ tag, match: fuzzyMatch(typed, tag.name) }))
        .filter((m) => m.match !== null)
        .sort((a, b) => a.match!.score - b.match!.score)
        .slice(0, 5)
        .map((m) => ({ name: m.tag.name, made: false }));
      const exact = this.options.knownTags.some((tag) => tag.name.toLowerCase() === typed.toLowerCase());
      this.offered = exact || this.has(typed) ? matches : [...matches, { name: typed, made: true }];
    }
    this.highlighted = 0;
    this.renderOffered();
  }

  private renderOffered(): void {
    this.tagList.hidden = this.offered.length === 0;
    this.tagList.innerHTML = this.offered
      .map(
        (o, i) =>
          `<li data-index="${i}"${i === this.highlighted ? ' class="highlighted"' : ""}>${
            o.made ? `New tag “${escape(o.name)}”` : escape(o.name)
          }</li>`,
      )
      .join("");
    this.renderFooter();
  }

  /** Take the highlighted tag; `false` when nothing is being typed. */
  private takeOffered(): boolean {
    const offered = this.offered[this.highlighted];
    if (!offered) return false;
    this.addTag(offered.name);
    this.tagInput.value = "";
    this.offered = [];
    this.renderTags();
    this.renderOffered();
    return true;
  }

  /** A name typed and left: it is a tag, as if Enter had ended it. */
  private takeTypedTag(): void {
    if (this.closed || !this.tagInput.value.trim()) return;
    this.takeOffered();
  }

  // ---------------------------------------------------------------------
  // Keys
  // ---------------------------------------------------------------------

  private handleKey(e: KeyboardEvent): void {
    if (e.altKey) return;
    const key = eventKey(e);
    const inTags = document.activeElement === this.tagInput;
    const typingTag = inTags && this.offered.length > 0;
    // Nothing typed here reaches the app's own keymap.
    e.stopPropagation();
    switch (key) {
      case "<esc>":
        e.preventDefault();
        this.finish(null);
        return;
      case "<d-enter>":
        e.preventDefault();
        void this.accept();
        return;
      case "<enter>":
        e.preventDefault();
        // In the tags a name being typed is ended first; Enter again makes the task.
        if (typingTag) this.takeOffered();
        else void this.accept();
        return;
      case "<tab>":
      case "<s-tab>":
        e.preventDefault();
        if (typingTag) this.takeOffered();
        this.move(key === "<tab>" ? 1 : -1);
        return;
      case "<down>":
      case "<c-n>":
      case "<up>":
      case "<c-p>": {
        e.preventDefault();
        const step = key === "<down>" || key === "<c-n>" ? 1 : -1;
        if (typingTag) {
          this.highlighted = (this.highlighted + step + this.offered.length) % this.offered.length;
          this.renderOffered();
        } else this.move(step);
        return;
      }
      case "<backspace>":
        if (inTags && this.tagInput.value === "" && this.tags.length > 0) {
          e.preventDefault();
          this.tags.pop();
          this.tagsTouched = true;
          this.renderTags();
        }
        return;
      default:
    }
  }

  private move(step: number): void {
    const inputs = this.inputs();
    const at = inputs.indexOf(document.activeElement as HTMLInputElement);
    inputs[(Math.max(at, 0) + step + inputs.length) % inputs.length]!.focus();
  }

  private renderFooter(): void {
    const typingTag = document.activeElement === this.tagInput && this.offered.length > 0;
    const hints = typingTag
      ? ["⏎ add tag", "↑↓ choose", "esc cancel"]
      : [`⏎ create ${this.options.count === 1 ? "task" : `${this.options.count} tasks`}`, "⇥ next field", "esc cancel"];
    if (document.activeElement === this.tagInput && !typingTag && this.tags.length > 0) hints.push("⌫ take off");
    this.footer.textContent = hints.join("  ·  ");
  }

  // ---------------------------------------------------------------------
  // Finishing
  // ---------------------------------------------------------------------

  private async accept(): Promise<void> {
    if (this.tagInput.value.trim()) this.takeOffered();
    // A date typed and entered in one motion is read before it is taken.
    await Promise.all([this.postpone.pending, this.due.pending]);
    if (this.closed) return;
    const unread = [this.postpone, this.due].find((field) => field.invalid);
    if (unread) {
      unread.input.focus();
      return;
    }
    const typed = this.title?.value.trim() ?? "";
    this.finish({
      title: this.title && typed && typed !== this.options.title ? typed : null,
      tags: this.tagsTouched || this.options.count === 1 ? [...this.tags] : null,
      postpone: this.postpone.date,
      due: this.due.date,
    });
  }

  finish(result: TaskCardResult | null): void {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.postpone.timer);
    window.clearTimeout(this.due.timer);
    window.removeEventListener("keydown", this.onKeyDown, true);
    this.scrim.remove();
    if (this.restoreFocus instanceof HTMLElement) this.restoreFocus.focus();
    this.done(result);
  }
}
