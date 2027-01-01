import { uniReactRoot } from '@affine/component';
import {
  ScreenPicker,
  ScreensService,
  ScreenViewer,
} from '@affine/core/modules/screens';
import { useI18n } from '@affine/i18n';
import {
  type Cell,
  type CellRenderProps,
  createIcon,
  type DataViewCellLifeCycle,
} from '@blocksuite/affine/blocks/database';
import { computed } from '@preact/signals-core';
import { useLiveData, useService } from '@toeverything/infra';
import {
  forwardRef,
  type ForwardRefRenderFunction,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useSignalValue } from '../../../../modules/doc-info/utils';
import { type PickedScreen, screensPropertyModelConfig } from './define';
import * as styles from './style.css';
import { isUiCard } from './ui-card';

type Props = CellRenderProps<{}, PickedScreen[], string[] | null>;
/** On a board card, in a table, or in an open card. */
type Place = 'card' | 'table' | 'detail';

const placeOf = (element: Element): Place =>
  element.closest('affine-data-view-record-field')
    ? 'detail'
    : element.closest('affine-data-view-kanban-card')
      ? 'card'
      : 'table';

const pickedOf = (cell: Cell<PickedScreen[], string[] | null, {}>) =>
  Array.isArray(cell.value$.value) ? cell.value$.value : [];

const ScreensCellComponent: ForwardRefRenderFunction<
  DataViewCellLifeCycle,
  Props
> = ({ cell, isEditing$, selectCurrentCell }, ref): ReactNode => {
  const t = useI18n();
  const service = useService(ScreensService);
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [viewed, setViewed] = useState<string | null>(null);
  const list = useLiveData(service.list$);
  const isEditing = useSignalValue(isEditing$);
  const readonly = useSignalValue(cell.property.readonly$);
  const picked = useSignalValue(
    useMemo(() => computed(() => pickedOf(cell)), [cell])
  );
  const needsScreen = useSignalValue(
    useMemo(
      () => computed(() => isUiCard(cell.view.manager.dataSource, cell.rowId)),
      [cell]
    )
  );

  useImperativeHandle(
    ref,
    () => ({
      beforeEnterEditMode: () => true,
      beforeExitEditingMode: () => {},
      afterEnterEditingMode: () => {},
      focusCell: () => true,
      blurCell: () => true,
      forceUpdate: () => {},
    }),
    []
  );
  useLayoutEffect(() => {
    if (root.current) setPlace(placeOf(root.current));
  }, []);
  const isDetail = place === 'detail';
  const hasAny = picked.length > 0;
  useEffect(() => {
    // Only an open card says whether a screen has changed since.
    if (isDetail && hasAny) service.load().catch(() => {});
  }, [hasAny, isDetail, service]);

  const view = (event: MouseEvent, id: string) => {
    // Otherwise the cell would be edited, which opens the picker.
    event.stopPropagation();
    setViewed(id);
  };
  /** From the value as it is now: somebody else may have changed it. */
  const change = (run: (now: PickedScreen[]) => PickedScreen[]) =>
    cell.valueSet(run(pickedOf(cell)));
  const pick = (value: PickedScreen[]) =>
    change(now => {
      const before = new Set(picked.map(({ id }) => id));
      const wanted = new Set(value.map(({ id }) => id));
      const known = new Set(now.map(({ id }) => id));
      return [
        ...now.filter(({ id }) => wanted.has(id) || !before.has(id)),
        ...value.filter(({ id }) => !before.has(id) && !known.has(id)),
      ];
    });
  const isChanged = (screen: PickedScreen) =>
    !!list?.screens.some(
      item =>
        item.product === screen.product &&
        item.key === screen.key &&
        item.image !== screen.image
    );

  const empty =
    needsScreen && place !== 'table' ? (
      <span className={styles.reminder}>
        {t['com.affine.screens.reminder']()}
      </span>
    ) : null;
  const short = () => {
    const [first] = picked;
    if (!first) return empty;
    const more = picked.length - 1;
    return (
      <>
        <button
          type="button"
          className={place === 'table' ? styles.tiny : styles.small}
          aria-label={first.title}
          onClick={event => view(event, first.id)}
        >
          <img
            className={styles.image}
            loading="lazy"
            src={service.imageUrl(first.image)}
            alt=""
          />
        </button>
        <span
          className={styles.text}
          title={picked.map(({ title }) => title).join('\n')}
        >
          {first.title}
        </span>
        {more > 0 ? <span className={styles.secondary}>+{more}</span> : null}
      </>
    );
  };
  const full = () => (
    <>
      {picked.map(screen => (
        <button
          key={screen.id}
          type="button"
          className={styles.large}
          onClick={event => view(event, screen.id)}
        >
          <span className={styles.largePicture}>
            <img
              className={styles.image}
              loading="lazy"
              src={service.imageUrl(screen.image)}
              alt=""
            />
            {isChanged(screen) ? (
              <span className={styles.changed}>
                {t['com.affine.screens.changed-short']()}
              </span>
            ) : null}
            {screen.pins.length ? (
              <span
                className={styles.badge}
                title={t['com.affine.screens.pins']({
                  count: `${screen.pins.length}`,
                })}
              >
                {screen.pins.length}
              </span>
            ) : null}
          </span>
          <span className={styles.largeTitle}>{screen.title}</span>
        </button>
      ))}
      {hasAny && !readonly ? (
        <span className={styles.add}>{t['com.affine.screens.pick']()}</span>
      ) : null}
      {hasAny ? null : empty}
    </>
  );

  const shown = picked.find(({ id }) => id === viewed);
  return (
    <>
      <div ref={root} className={styles.row}>
        {place === null ? null : isDetail ? full() : short()}
      </div>
      {isEditing && !readonly ? (
        <ScreenPicker
          service={service}
          value={picked}
          onChange={pick}
          onClose={() => selectCurrentCell(false)}
        />
      ) : null}
      {shown ? (
        <ScreenViewer
          key={shown.id}
          service={service}
          screen={shown}
          readonly={readonly}
          onChange={screen =>
            change(now =>
              now.map(item => (item.id === screen.id ? screen : item))
            )
          }
          onRemove={() => {
            setViewed(null);
            change(now => now.filter(({ id }) => id !== shown.id));
          }}
          onClose={() => setViewed(null)}
        />
      ) : null}
    </>
  );
};

export const screensPropertyConfig =
  screensPropertyModelConfig.createPropertyMeta({
    icon: createIcon('ImageIcon'),
    cellRenderer: {
      view: uniReactRoot.createUniComponent(forwardRef(ScreensCellComponent)),
    },
  });
