import { Button, Input, Modal, notify, Skeleton } from '@affine/component';
import type { PickedScreen } from '@affine/core/blocksuite/database-block/properties/screens/define';
import {
  type ScreenInfo,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { i18nTime, useI18n } from '@affine/i18n';
import { SearchIcon, SingleSelectCheckSolidIcon } from '@blocksuite/icons/rc';
import { useLiveData } from '@toeverything/infra';
import { nanoid } from 'nanoid';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { ScreensService } from '../service';
import * as styles from './styles.css';

/** The same screen of the same product, whatever its picture is. */
export const idOf = ({ product, key }: { product: string; key: string }) =>
  `${product}/${key}`;

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

export const searchScreens = (
  screens: ScreenInfo[],
  text: string,
  area: string | null
) => {
  const wanted = words(text);
  return screens.filter(screen => {
    if (area !== null && screen.area !== area) return false;
    const all = `${screen.title} ${screen.area} ${screen.key}`.toLowerCase();
    return wanted.every(word => all.includes(word));
  });
};

interface PickerProps {
  service: ScreensService;
  value: PickedScreen[];
  onChange: (value: PickedScreen[]) => void;
  onClose: () => void;
}

// The card behind it stays open while somebody clicks in here.
export const insideCard = { 'data-peek-view-wrapper': 'true' } as object;

export const ScreenPicker = (props: PickerProps) => {
  const t = useI18n();
  return (
    <Modal
      open
      onOpenChange={open => {
        if (!open) props.onClose();
      }}
      width="min(1100px, 94vw)"
      height="min(820px, 90vh)"
      title={t['com.affine.screens.pick']()}
      contentOptions={{ ...insideCard, className: styles.modal }}
      overlayOptions={insideCard}
    >
      <PickerContent {...props} />
    </Modal>
  );
};

const PickerContent = ({ service, value, onChange, onClose }: PickerProps) => {
  const t = useI18n();
  const errorText = useTeamErrorText();
  const list = useLiveData(service.list$);
  const [error, setError] = useState<unknown>(null);
  const [text, setText] = useState('');
  const [area, setArea] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState(value);

  const load = useCallback(() => {
    setError(null);
    service.load().catch(setError);
  }, [service]);
  useEffect(load, [load]);

  const pickedIds = useMemo(() => new Set(picked.map(idOf)), [picked]);
  const found = useMemo(
    () => searchScreens(list?.screens ?? [], text, null),
    [list, text]
  );
  const areas = useMemo(() => {
    const counts = new Map<string, number>();
    found.forEach(({ area }) => counts.set(area, (counts.get(area) ?? 0) + 1));
    return [...counts];
  }, [found]);
  // An area without results is not in the list any more.
  const chosen = areas.some(([name]) => name === area) ? area : null;
  const groups = useMemo(
    () =>
      areas
        .filter(([name]) => chosen === null || name === chosen)
        .map(([name]) => ({
          name,
          screens: found.filter(screen => screen.area === name),
        })),
    [areas, chosen, found]
  );

  const toggle = (screen: ScreenInfo) =>
    setPicked(old =>
      old.some(item => idOf(item) === idOf(screen))
        ? old.filter(item => idOf(item) !== idOf(screen))
        : [
            ...old,
            {
              id: nanoid(),
              product: screen.product,
              key: screen.key,
              title: screen.title,
              area: screen.area,
              image: screen.image,
              width: screen.width,
              height: screen.height,
              pins: [],
            },
          ]
    );

  const save = async () => {
    const before = new Set(value.map(({ id }) => id));
    const added = picked.filter(({ id }) => !before.has(id));
    setBusy(true);
    try {
      if (added.length) await service.keep(added.map(({ image }) => image));
      onChange(picked);
      onClose();
    } catch (error) {
      notify.error({
        title: t['com.affine.screens.save-error'](),
        message: errorText(error),
      });
      service.load(true).catch(() => {});
      setBusy(false);
    }
  };

  if (!list) {
    return error ? (
      <div className={styles.message} role="alert">
        <p>{errorText(error)}</p>
        <Button onClick={load}>{t['com.affine.screens.retry']()}</Button>
      </div>
    ) : (
      <Skeleton height={320} />
    );
  }
  if (!list.screens.length) {
    return (
      <div className={styles.message}>{t['com.affine.screens.none-yet']()}</div>
    );
  }

  const taken = list.sets[0]?.takenAt;
  const pinned = picked.filter(({ pins }) => pins.length).length;
  const lostPins = value.filter(({ pins }) => pins.length).length - pinned;
  return (
    <div className={styles.picker}>
      <div className={styles.top}>
        <Input
          autoFocus
          value={text}
          onChange={setText}
          preFix={<SearchIcon className={styles.searchIcon} />}
          placeholder={t['com.affine.screens.search']()}
          aria-label={t['com.affine.screens.search']()}
        />
        {taken ? (
          <span className={styles.secondary}>
            {t['com.affine.screens.taken']({
              time: i18nTime(taken, { absolute: { accuracy: 'minute' } }),
            })}
          </span>
        ) : null}
      </div>
      <div className={styles.columns}>
        <nav
          className={styles.areas}
          aria-label={t['com.affine.screens.areas']()}
        >
          {[[null, found.length] as const, ...areas].map(([name, count]) => (
            <button
              key={name ?? ''}
              type="button"
              className={styles.area}
              aria-pressed={chosen === name}
              onClick={() => setArea(name)}
            >
              <span>{name ?? t['com.affine.screens.all-areas']()}</span>
              <span className={styles.secondary}>{count}</span>
            </button>
          ))}
        </nav>
        <div className={styles.results} key={chosen ?? ''}>
          {groups.map(({ name, screens }) => (
            <section key={name} className={styles.group}>
              <h3 className={styles.groupName}>{name}</h3>
              <div className={styles.grid}>
                {screens.map(screen => {
                  const isPicked = pickedIds.has(idOf(screen));
                  return (
                    <button
                      key={idOf(screen)}
                      type="button"
                      className={styles.tile}
                      aria-pressed={isPicked}
                      title={screen.title}
                      onClick={() => toggle(screen)}
                    >
                      <span className={styles.tilePicture}>
                        <img
                          loading="lazy"
                          decoding="async"
                          className={styles.tileImage}
                          src={service.imageUrl(screen.image)}
                          alt=""
                        />
                        {isPicked ? (
                          <SingleSelectCheckSolidIcon
                            className={styles.check}
                          />
                        ) : null}
                      </span>
                      <span className={styles.tileTitle}>{screen.title}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {found.length ? null : (
            <div className={styles.message}>
              {t['com.affine.screens.no-match']()}
            </div>
          )}
        </div>
      </div>
      <div className={styles.footer}>
        <span className={`${styles.secondary} ${styles.count}`} role="status">
          {t['com.affine.screens.picked']({ count: `${picked.length}` })}
          {lostPins > 0 ? ` ${t['com.affine.screens.pins-go-too']()}` : ''}
        </span>
        <Button onClick={onClose}>{t['Cancel']()}</Button>
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => {
            save().catch(console.error);
          }}
        >
          {t['com.affine.screens.done']()}
        </Button>
      </div>
    </div>
  );
};
