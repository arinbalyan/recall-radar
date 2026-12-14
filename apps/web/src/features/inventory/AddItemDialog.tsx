import {
  PRODUCT_CATEGORIES,
  inventoryItemSchema,
  type Identifier,
  type InventoryItem,
  type ProductCategory,
} from '@recallradar/core';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { putInventoryItem } from '../../db/db';
import { newId } from '../../lib/ids';
import {
  decodeVin,
  isValidVin,
  lookupBarcode,
  normalizeVinInput,
  type BarcodeLookup,
  type DecodedVin,
} from '../../lib/product-lookup';

type Tab = 'barcode' | 'vin' | 'manual';

export interface AddItemDialogProps {
  onClose: () => void;
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'barcode', label: 'Barcode' },
  { id: 'vin', label: 'VIN' },
  { id: 'manual', label: 'Manual' },
];

const INPUT_CLASS =
  'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200';
const LABEL_CLASS = 'block text-sm font-medium text-slate-700';
const PRIMARY_BUTTON =
  'rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_BUTTON =
  'rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  // DOMException is not an Error subclass in every environment (notably jsdom).
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === 'string' && message !== '') return message;
  }
  return 'Something went wrong.';
}

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

/**
 * `BarcodeDetector` is not in the TypeScript DOM lib and is not implemented by
 * every browser, so it is probed at runtime and typed structurally.
 */
function getBarcodeDetector(): BarcodeDetectorConstructor | null {
  const ctor = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorConstructor })
    .BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

/**
 * Add-item dialog with three input paths: barcode (typed or camera), VIN and
 * manual entry. Saving is always local; only the explicit lookup/decode buttons
 * touch the network.
 */
export function AddItemDialog({ onClose }: AddItemDialogProps) {
  const [tab, setTab] = useState<Tab>('barcode');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Barcode tab.
  const [barcode, setBarcode] = useState('');
  const [lookupResult, setLookupResult] = useState<BarcodeLookup | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopScanRef = useRef<(() => void) | null>(null);

  // VIN tab.
  const [vin, setVin] = useState('');
  const [decoded, setDecoded] = useState<DecodedVin | null>(null);
  const [decoding, setDecoding] = useState(false);
  const [vinError, setVinError] = useState<string | null>(null);

  // Manual tab.
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState<ProductCategory | ''>('');
  const [gtin, setGtin] = useState('');
  const [ndc, setNdc] = useState('');
  const [serial, setSerial] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [label, setLabel] = useState('');

  useEffect(() => {
    return () => {
      stopScanRef.current?.();
    };
  }, []);

  function stopScan(): void {
    stopScanRef.current?.();
    stopScanRef.current = null;
    setScanning(false);
  }

  async function startScan(): Promise<void> {
    const video = videoRef.current;
    if (video === null) return;
    setScanError(null);
    setScanning(true);
    try {
      const Detector = getBarcodeDetector();
      if (Detector !== null) {
        const mediaDevices: MediaDevices | undefined = navigator.mediaDevices;
        if (mediaDevices === undefined) throw new Error('Camera is not available in this browser.');
        const stream = await mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        video.srcObject = stream;
        await video.play();
        const detector = new Detector();
        let stopped = false;
        stopScanRef.current = () => {
          stopped = true;
          for (const track of stream.getTracks()) track.stop();
        };
        const tick = async (): Promise<void> => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video);
            const first = codes[0];
            if (first !== undefined) {
              setBarcode(first.rawValue);
              stopScan();
              return;
            }
          } catch {
            // A frame may not be decodable yet; try the next one.
          }
          requestAnimationFrame(() => {
            void tick();
          });
        };
        void tick();
      } else {
        // Lazy: jsdom and browsers without a camera never load the decoder.
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoDevice(
          undefined,
          video,
          (result, _error, scannerControls) => {
            if (result === undefined) return;
            setBarcode(result.getText());
            scannerControls.stop();
            stopScanRef.current = null;
            setScanning(false);
          },
        );
        stopScanRef.current = () => {
          controls.stop();
        };
      }
    } catch (scanFailure) {
      setScanError(messageOf(scanFailure));
      stopScan();
    }
  }

  async function save(item: InventoryItem): Promise<void> {
    const parsed = inventoryItemSchema.safeParse(item);
    if (!parsed.success) {
      setError('That item is missing something required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await putInventoryItem(parsed.data);
      onClose();
    } catch (saveFailure) {
      setError(messageOf(saveFailure));
    } finally {
      setSaving(false);
    }
  }

  const activeLookup = lookupResult?.barcode === barcode.trim() ? lookupResult : null;

  function handleBarcodeSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const code = barcode.trim();
    if (code === '') {
      setError('Enter a barcode first.');
      return;
    }
    const item: InventoryItem = {
      id: newId(),
      label: activeLookup?.name ?? `Barcode ${code}`,
      identifiers: [{ kind: 'gtin', value: code, source: 'structured' }],
      createdAt: new Date().toISOString(),
      ...(activeLookup?.brand !== undefined ? { brand: activeLookup.brand } : {}),
    };
    void save(item);
  }

  async function handleLookup(): Promise<void> {
    const code = barcode.trim();
    if (code === '') {
      setLookupError('Enter a barcode first.');
      return;
    }
    setLookingUp(true);
    setLookupError(null);
    try {
      setLookupResult(await lookupBarcode(code));
    } catch (lookupFailure) {
      setLookupResult(null);
      setLookupError(messageOf(lookupFailure));
    } finally {
      setLookingUp(false);
    }
  }

  async function handleDecode(): Promise<void> {
    setDecoding(true);
    setVinError(null);
    setDecoded(null);
    try {
      setDecoded(await decodeVin(vin));
    } catch (decodeFailure) {
      setVinError(messageOf(decodeFailure));
    } finally {
      setDecoding(false);
    }
  }

  function handleVinSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const normalized = normalizeVinInput(vin);
    if (!isValidVin(normalized)) {
      setVinError('A VIN is 17 characters and never contains I, O or Q.');
      return;
    }
    const labelParts = decoded
      ? [decoded.modelYear, decoded.make, decoded.model].filter((part) => part !== '')
      : [];
    const item: InventoryItem = {
      id: newId(),
      label: labelParts.length > 0 ? labelParts.join(' ') : `VIN ${normalized}`,
      category: 'vehicle',
      identifiers: [{ kind: 'vin', value: normalized, source: 'structured' }],
      createdAt: new Date().toISOString(),
      ...(decoded?.make !== undefined && decoded.make !== '' ? { brand: decoded.make } : {}),
      ...(decoded?.model !== undefined && decoded.model !== '' ? { model: decoded.model } : {}),
    };
    void save(item);
  }

  function handleManualSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const identifiers: Identifier[] = [];
    if (gtin.trim() !== '')
      identifiers.push({ kind: 'gtin', value: gtin.trim(), source: 'structured' });
    if (ndc.trim() !== '')
      identifiers.push({ kind: 'ndc', value: ndc.trim(), source: 'structured' });
    if (serial.trim() !== '') {
      identifiers.push({ kind: 'serial', value: serial.trim(), source: 'structured' });
    }

    const trimmedBrand = brand.trim();
    const trimmedModel = model.trim();
    const fallbackLabel = [trimmedBrand, trimmedModel].filter((part) => part !== '').join(' ');
    const item: InventoryItem = {
      id: newId(),
      label:
        label.trim() !== '' ? label.trim() : fallbackLabel !== '' ? fallbackLabel : 'Untitled item',
      identifiers,
      createdAt: new Date().toISOString(),
      ...(trimmedBrand !== '' ? { brand: trimmedBrand } : {}),
      ...(trimmedModel !== '' ? { model: trimmedModel } : {}),
      ...(category !== '' ? { category } : {}),
      ...(purchaseDate !== '' ? { purchaseDate } : {}),
    };
    void save(item);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-6"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-item-title"
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 id="add-item-title" className="text-lg font-semibold text-slate-900">
            Add an item
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Add item method"
          className="flex gap-1 border-b border-slate-200 px-3 pt-2"
        >
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              onClick={() => {
                setTab(entry.id);
                setError(null);
              }}
              className={`rounded-t-lg px-3 py-2 text-sm font-medium ${
                tab === entry.id
                  ? 'border-b-2 border-slate-900 text-slate-900'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="overflow-y-auto px-4 py-4">
          {error !== null ? (
            <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          ) : null}

          {tab === 'barcode' ? (
            <form onSubmit={handleBarcodeSubmit} className="space-y-4">
              <div>
                <label htmlFor="barcode-input" className={LABEL_CLASS}>
                  Barcode (GTIN / UPC / EAN)
                </label>
                <input
                  id="barcode-input"
                  value={barcode}
                  onChange={(event) => setBarcode(event.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="e.g. 0123456789012"
                  className={INPUT_CLASS}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => (scanning ? stopScan() : void startScan())}
                  className={SECONDARY_BUTTON}
                >
                  {scanning ? 'Stop camera' : 'Scan with camera'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleLookup()}
                  disabled={lookingUp || barcode.trim() === ''}
                  className={SECONDARY_BUTTON}
                >
                  {lookingUp ? 'Looking up…' : 'Look up product'}
                </button>
              </div>

              <video
                ref={videoRef}
                muted
                playsInline
                className={scanning ? 'w-full rounded-lg' : 'hidden'}
              />

              {scanError !== null ? <p className="text-sm text-red-700">{scanError}</p> : null}
              {lookupError !== null ? <p className="text-sm text-red-700">{lookupError}</p> : null}
              {activeLookup !== null ? (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  {activeLookup.name ?? 'Unknown product'}
                  {activeLookup.brand !== undefined ? ` · ${activeLookup.brand}` : ''}
                </p>
              ) : null}

              <p className="text-xs text-slate-500">
                This sends the barcode to the public service, never your inventory.
              </p>

              <button type="submit" disabled={saving} className={PRIMARY_BUTTON}>
                Add to inventory
              </button>
            </form>
          ) : null}

          {tab === 'vin' ? (
            <form onSubmit={handleVinSubmit} className="space-y-4">
              <div>
                <label htmlFor="vin-input" className={LABEL_CLASS}>
                  VIN (17 characters)
                </label>
                <input
                  id="vin-input"
                  value={vin}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    setVin(event.target.value);
                    setDecoded(null);
                    setVinError(null);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. 1HGCM82633A004352"
                  className={`${INPUT_CLASS} font-mono uppercase`}
                />
              </div>

              <button
                type="button"
                onClick={() => void handleDecode()}
                disabled={decoding || !isValidVin(vin)}
                className={SECONDARY_BUTTON}
              >
                {decoding ? 'Decoding…' : 'Decode VIN'}
              </button>

              {vinError !== null ? <p className="text-sm text-red-700">{vinError}</p> : null}
              {decoded !== null ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  <dt className="text-slate-500">Vehicle</dt>
                  <dd className="text-slate-800">
                    {[decoded.modelYear, decoded.make, decoded.model]
                      .filter((part) => part !== '')
                      .join(' ') || 'Unknown'}
                  </dd>
                  <dt className="text-slate-500">Type</dt>
                  <dd className="text-slate-800">{decoded.vehicleType || 'Unknown'}</dd>
                  <dt className="text-slate-500">Manufacturer</dt>
                  <dd className="text-slate-800">{decoded.manufacturer || 'Unknown'}</dd>
                </dl>
              ) : null}

              <p className="text-xs text-slate-500">
                This sends the VIN to the public service, never your inventory.
              </p>

              <button type="submit" disabled={saving} className={PRIMARY_BUTTON}>
                Add to inventory
              </button>
            </form>
          ) : null}

          {tab === 'manual' ? (
            <form onSubmit={handleManualSubmit} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="manual-brand" className={LABEL_CLASS}>
                    Brand
                  </label>
                  <input
                    id="manual-brand"
                    value={brand}
                    onChange={(event) => setBrand(event.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="manual-model" className={LABEL_CLASS}>
                    Model
                  </label>
                  <input
                    id="manual-model"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="manual-category" className={LABEL_CLASS}>
                  Category
                </label>
                <select
                  id="manual-category"
                  value={category}
                  onChange={(event) => setCategory(event.target.value as ProductCategory | '')}
                  className={INPUT_CLASS}
                >
                  <option value="">Not sure</option>
                  {PRODUCT_CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {value.replace('-', ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="manual-gtin" className={LABEL_CLASS}>
                    GTIN / UPC
                  </label>
                  <input
                    id="manual-gtin"
                    value={gtin}
                    onChange={(event) => setGtin(event.target.value)}
                    inputMode="numeric"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="manual-ndc" className={LABEL_CLASS}>
                    NDC
                  </label>
                  <input
                    id="manual-ndc"
                    value={ndc}
                    onChange={(event) => setNdc(event.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="manual-serial" className={LABEL_CLASS}>
                    Serial
                  </label>
                  <input
                    id="manual-serial"
                    value={serial}
                    onChange={(event) => setSerial(event.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="manual-purchase-date" className={LABEL_CLASS}>
                    Purchase date
                  </label>
                  <input
                    id="manual-purchase-date"
                    type="date"
                    value={purchaseDate}
                    onChange={(event) => setPurchaseDate(event.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="manual-label" className={LABEL_CLASS}>
                  Label
                </label>
                <input
                  id="manual-label"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder="e.g. Kitchen blender"
                  className={INPUT_CLASS}
                />
              </div>

              <button type="submit" disabled={saving} className={PRIMARY_BUTTON}>
                Add to inventory
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}
