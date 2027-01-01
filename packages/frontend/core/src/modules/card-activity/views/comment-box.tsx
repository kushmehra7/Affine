import { Button } from '@affine/component';
import { useI18n } from '@affine/i18n';
import clsx from 'clsx';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

import * as styles from './panel.css';

export interface Person {
  id: string;
  name: string;
}

const MAX_LENGTH = 5000;
const MAX_CHOICES = 6;

/** What is typed after an "@" right before the cursor. */
export const mentionQuery = (text: string, cursor: number) => {
  const match = /(?:^|\s)@([^\s@]*(?: [^\s@]*)?)$/u.exec(text.slice(0, cursor));
  return match
    ? { query: match[1], start: cursor - match[1].length - 1 }
    : null;
};

/** The people whose "@Name" is still in the text. */
export const mentionedIn = (text: string, people: Person[]) => {
  let rest = text;
  const ids: string[] = [];
  // Longest first, so that "@Ann Lee" does not count as "@Ann" too.
  for (const { id, name } of [...people].sort(
    (a, b) => b.name.length - a.name.length
  )) {
    if (!name || !rest.includes(`@${name}`)) continue;
    ids.push(id);
    rest = rest.replaceAll(`@${name}`, ' ');
  }
  return ids;
};

/** Sends on Ctrl+Enter. Keeps the text when sending fails. */
export const CommentBox = ({
  label,
  initial = '',
  people,
  submitText,
  autoFocus,
  onChange,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  people: Person[];
  submitText: string;
  autoFocus?: boolean;
  onChange?: (text: string) => void;
  /** Whether the box should be emptied. */
  onSubmit: (text: string, mentions: string[]) => Promise<boolean>;
  onCancel?: () => void;
}) => {
  const t = useI18n();
  const listId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial);
  const [cursor, setCursor] = useState(initial.length);
  const [active, setActive] = useState(0);
  /** Where the list was closed, so that it stays closed for that "@". */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const [sending, setSending] = useState(false);

  const mention = mentionQuery(text, cursor);
  const query = mention?.query.toLowerCase() ?? '';
  const choices =
    mention && mention.start !== closedAt
      ? people
          .filter(({ name }) => name.toLowerCase().includes(query))
          .slice(0, MAX_CHOICES)
      : [];
  const chosen = Math.min(active, choices.length - 1);

  const change = useCallback(
    (value: string) => {
      setText(value);
      onChange?.(value);
    },
    [onChange]
  );

  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  const pick = (person: Person) => {
    if (!mention) return;
    const start = `${text.slice(0, mention.start)}@${person.name} `;
    change(start + text.slice(cursor));
    setCursor(start.length);
    setClosedAt(mention.start);
    setActive(0);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(start.length, start.length);
    });
  };

  const body = text.trim();
  const canSend = !!body && body.length <= MAX_LENGTH && !sending;
  const send = () => {
    if (!canSend) return;
    setSending(true);
    onSubmit(body, mentionedIn(body, people))
      .then(empty => {
        if (empty) change('');
      })
      .catch(console.error)
      .finally(() => setSending(false));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // The board behind has shortcuts of its own.
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      send();
      return;
    }
    if (choices.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : choices.length - 1;
        setActive((chosen + step) % choices.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(choices[chosen]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setClosedAt(mention?.start ?? null);
        return;
      }
    }
    if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div className={styles.box}>
      <textarea
        ref={input}
        className={styles.textarea}
        aria-label={label}
        placeholder={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={choices.length > 0}
        aria-controls={choices.length ? listId : undefined}
        aria-activedescendant={
          choices.length ? `${listId}-${chosen}` : undefined
        }
        rows={3}
        value={text}
        readOnly={sending}
        onChange={event => {
          const { value, selectionStart } = event.target;
          change(value);
          setCursor(selectionStart);
          setActive(0);
          // An "@" typed anew opens the list again.
          if (mentionQuery(value, selectionStart)?.start !== closedAt) {
            setClosedAt(null);
          }
        }}
        onSelect={event => setCursor(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      {choices.length ? (
        <div className={styles.choices} role="listbox" id={listId}>
          {choices.map((person, index) => (
            <div
              key={person.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === chosen}
              className={clsx(styles.choice, {
                [styles.choiceActive]: index === chosen,
              })}
              // Keeps the cursor in the text.
              onMouseDown={event => event.preventDefault()}
              onClick={() => pick(person)}
            >
              {person.name}
            </div>
          ))}
        </div>
      ) : null}
      {body.length > MAX_LENGTH ? (
        <div className={styles.error} role="alert">
          {t['com.affine.card-activity.comment.too-long']({
            max: String(MAX_LENGTH),
          })}
        </div>
      ) : null}
      <div className={styles.boxActions}>
        <span className={styles.hint}>
          {t['com.affine.card-activity.comment.hint']()}
        </span>
        {onCancel ? (
          <Button disabled={sending} onClick={onCancel}>
            {t['Cancel']()}
          </Button>
        ) : null}
        <Button
          variant="primary"
          disabled={!canSend}
          loading={sending}
          onClick={send}
        >
          {submitText}
        </Button>
      </div>
    </div>
  );
};
