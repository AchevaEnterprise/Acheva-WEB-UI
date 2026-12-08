/**
 * A QR code as a PNG data URI, sized and error-corrected for a printed page.
 *
 * `qrcode` is a CommonJS package. The production build hands its functions
 * back on `default`; `ng serve` hands them back on the module itself. Reading
 * only the module worked locally and threw "toDataURL is not a function" in
 * every deployed build — so no result sheet or transcript could be downloaded
 * there, though the server had already answered 201 (found 2026-12-04).
 * Both shapes are read here, once, for every document that carries a QR.
 *
 * `M` correction survives the speckle a photocopier adds; the serial is
 * printed beside the code anyway, for when a scan fails entirely.
 */
export async function qrDataUrl(text: string): Promise<string> {
  const loaded = await import('qrcode');
  // `default` holds the functions in every build; `?? loaded` covers a
  // bundler that puts them on the module itself.
  const QRCode = loaded.default ?? loaded;
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 240,
    color: { dark: '#000000', light: '#FFFFFF' },
  });
}
