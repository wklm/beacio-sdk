# Local preview format, version 1

Pass one finished, static output directory to `packPreview(directory, { spa })`. The root must contain `index.html`. Use a real path and keep the build still while packing. `spa` defaults to false. The packer reads local files, runs no app code, writes nothing and has no publishing capability.

On failure, show `issues` with the relative file paths and proposed fixes. The packer checks the tree before opening assets. Correct structural problems first and retry. There is no partial package.

On success, review `manifest.files` and `manifest.totalBytes` with the owner. Every listed asset would be public. The checks catch common mistakes such as project files, links, source maps and embedded credentials. Review the build for other private information, including readings or identifying data. Keep the snapshot private until authorized. `bytes()` returns a copy of the exact reviewed body each time. Rebuilding can change its digest and requires review again.

## Public hosting eligibility

The default `offline` target checks the build independently of its destination. Private builds, independent hosts and BLE APIs keep their existing behavior. Public beacio hosting is disabled in this release.

The CLI’s offline `preview` review uses `target: 'check-hosting'` before suggesting a public host or temporary share. A `public-form` finding preserves the local file list and digest and sets `next.action` to `authorized_https`. Keep the build private or ask the owner about an approved HTTPS host that permits these fields. Skip reservation.

Planning, publishing and both steps of [temporary sharing](../../SHARE.md) use `target: 'public-preview'` and reject these files before any network request. Direct `share` review withholds the approval command. Even `share --yes` with a matching private digest stops before starting the connector. The Worker repeats the check on first upload and replacement before writing a revision. A refused replacement leaves the current snapshot intact.

The [HTML check](public-forms.ts) examines static `input`, `select` and `textarea` controls in every HTML file for password inputs, password or credit card autocomplete tokens and explicit field names such as `cardNumber` and `cvv`. It also checks short placeholders and `aria-label` values. Wallets, device passcodes and one-time codes remain valid use cases. A masked `type=password` input makes a build ineligible for public previews even if its author intends a local passcode.

This is a screening step. It reads markup within the existing file size limits, keeps only relevant attributes and runs no scripts. Dynamically created controls, embedded documents, custom widgets, standalone label text and unusual field names can escape detection. Inspect the complete app before approving public hosting. Never collect passwords or payment card details on a public beacio preview.

## Wire representation

One uncompressed `application/octet-stream` body has three parts.

1. A four-byte unsigned big-endian header length in bytes.
2. The UTF-8 output of compact `JSON.stringify` with keys in order `version, spa, files, totalBytes`. File keys in order are `path, size, sha256, type`.
3. Each unmodified file in manifest order, with exactly `size` bytes and no delimiters or padding.

Paths are decoded, relative, NFC and strictly increasing by UTF-8 bytes. All SHA-256 values use lowercase hexadecimal. File sizes and `totalBytes` count payload only. The result’s `size` and `sha256` cover the entire body. The receiver must independently check limits, paths, types, lengths, contents and hashes before accepting files. Reject duplicates, conflicting file and directory names, extra bytes and truncated data. Limits and shared checks live in [format.ts](format.ts) and [content.ts](content.ts).

Serve exact, case-sensitive paths and directory indexes. Only an explicit SPA may fall back to the root index for an extensionless HTML navigation. Missing assets must still return 404.

The [round-trip tests](../../test/preview-pack.test.ts) include an independent digest for a single-file build.
