import { Button, IconButton, Input, Modal, notify } from '@affine/component';
import type {
  PickedScreen,
  Pin,
} from '@affine/core/blocksuite/database-block/properties/screens/define';
import { useTeamErrorText } from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { CloseIcon, EditIcon } from '@blocksuite/icons/rc';
import { useLiveData } from '@toeverything/infra';
import { nanoid } from 'nanoid';
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import type { ScreensService } from '../service';
import { idOf, insideCard } from './picker';
import * as styles from './styles.css';

const MAX_PINS = 30;
const MAX_NOTE = 200;

interface ViewerProps {
  service: ScreensService;
  screen: PickedScreen;
  readonly: boolean;
  /** Called once, when it closes with changes. */
  onChange: (screen: PickedScreen) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** One picked screen in large, with its pins. */
export const ScreenViewer = (props: ViewerProps) => (
  <Modal
    open
    onOpenChange={open => {
      if (!open) props.onClose();
    }}
    width="min(1000px, 94vw)"
    height="min(860px, 92vh)"
    title={props.screen.title}
    contentOptions={{ ...insideCard, className: styles.modal }}
    overlayOptions={insideCard}
  >
    <ViewerContent {...props} />
  </Modal>
);

const clamp = (value: number) => Math.min(1, Math.max(0, value));

const ViewerContent = ({
  service,
  screen: saved,
  readonly,
  onChange,
  onRemove,
  onClose,
}: ViewerProps) => {
  const t = useI18n();
  const errorText = useTeamErrorText();
  const list = useLiveData(service.list$);
  const [screen, setScreen] = useState(saved);
  const [name, setName] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const notes = useRef(new Map<string, HTMLInputElement>());
  const newPin = useRef<string | null>(null);

  useEffect(() => {
    // Without the list, the picture on the card is still shown.
    service.load().catch(() => {});
  }, [service]);

  // Written once when it closes, however that happens. One entry in the history
  // is enough for a handful of pins.
  const latest = useRef({ screen, saved, onChange });
  useLayoutEffect(() => {
    latest.current = { screen, saved, onChange };
  });
  useEffect(
    () => () => {
      const { screen, saved, onChange } = latest.current;
      if (screen !== saved) onChange(screen);
    },
    []
  );

  // At once: the picture is a button, and a space typed there adds another pin.
  useLayoutEffect(() => {
    if (!newPin.current) return;
    notes.current.get(newPin.current)?.focus();
    newPin.current = null;
  }, [screen.pins]);

  const today = list?.screens.find(item => idOf(item) === idOf(saved));
  const isGone = list !== null && !today;
  const isChanged = !!today && today.image !== screen.image;

  const setPins = (change: (pins: Pin[]) => Pin[]) =>
    setScreen(old => ({ ...old, pins: change(old.pins) }));
  const addPin = (event: MouseEvent<HTMLElement>) => {
    if (readonly || failed || screen.pins.length >= MAX_PINS) return;
    const box = event.currentTarget.getBoundingClientRect();
    // From the keyboard there is no place, so it starts in the middle.
    const fromKeys = event.detail === 0;
    const pin = {
      id: nanoid(),
      x: fromKeys ? 0.5 : clamp((event.clientX - box.left) / box.width),
      y: fromKeys ? 0.5 : clamp((event.clientY - box.top) / box.height),
      note: '',
    };
    setPins(pins => [...pins, pin]);
    newPin.current = pin.id;
  };

  const switchToToday = async () => {
    if (!today) return;
    try {
      await service.keep([today.image]);
      const { image, width, height, title, area } = today;
      setScreen(old => ({ ...old, image, width, height, title, area }));
      setFailed(false);
    } catch (error) {
      notify.error({
        title: t['com.affine.screens.save-error'](),
        message: errorText(error),
      });
    }
  };
  const rename = async () => {
    const title = name?.trim();
    setName(null);
    if (!title || title === screen.title) return;
    try {
      await service.rename(screen.product, screen.key, title);
      setScreen(old => ({ ...old, title }));
    } catch (error) {
      notify.error({
        title: t['com.affine.screens.rename-error'](),
        message: errorText(error),
      });
    }
  };

  const onImageError = useCallback(() => setFailed(true), []);
  const picture = (
    <span className={styles.canvas}>
      {failed ? (
        <span className={styles.message}>
          {t['com.affine.screens.picture-missing']()}
        </span>
      ) : (
        <img
          className={styles.picture}
          src={service.imageUrl(screen.image)}
          width={screen.width}
          height={screen.height}
          alt={screen.title}
          onError={onImageError}
          draggable={false}
        />
      )}
      {failed
        ? null
        : screen.pins.map((pin, index) => (
            <span
              key={pin.id}
              className={styles.pin}
              style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
              title={pin.note}
            >
              {index + 1}
            </span>
          ))}
    </span>
  );

  return (
    <div className={styles.viewer}>
      <div className={styles.pictures}>
        <figure className={styles.figure}>
          {isChanged ? (
            <figcaption className={styles.caption}>
              {t['com.affine.screens.when-picked']()}
            </figcaption>
          ) : null}
          {readonly ? (
            picture
          ) : (
            <button
              type="button"
              className={styles.pinArea}
              aria-label={t['com.affine.screens.add-pin']()}
              onClick={addPin}
            >
              {picture}
            </button>
          )}
        </figure>
        {isChanged && today ? (
          <figure className={styles.figure}>
            <figcaption className={styles.caption}>
              {t['com.affine.screens.today']()}
            </figcaption>
            <span className={styles.canvas}>
              <img
                className={styles.picture}
                src={service.imageUrl(today.image)}
                width={today.width}
                height={today.height}
                alt={t['com.affine.screens.today']()}
              />
            </span>
          </figure>
        ) : null}
      </div>
      <div className={styles.side}>
        <div>
          {name === null ? (
            <div className={styles.nameRow}>
              <strong>{screen.title}</strong>
              {list?.canRename && today ? (
                <IconButton
                  size="16"
                  aria-label={t['com.affine.screens.rename']()}
                  tooltip={t['com.affine.screens.rename']()}
                  onClick={() => setName(screen.title)}
                >
                  <EditIcon />
                </IconButton>
              ) : null}
            </div>
          ) : (
            <Input
              autoFocus
              autoSelect
              value={name}
              maxLength={100}
              aria-label={t['com.affine.screens.rename']()}
              onChange={setName}
              onEnter={() => {
                rename().catch(console.error);
              }}
              onBlur={() => {
                rename().catch(console.error);
              }}
            />
          )}
          <div className={styles.secondary}>{screen.area}</div>
        </div>
        {isGone ? (
          <p className={styles.note}>{t['com.affine.screens.gone']()}</p>
        ) : null}
        {isChanged ? (
          <div className={styles.note}>
            <p className={styles.noteText}>
              {t['com.affine.screens.changed']()}
            </p>
            {readonly ? null : (
              <Button
                onClick={() => {
                  switchToToday().catch(console.error);
                }}
              >
                {t['com.affine.screens.use-today']()}
              </Button>
            )}
          </div>
        ) : null}
        <div className={styles.pins}>
          {readonly ? null : (
            <p className={styles.secondary}>
              {t['com.affine.screens.pin-hint']()}
            </p>
          )}
          <ol className={styles.pinList}>
            {screen.pins.map((pin, index) => (
              <li key={pin.id} className={styles.pinRow}>
                <span className={styles.pinNumber}>{index + 1}</span>
                {readonly ? (
                  <span>{pin.note}</span>
                ) : (
                  <>
                    <Input
                      ref={input => {
                        if (input) notes.current.set(pin.id, input);
                        else notes.current.delete(pin.id);
                      }}
                      value={pin.note}
                      maxLength={MAX_NOTE}
                      placeholder={t['com.affine.screens.pin-note']()}
                      aria-label={t['com.affine.screens.pin-label']({
                        number: `${index + 1}`,
                      })}
                      onChange={note =>
                        setPins(pins =>
                          pins.map(item =>
                            item.id === pin.id ? { ...item, note } : item
                          )
                        )
                      }
                    />
                    <IconButton
                      size="16"
                      aria-label={t['com.affine.screens.remove-pin']({
                        number: `${index + 1}`,
                      })}
                      onClick={() =>
                        setPins(pins => pins.filter(({ id }) => id !== pin.id))
                      }
                    >
                      <CloseIcon />
                    </IconButton>
                  </>
                )}
              </li>
            ))}
          </ol>
        </div>
        <div className={styles.sideFooter}>
          {readonly ? null : (
            <Button
              variant="plain"
              onClick={() => {
                // Nothing of it is written any more.
                latest.current.saved = latest.current.screen;
                onRemove();
              }}
            >
              {t['com.affine.screens.remove']()}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            {t['com.affine.screens.done']()}
          </Button>
        </div>
      </div>
    </div>
  );
};
