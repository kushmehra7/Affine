/** What the app stores in a Screens field. See `properties/screens/define.ts`. */
export interface PickedScreen {
  title: string;
  pins: string[];
}

const line = (value: unknown, max: number) =>
  typeof value === 'string'
    ? value
        .replace(/[\s\p{Cc}]+/gu, ' ')
        .trim()
        .slice(0, max)
    : '';

export function pickedScreens(value: unknown): PickedScreen[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: any) => {
    const title = line(item?.title, 100);
    if (!title) return [];
    const pins = Array.isArray(item.pins) ? item.pins : [];
    return [{ title, pins: pins.map((pin: any) => line(pin?.note, 200)) }];
  });
}

/** "Order done (1: change the icon; 2), Bank overview" */
export const screensText = (value: unknown) =>
  pickedScreens(value)
    .map(({ title, pins }) =>
      pins.length
        ? `${title} (${pins.map((note, index) => `${index + 1}${note && `: ${note}`}`).join('; ')})`
        : title
    )
    .join(', ');
