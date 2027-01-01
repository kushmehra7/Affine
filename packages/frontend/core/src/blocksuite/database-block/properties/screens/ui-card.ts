import type { ReadonlySignal } from '@preact/signals-core';

interface Source {
  properties$: ReadonlySignal<string[]>;
  propertyTypeGet(id: string): string | undefined;
  propertyNameGet(id: string): string;
  propertyDataGet(id: string): Record<string, unknown>;
  cellValueGet(rowId: string, propertyId: string): unknown;
}

const KIND = /^(category|type|tags?|labels?)$/i;
const UI = /^ui$/i;

/** A card whose category (or type, or tag) says it is about the interface. */
export const isUiCard = (source: Source, rowId: string) =>
  source.properties$.value.some(id => {
    const type = source.propertyTypeGet(id);
    if (type !== 'select' && type !== 'multi-select') return false;
    if (!KIND.test(source.propertyNameGet(id).trim())) return false;
    const { options } = source.propertyDataGet(id);
    const value = source.cellValueGet(rowId, id);
    const chosen = Array.isArray(value) ? value : [value];
    return (
      Array.isArray(options) &&
      options.some(
        option => chosen.includes(option?.id) && UI.test(option.value.trim())
      )
    );
  });
