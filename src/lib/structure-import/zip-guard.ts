/**
 * Cheap checks on the raw bytes BEFORE the workbook is parsed: size, ZIP
 * signature, macro parts, and the declared uncompressed size (zip bombs).
 * Reads only the ZIP central directory; nothing is inflated here.
 */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_ENTRIES = 300;
const MAX_TOTAL_UNCOMPRESSED = 60 * 1024 * 1024;
const MAX_ENTRY_UNCOMPRESSED = 40 * 1024 * 1024;
const MAX_RATIO = 200;

export class UploadRejected extends Error {}

export function guardWorkbookBytes(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) throw new UploadRejected("The file is empty.");
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadRejected(`The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
  }
  // PK\x03\x04: every .xlsx is a ZIP archive.
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    throw new UploadRejected("That is not an Excel .xlsx workbook.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // End of central directory record: scan backwards (it may be followed by a comment).
  let eocd = -1;
  const lowest = Math.max(0, bytes.byteLength - 22 - 65535);
  for (let i = bytes.byteLength - 22; i >= lowest; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new UploadRejected("The workbook archive is damaged.");

  const entryCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (entryCount > MAX_ENTRIES) throw new UploadRejected("The workbook contains too many parts.");
  if (cdOffset >= bytes.byteLength) throw new UploadRejected("The workbook archive is damaged.");

  let total = 0;
  let pos = cdOffset;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (let n = 0; n < entryCount; n++) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== 0x02014b50) {
      throw new UploadRejected("The workbook archive is damaged.");
    }
    const compressed = view.getUint32(pos + 20, true);
    const uncompressed = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)).toLowerCase();

    if (name.includes("vbaproject") || name.endsWith(".bin") && name.includes("macro")) {
      throw new UploadRejected("Workbooks with macros are not accepted. Save a plain .xlsx.");
    }
    if (name.includes("externallinks/")) {
      throw new UploadRejected("Workbooks with links to other files are not accepted.");
    }
    if (uncompressed > MAX_ENTRY_UNCOMPRESSED) throw new UploadRejected("The workbook is too large when unpacked.");
    if (compressed > 0 && uncompressed / compressed > MAX_RATIO && uncompressed > 1024 * 1024) {
      throw new UploadRejected("The workbook looks malformed (suspicious compression).");
    }
    total += uncompressed;
    if (total > MAX_TOTAL_UNCOMPRESSED) throw new UploadRejected("The workbook is too large when unpacked.");

    pos += 46 + nameLen + extraLen + commentLen;
  }
}
