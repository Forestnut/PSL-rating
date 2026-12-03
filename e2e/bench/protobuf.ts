/**
 * A schema-less protobuf reader, enough to say what a captured request body contains.
 * Field names are unknown without the .proto file; numbers, strings and nesting are not.
 */
export type ProtoValue =
  | { field: number; kind: "varint"; value: string }
  | { field: number; kind: "fixed64" | "fixed32"; hex: string }
  | { field: number; kind: "string"; value: string }
  | { field: number; kind: "bytes"; length: number; hex: string }
  | { field: number; kind: "message"; fields: ProtoValue[] };

const readVarint = (bytes: Uint8Array, start: number): { value: bigint; next: number } | null => {
  let value = 0n;
  let shift = 0n;
  for (let index = start; index < bytes.length && index < start + 10; index += 1) {
    value |= BigInt(bytes[index] & 0x7f) << shift;
    if ((bytes[index] & 0x80) === 0) return { value, next: index + 1 };
    shift += 7n;
  }
  return null;
};

const printable = (bytes: Uint8Array): string | null => {
  if (bytes.length === 0) return "";
  const text = Buffer.from(bytes).toString("utf8");
  return /^[\x20-\x7e]+$/.test(text) ? text : null;
};

/** Returns null when the bytes are not a well-formed message. */
export const decodeMessage = (bytes: Uint8Array, depth = 0): ProtoValue[] | null => {
  const fields: ProtoValue[] = [];
  let index = 0;
  while (index < bytes.length) {
    const key = readVarint(bytes, index);
    if (!key) return null;
    index = key.next;
    const field = Number(key.value >> 3n);
    const wire = Number(key.value & 7n);
    if (field === 0 || field > 536_870_911) return null;
    if (wire === 0) {
      const value = readVarint(bytes, index);
      if (!value) return null;
      index = value.next;
      fields.push({ field, kind: "varint", value: value.value.toString() });
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (index + size > bytes.length) return null;
      fields.push({
        field,
        kind: wire === 1 ? "fixed64" : "fixed32",
        hex: Buffer.from(bytes.subarray(index, index + size)).toString("hex"),
      });
      index += size;
    } else if (wire === 2) {
      const length = readVarint(bytes, index);
      if (!length) return null;
      const end = length.next + Number(length.value);
      if (end > bytes.length) return null;
      const chunk = bytes.subarray(length.next, end);
      index = end;
      const text = printable(chunk);
      const nested = depth < 8 && chunk.length > 0 ? decodeMessage(chunk, depth + 1) : null;
      // Short printable chunks are strings even when they happen to parse as a message.
      if (text !== null && (nested === null || chunk.length <= 4 || /^[\w .:/@+-]+$/.test(text)))
        fields.push({ field, kind: "string", value: text });
      else if (nested !== null) fields.push({ field, kind: "message", fields: nested });
      else
        fields.push({
          field,
          kind: "bytes",
          length: chunk.length,
          hex: Buffer.from(chunk.subarray(0, 24)).toString("hex"),
        });
    } else {
      return null;
    }
  }
  return fields;
};

export const describeMessage = (fields: ProtoValue[], indent = ""): string[] =>
  fields.flatMap((entry) => {
    if (entry.kind === "message")
      return [`${indent}${entry.field}: {`, ...describeMessage(entry.fields, `${indent}  `), `${indent}}`];
    if (entry.kind === "string") return [`${indent}${entry.field}: "${entry.value}"`];
    if (entry.kind === "varint") return [`${indent}${entry.field}: ${entry.value}`];
    if (entry.kind === "bytes")
      return [`${indent}${entry.field}: <${entry.length} bytes ${entry.hex}${entry.length > 24 ? "…" : ""}>`];
    return [`${indent}${entry.field}: ${entry.kind} 0x${entry.hex}`];
  });
