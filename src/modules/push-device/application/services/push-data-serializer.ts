/** FCM HTTP v1 data values must be strings; absent JSON values are omitted. */
export function serializePushData(
  data: Record<string, unknown>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value !== null && value !== undefined)
      .flatMap(([key, value]) => {
        const serialized =
          typeof value === 'string' ? value : JSON.stringify(value);
        return serialized === undefined ? [] : [[key, serialized]];
      }),
  );
}
