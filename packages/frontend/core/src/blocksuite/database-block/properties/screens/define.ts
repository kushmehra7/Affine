import {
  propertyType,
  selectOptionColors,
  type SelectTag,
  t,
} from '@blocksuite/affine/blocks/database';
import { computed, type ReadonlySignal } from '@preact/signals-core';
import zod from 'zod';

import { isUiCard } from './ui-card';

export const screensColumnType = propertyType('screens');

export const PinSchema = zod.object({
  id: zod.string(),
  /** Place on the picture, from 0 to 1. */
  x: zod.number(),
  y: zod.number(),
  note: zod.string(),
});

/**
 * A screen as it was when it was picked. Name, area and picture are kept here,
 * so that the card still makes sense when the screen is changed or removed.
 * `team-service/src/screens/value.ts` reads this too.
 */
export const PickedScreenSchema = zod.object({
  id: zod.string(),
  product: zod.string(),
  key: zod.string(),
  title: zod.string(),
  area: zod.string(),
  /** Checksum of the picture, which is also its address. */
  image: zod.string(),
  width: zod.number(),
  height: zod.number(),
  pins: zod.array(PinSchema),
});
export type Pin = zod.TypeOf<typeof PinSchema>;
export type PickedScreen = zod.TypeOf<typeof PickedScreenSchema>;

const RawSchema = zod.array(PickedScreenSchema);
const JsonSchema = zod.array(zod.string()).nullable();

/**
 * Stands for "leave the screens as they are". A board can be grouped and
 * filtered by area, and then wants to write areas into the cell, for example
 * when a card is dragged to another group. An area is not a screen.
 */
const KEEP: PickedScreen[] = [];

const areasOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.map(item => item?.area).filter(area => typeof area === 'string')
        ),
      ]
    : [];

const colorOf = (area: string) => {
  let sum = 0;
  for (const character of area)
    sum = (sum * 31 + character.charCodeAt(0)) % 997;
  // The last one is white.
  return selectOptionColors[sum % (selectOptionColors.length - 1)].color;
};

type Source = {
  rows$: ReadonlySignal<string[]>;
  properties$: ReadonlySignal<string[]>;
  propertyTypeGet(id: string): string | undefined;
  cellValueGet(rowId: string, propertyId: string): unknown;
};
const areaOptions = new WeakMap<object, ReadonlySignal<SelectTag[]>>();

/** The areas in use on this board, as options to filter and group by. */
const optionsOf = (source: Source) => {
  let options = areaOptions.get(source);
  if (!options) {
    options = computed(() => {
      const areas = new Set<string>();
      for (const property of source.properties$.value) {
        if (source.propertyTypeGet(property) !== screensColumnType.type)
          continue;
        for (const row of source.rows$.value) {
          areasOf(source.cellValueGet(row, property)).forEach(area =>
            areas.add(area)
          );
        }
      }
      return [...areas]
        .sort((a, b) => a.localeCompare(b))
        .map(area => ({ id: area, value: area, color: colorOf(area) }));
    });
    areaOptions.set(source, options);
  }
  return options.value;
};

export const screensPropertyModelConfig = screensColumnType.modelConfig({
  name: 'Screens',
  kanbanGroup: { enabled: true, mutable: false },
  // For the reminder to pick one.
  showEmptyOnCard: ({ rowId, dataSource }) => isUiCard(dataSource, rowId),
  propertyData: {
    schema: zod.object({}),
    default: () => ({}),
  },
  rawValue: {
    schema: RawSchema,
    default: () => [] as PickedScreen[],
    fromString: () => ({ value: KEEP }),
    toString: ({ value }) =>
      Array.isArray(value) ? value.map(({ title }) => title).join(', ') : '',
    toJson: ({ value }): string[] | null => areasOf(value),
    fromJson: () => KEEP,
    setValue: ({ newValue, setValue }) => {
      if (newValue === KEEP) return;
      if (newValue == null || RawSchema.safeParse(newValue).success)
        setValue(newValue ?? []);
    },
  },
  jsonValue: {
    schema: JsonSchema,
    type: ({ dataSource }) =>
      t.array.instance(t.tag.instance(optionsOf(dataSource))),
    isEmpty: ({ value }) => !value?.length,
  },
});
