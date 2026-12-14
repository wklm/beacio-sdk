/**
 * How writeInWindows reads a chunk's bytes: with the engine's own getters only, so a value counts as an ArrayBuffer
 * or a view of one only if it really is one, from any realm. An object that merely looks like one (a
 * `Symbol.toStringTag`, a `byteLength` field, an own `byteLength` on a real view) is not taken at its word. A
 * SharedArrayBuffer itself is refused (the ArrayBuffer getter throws on one); a view over one is read like any view,
 * and the helper's copy of its bytes is then a plain buffer. A typed array past the end of a resizable buffer that
 * shrank reads as 0 bytes (its getters say 0, as the spec has it), so it goes out as a 0-byte write; a DataView in
 * that state throws from its getters and is refused, like one over a detached buffer.
 */

/** A built-in accessor, applied to any value; it throws when the value lacks the internal slot it reads. */
function builtinGetter<T>(prototype: object, name: string): (target: unknown) => T {
  const get = Object.getOwnPropertyDescriptor(prototype, name)?.get;
  return (target) => {
    if (get === undefined) {throw new TypeError(`No built-in ${name} getter`);}
    return Reflect.apply(get, target, []) as T;
  };
}

interface ViewGetters {
  readonly buffer: (target: unknown) => ArrayBufferLike;
  readonly byteOffset: (target: unknown) => number;
  readonly byteLength: (target: unknown) => number;
}

function viewGetters(prototype: object): ViewGetters {
  return {
    buffer: builtinGetter(prototype, 'buffer'),
    byteOffset: builtinGetter(prototype, 'byteOffset'),
    byteLength: builtinGetter(prototype, 'byteLength'),
  };
}

const arrayBufferByteLength = builtinGetter<number>(ArrayBuffer.prototype, 'byteLength');
const typedArray = viewGetters(Object.getPrototypeOf(Uint8Array.prototype) as object);
const dataView = viewGetters(DataView.prototype);

function succeeds(get: (target: unknown) => unknown, value: unknown): boolean {
  try {
    get(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * A real ArrayBuffer of any realm: the built-in getter works on it, and throws on a SharedArrayBuffer or a
 * look-alike (a Proxy around a real one included).
 */
function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return succeeds(arrayBufferByteLength, value);
}

/** A chunk as read: its own bytes (a view over them, not yet a copy), or why it has none. */
export type ChunkRead =
  | { readonly kind: 'bytes'; readonly view: Uint8Array }
  | { readonly kind: 'not-a-buffer-source' }
  | { readonly kind: 'unreadable' };

/**
 * The bytes of `value`: a view's own range, or the whole ArrayBuffer. Unreadable is a detached or out-of-bounds
 * buffer: a detached ArrayBuffer or typed array (whose getters say 0, and a view over it cannot be made), or a
 * DataView over a detached buffer or past the end of a shrunk resizable one (whose getters throw).
 */
export function chunkBytesOf(value: unknown): ChunkRead {
  let read: () => Uint8Array;
  if (ArrayBuffer.isView(value)) {
    // A typed array answers the typed-array getters; the only other view is a DataView.
    const view = succeeds(typedArray.byteLength, value) ? typedArray : dataView;
    read = () => new Uint8Array(view.buffer(value), view.byteOffset(value), view.byteLength(value));
  } else if (isArrayBuffer(value)) {
    read = () => new Uint8Array(value);
  } else {
    return { kind: 'not-a-buffer-source' };
  }
  try {
    return { kind: 'bytes', view: read() };
  } catch {
    return { kind: 'unreadable' };
  }
}
