export function safeAttendeeFilename(name) {
  let safe = String(name || "Attendee")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80);
  if (!safe || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(safe)) {
    safe = "Attendee_" + (safe || "Contact");
  }
  return safe;
}

export function pngDataUrlToBytes(dataUrl) {
  const value = String(dataUrl || "");
  if (!/^data:image\/png;base64,/.test(value)) {
    throw new Error("The QR image was returned in an invalid PNG format");
  }
  const binary = atob(value.split(",")[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildPngZip(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 1000) {
    throw new Error("A ZIP must contain between 1 and 1,000 PNG files");
  }

  const encoder = new TextEncoder();
  const localRecords = [];
  const centralRecords = [];
  let localOffset = 0;
  let centralSize = 0;

  for (const file of files) {
    if (!file || !file.name || !(file.data instanceof Uint8Array)) {
      throw new Error("Invalid PNG file in ZIP");
    }
    const name = encoder.encode(file.name);
    const data = file.data;
    if (name.length > 65535) throw new Error("A filename is too long");
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30 + name.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true); // UTF-8 filenames
    localView.setUint16(8, 0, true); // Stored, no compression
    localView.setUint16(10, 0, true); // DOS time
    localView.setUint16(12, 0x21, true); // DOS date
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(name, 30);
    localRecords.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + name.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0x21, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, localOffset, true);
    centralHeader.set(name, 46);
    centralRecords.push(centralHeader);

    centralSize += centralHeader.length;
    localOffset += localHeader.length + data.length;
  }

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, localOffset, true);
  endView.setUint16(20, 0, true);

  return new Blob([...localRecords, ...centralRecords, end], {
    type: "application/zip"
  });
}
